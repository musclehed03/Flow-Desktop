//! Microphone capture: cpal's default input device, mixed to mono f32 at the
//! device's own rate (resampling to 16 kHz happens at finish, in
//! [`super::resample`]). The stream lives on a dedicated thread — cpal
//! streams are happiest owned by one thread, and this keeps any platform
//! `Send` question out of the service. A running RMS level is reported
//! through the `on_level` callback (throttled) so the UI can show the mic
//! hearing the user — a meter and a label, never color alone.
//!
//! The whole real implementation is Linux + `voice` feature only; elsewhere
//! `start` answers honestly that this build cannot listen.

use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

/// The longest single dictation the buffer holds, in seconds of mono audio.
/// Past it the oldest audio is dropped: a runaway stream must not eat RAM.
const MAX_SECONDS: u32 = 180;
/// How often the level callback may fire.
const LEVEL_EMIT_EVERY: Duration = Duration::from_millis(90);

/// One finished recording: mono samples at `sample_rate`.
pub struct CapturedAudio {
    pub samples: Vec<f32>,
    pub sample_rate: u32,
}

struct SharedCapture {
    samples: Mutex<Vec<f32>>,
    sample_rate: u32,
    level_bits: AtomicU32,
    last_emit: Mutex<Instant>,
    on_level: Arc<dyn Fn(f32) + Send + Sync>,
}

impl SharedCapture {
    /// Appends one callback chunk (interleaved, any channel count), mixed to
    /// mono, and updates + maybe emits the listening level.
    fn push(&self, interleaved: &[f32], channels: usize) {
        if channels == 0 || interleaved.is_empty() {
            return;
        }
        let mut mono = Vec::with_capacity(interleaved.len() / channels + 1);
        let mut square_sum = 0.0f32;
        for frame in interleaved.chunks_exact(channels) {
            let mixed = mix_frame(frame);
            square_sum += mixed * mixed;
            mono.push(mixed);
        }
        let chunk_rms = (square_sum / mono.len() as f32).sqrt();
        {
            let mut samples = self.samples.lock().unwrap();
            samples.extend_from_slice(&mono);
            let cap = (self.sample_rate * MAX_SECONDS) as usize;
            if samples.len() > cap {
                let excess = samples.len() - cap;
                samples.drain(..excess);
            }
        }
        // The meter decays slower than it rises, so it reads as a level and
        // not as flicker; Safe Motion is about flashes, and a calm meter plus
        // the "Listening…" label carries the state without either.
        let previous = f32::from_bits(self.level_bits.load(Ordering::Relaxed));
        let level = chunk_rms.max(previous * 0.82).clamp(0.0, 1.0);
        self.level_bits.store(level.to_bits(), Ordering::Relaxed);
        let mut last_emit = self.last_emit.lock().unwrap();
        if last_emit.elapsed() >= LEVEL_EMIT_EVERY {
            *last_emit = Instant::now();
            (self.on_level)(level);
        }
    }
}

/// Averages one frame's channels into a single mono sample.
pub fn mix_frame(frame: &[f32]) -> f32 {
    if frame.is_empty() {
        return 0.0;
    }
    frame.iter().sum::<f32>() / frame.len() as f32
}

/// Root-mean-square level of a slice, 0 for silence.
pub fn rms(samples: &[f32]) -> f32 {
    if samples.is_empty() {
        return 0.0;
    }
    (samples.iter().map(|s| s * s).sum::<f32>() / samples.len() as f32).sqrt()
}

/// A live capture. `stop` ends it and returns the audio; dropping without
/// stopping ends it too (the thread owns the stream and exits on hangup).
pub struct CaptureSession {
    shared: Arc<SharedCapture>,
    stop: Option<std::sync::mpsc::Sender<()>>,
    thread: Option<std::thread::JoinHandle<()>>,
}

impl CaptureSession {
    #[cfg(all(feature = "voice", target_os = "linux"))]
    pub fn start(on_level: Arc<dyn Fn(f32) + Send + Sync>) -> Result<Self, String> {
        let (ready_tx, ready_rx) =
            std::sync::mpsc::sync_channel::<Result<Arc<SharedCapture>, String>>(1);
        let (stop_tx, stop_rx) = std::sync::mpsc::channel::<()>();
        let thread = std::thread::spawn(move || {
            let stream = real::open_stream(on_level, ready_tx);
            if stream.is_some() {
                // Park until stop (or every sender is gone), then let the
                // stream drop with this thread.
                let _ = stop_rx.recv();
            }
            drop(stream);
        });
        let shared = ready_rx
            .recv()
            .map_err(|_| "The microphone thread ended before it could start".to_string())??;
        Ok(Self {
            shared,
            stop: Some(stop_tx),
            thread: Some(thread),
        })
    }

    #[cfg(not(all(feature = "voice", target_os = "linux")))]
    pub fn start(_on_level: Arc<dyn Fn(f32) + Send + Sync>) -> Result<Self, String> {
        Err(super::engine::UNAVAILABLE_MESSAGE.into())
    }

    /// Ends the capture and returns what was recorded.
    pub fn stop(mut self) -> CapturedAudio {
        self.end_thread();
        let samples = std::mem::take(&mut *self.shared.samples.lock().unwrap());
        CapturedAudio {
            samples,
            sample_rate: self.shared.sample_rate,
        }
    }

    /// Ends the capture and discards the audio.
    pub fn cancel(mut self) {
        self.end_thread();
    }

    fn end_thread(&mut self) {
        if let Some(stop) = self.stop.take() {
            let _ = stop.send(());
        }
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}

impl Drop for CaptureSession {
    fn drop(&mut self) {
        self.end_thread();
    }
}

#[cfg(all(feature = "voice", target_os = "linux"))]
mod real {
    use super::*;
    use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
    use cpal::{FromSample, Sample, SampleFormat, SizedSample};

    /// Opens the default input stream. On success the ready channel gets the
    /// shared capture state (which carries the device sample rate) and the
    /// stream keeps running on this thread; on failure it gets the error.
    pub fn open_stream(
        on_level: Arc<dyn Fn(f32) + Send + Sync>,
        ready: std::sync::mpsc::SyncSender<Result<Arc<SharedCapture>, String>>,
    ) -> Option<cpal::Stream> {
        match try_open(on_level) {
            Ok((stream, shared)) => {
                let _ = ready.send(Ok(shared));
                Some(stream)
            }
            Err(error) => {
                let _ = ready.send(Err(error));
                None
            }
        }
    }

    fn try_open(
        on_level: Arc<dyn Fn(f32) + Send + Sync>,
    ) -> Result<(cpal::Stream, Arc<SharedCapture>), String> {
        let host = cpal::default_host();
        let device = host
            .default_input_device()
            .ok_or_else(|| "No microphone was found on this device".to_string())?;
        let supported = device
            .default_input_config()
            .map_err(|error| format!("The microphone could not be read: {error}"))?;
        let sample_format = supported.sample_format();
        let config = supported.config();
        let channels = config.channels as usize;
        let shared = Arc::new(SharedCapture {
            samples: Mutex::new(Vec::new()),
            sample_rate: config.sample_rate,
            level_bits: AtomicU32::new(0),
            last_emit: Mutex::new(Instant::now() - LEVEL_EMIT_EVERY),
            on_level,
        });
        let stream = match sample_format {
            SampleFormat::F32 => build::<f32>(&device, config, channels, shared.clone()),
            SampleFormat::F64 => build::<f64>(&device, config, channels, shared.clone()),
            SampleFormat::I16 => build::<i16>(&device, config, channels, shared.clone()),
            SampleFormat::I32 => build::<i32>(&device, config, channels, shared.clone()),
            SampleFormat::U16 => build::<u16>(&device, config, channels, shared.clone()),
            SampleFormat::U8 => build::<u8>(&device, config, channels, shared.clone()),
            other => Err(format!(
                "The microphone's sample format ({other:?}) is not one Flow can hear yet"
            )),
        }?;
        stream
            .play()
            .map_err(|error| format!("The microphone could not be started: {error}"))?;
        Ok((stream, shared))
    }

    fn build<T>(
        device: &cpal::Device,
        config: cpal::StreamConfig,
        channels: usize,
        shared: Arc<SharedCapture>,
    ) -> Result<cpal::Stream, String>
    where
        T: SizedSample + Send + 'static,
        f32: FromSample<T>,
    {
        let stream = device
            .build_input_stream::<T, _, _>(
                config,
                move |data: &[T], _: &cpal::InputCallbackInfo| {
                    let converted: Vec<f32> = data.iter().map(|s| f32::from_sample(*s)).collect();
                    shared.push(&converted, channels);
                },
                move |error| {
                    // A dead device mid-listen ends the take at finish with
                    // whatever was captured; the error is logged, not hidden.
                    tracing::warn!("voice capture stream error: {error}");
                },
                None,
            )
            .map_err(|error| format!("The microphone could not be opened: {error}"))?;
        Ok(stream)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mix_frame_averages_channels() {
        assert_eq!(mix_frame(&[1.0, -1.0]), 0.0);
        assert_eq!(mix_frame(&[0.5, 0.25]), 0.375);
        assert_eq!(mix_frame(&[]), 0.0);
        assert_eq!(mix_frame(&[0.75]), 0.75);
    }

    #[test]
    fn rms_reads_silence_as_zero_and_a_tone_as_its_level() {
        assert_eq!(rms(&[]), 0.0);
        assert_eq!(rms(&[0.0; 16]), 0.0);
        let tone: Vec<f32> = (0..1600)
            .map(|i| (2.0 * std::f32::consts::PI * 440.0 * i as f32 / 16_000.0).sin() * 0.5)
            .collect();
        assert!((rms(&tone) - 0.5 / std::f32::consts::SQRT_2).abs() < 0.01);
    }

    #[test]
    fn push_mixes_down_and_tracks_a_level() {
        let levels = Arc::new(Mutex::new(Vec::new()));
        let seen = levels.clone();
        let shared = SharedCapture {
            samples: Mutex::new(Vec::new()),
            sample_rate: 48_000,
            level_bits: AtomicU32::new(0),
            last_emit: Mutex::new(Instant::now() - LEVEL_EMIT_EVERY),
            on_level: Arc::new(move |level| seen.lock().unwrap().push(level)),
        };
        // One stereo frame pair at full scale in both channels.
        shared.push(&[0.6, 0.6, -0.6, -0.6], 2);
        let samples = shared.samples.lock().unwrap();
        assert_eq!(*samples, vec![0.6, -0.6]);
        drop(samples);
        assert_eq!(levels.lock().unwrap().len(), 1);
        assert!(f32::from_bits(shared.level_bits.load(Ordering::Relaxed)) > 0.5);
    }
}
