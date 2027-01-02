//! Resampling the capture to whisper's 16 kHz mono f32. Builds with the
//! voice engine use rubato's FFT resampler (whole-clip `process_all`: a
//! push-to-talk utterance is a few seconds already in memory, not a stream
//! to keep up with). Builds without it (every platform but Linux in v1)
//! never capture real audio — the engine there is `UnavailableEngine` — so
//! they get a small linear-interpolation resampler instead of the rubato
//! dependency; the function's contract holds either way.

#[cfg(all(feature = "voice", target_os = "linux"))]
use rubato::audioadapter_buffers::direct::InterleavedSlice;
#[cfg(all(feature = "voice", target_os = "linux"))]
use rubato::{Fft, FixedSync, Resampler};

/// The sample rate whisper.cpp decodes.
pub const TARGET_RATE: u32 = 16_000;

/// Converts mono samples at `source_rate` to 16 kHz mono. A capture already
/// at 16 kHz passes through untouched.
pub fn to_16k_mono(samples: &[f32], source_rate: u32) -> Result<Vec<f32>, String> {
    if samples.is_empty() || source_rate == 0 {
        return Ok(Vec::new());
    }
    if source_rate == TARGET_RATE {
        return Ok(samples.to_vec());
    }
    #[cfg(all(feature = "voice", target_os = "linux"))]
    {
        to_16k_rubato(samples, source_rate)
    }
    #[cfg(not(all(feature = "voice", target_os = "linux")))]
    {
        Ok(to_16k_linear(samples, source_rate))
    }
}

#[cfg(all(feature = "voice", target_os = "linux"))]
fn to_16k_rubato(samples: &[f32], source_rate: u32) -> Result<Vec<f32>, String> {
    let mut resampler = Fft::<f32>::new(
        source_rate as usize,
        TARGET_RATE as usize,
        1024,
        1,
        FixedSync::Input,
    )
    .map_err(|error| format!("Could not build the voice resampler: {error}"))?;
    let adapter = InterleavedSlice::new(&samples[..], 1, samples.len())
        .map_err(|error| format!("Could not hand audio to the resampler: {error}"))?;
    let output = resampler
        .process_all(&adapter, samples.len(), None)
        .map_err(|error| format!("Could not resample the recording: {error}"))?;
    Ok(output.take_data())
}

/// Linear-interpolation resampling, only compiled where rubato is not: those
/// builds never run it on real captures, but it keeps `to_16k_mono` honest
/// (and its tests meaningful) on every platform.
#[cfg(not(all(feature = "voice", target_os = "linux")))]
fn to_16k_linear(samples: &[f32], source_rate: u32) -> Vec<f32> {
    let ratio = TARGET_RATE as f64 / source_rate as f64;
    let out_len = (samples.len() as f64 * ratio).round() as usize;
    let mut output = Vec::with_capacity(out_len);
    for i in 0..out_len {
        let position = i as f64 / ratio;
        let index = position.floor() as usize;
        let frac = (position - index as f64) as f32;
        let current = samples[index];
        let next = samples.get(index + 1).copied().unwrap_or(current);
        output.push(current + (next - current) * frac);
    }
    output
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sine(rate: u32, hz: f32, seconds: f32) -> Vec<f32> {
        let count = (rate as f32 * seconds) as usize;
        (0..count)
            .map(|i| (2.0 * std::f32::consts::PI * hz * i as f32 / rate as f32).sin() * 0.5)
            .collect()
    }

    fn rms(samples: &[f32]) -> f32 {
        (samples.iter().map(|s| s * s).sum::<f32>() / samples.len() as f32).sqrt()
    }

    #[test]
    fn passthrough_at_target_rate() {
        let input = sine(TARGET_RATE, 440.0, 0.25);
        let output = to_16k_mono(&input, TARGET_RATE).unwrap();
        assert_eq!(output, input);
    }

    #[test]
    fn empty_input_is_empty_output() {
        assert!(to_16k_mono(&[], 48_000).unwrap().is_empty());
    }

    #[test]
    fn downsamples_48k_to_about_a_third() {
        let input = sine(48_000, 440.0, 1.0);
        let output = to_16k_mono(&input, 48_000).unwrap();
        let expected = 16_000.0;
        let got = output.len() as f32;
        assert!(
            (got - expected).abs() / expected < 0.05,
            "expected ~{expected} samples, got {got}"
        );
        // The tone survives: similar loudness, similar zero-crossing rate.
        assert!((rms(&output) - rms(&input)).abs() < 0.05);
        let crossings = output.windows(2).filter(|w| w[0] * w[1] < 0.0).count();
        assert!(
            (crossings as f32 - 880.0).abs() < 60.0,
            "440 Hz for 1 s should cross zero ~880 times, got {crossings}"
        );
    }
}
