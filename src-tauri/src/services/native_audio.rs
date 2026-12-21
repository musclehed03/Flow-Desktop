//! Designer Core-Engine™ — native output (Deviant Multimedia Engine™ hands).
//!
//! Flow's Rust backend calls the engine's `dae_*` functions directly as Rust
//! functions: the engine arrives as the `hands` half of the
//! `designer-core-engine` assembly crate (Cargo git dependency, rlib path),
//! and its `ffi` module is public. Its backend modules are private, so this
//! is the only usable surface — there is no separate DLL to ship, find, or
//! version-skew against; the engine links statically into the app. The
//! assembly's other half, the Deviant NomosLock™ brain, is called from
//! `services::track_analysis` (Step D) and `services::native_eq` (Step E).
//!
//! One engine handle per process, held in Tauri managed state
//! (`NativeAudioState`). The engine never opens a shared stream: an exclusive
//! open that fails reports `exclusive: false` with the engine's reason, and
//! the frontend falls back to the web path with an honest notice. Which
//! output backend the engine has is the engine's own answer, reported in
//! its capabilities as `output_backend`: `wasapi` on Windows, `pipewire`
//! in Flow's Linux builds (the `pipewire-backend` feature is enabled there
//! through the target-gated hands dependency in Cargo.toml), and `none`
//! in a default-features build anywhere else — where it honestly reports
//! `hardware_output_available: false` and every open fails the same way:
//! the same code path, no special-casing. A PipeWire open succeeds
//! *non-exclusively*: the open result reports `active: true` with
//! `exclusive: false`, and callers must not read `exclusive` as success —
//! `active` is whether a stream opened at all.
//!
//! Step E lives here too: while this path carries the audio, the user's
//! EQ curve is applied by the engine's own DSP stage (`dae_apply_eq_json`)
//! instead of the WebAudio chain, and every fed chunk also crosses
//! `services::native_eq`, where the Deviant NomosLock™ brain verifies the
//! applied curve and measures the track's own quality for the seal.

use designer_core_engine::hands::ffi;
use serde::{Deserialize, Serialize};
use std::ffi::{CString, c_char};
use std::sync::Mutex;

use crate::services::native_eq::{EqVerification, NativeEqCurve, NativeEqService, NativeEqStatus};

/// The format Flow requests: 48 kHz stereo, 24 valid bits in a 32-bit integer
/// container — the same request the standalone hardware test makes. The engine
/// negotiates sample representations at the same rate and channels; it never
/// substitutes another rate or layout.
pub const NATIVE_REQUEST_CONTAINER_BITS: u16 = 32;
pub const NATIVE_REQUEST_VALID_BITS: u16 = 24;

/// One render endpoint, as the engine enumerates it.
#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct NativeAudioDevice {
    pub id: String,
    pub name: String,
}

/// The PCM representation the device actually accepted.
#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct NativeAudioFormat {
    pub sample_rate: u32,
    pub channels: u16,
    pub container_bits: u16,
    pub valid_bits: u16,
    pub float: bool,
}

/// The live stream snapshot the engine reports.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct NativeAudioStreamStatus {
    pub active: bool,
    pub exclusive: bool,
    pub format: Option<NativeAudioFormat>,
    pub error: Option<String>,
    pub underrun_frames: u64,
    pub queued_frames: usize,
    pub pending_device_frames: usize,
}

/// Attribution for the engine stack linked into this build, built from the
/// Designer assembly's own pinned-revision constants so it cannot drift
/// from the Cargo pin.
fn engine_attribution() -> String {
    fn short(rev: &str) -> &str {
        rev.get(..7).unwrap_or(rev)
    }
    format!(
        "Designer Core-Engine (hands {}, brain {})",
        short(designer_core_engine::DEVIANT_MULTIMEDIA_ENGINE_REV),
        short(designer_core_engine::NOMOSLOCK_REV),
    )
}

/// The fallback when an engine build predates backend reporting: it claims
/// no output backend.
fn default_output_backend() -> String {
    "none".to_string()
}

/// What the engine can do on this machine, plus the current stream state.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct NativeAudioCapabilities {
    pub hardware_output_available: bool,
    /// The output backend the engine itself reports for this build:
    /// `wasapi`, `pipewire`, or `none`.
    #[serde(default = "default_output_backend")]
    pub output_backend: String,
    /// Which engine stack is linked in (the Designer assembly and its
    /// pinned half revisions).
    #[serde(default = "engine_attribution")]
    pub engine: String,
    pub supported_decoders: Vec<String>,
    pub stream: NativeAudioStreamStatus,
}

/// The result of an open attempt. A failure is data, not an error:
/// `active` is false and `error` carries the engine's reason, so the
/// caller can fall back honestly instead of guessing. `exclusive` says
/// only whether the opened stream holds the device exclusively (WASAPI);
/// a PipeWire stream opens with `active: true, exclusive: false`.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct NativeAudioOpenResult {
    pub active: bool,
    pub exclusive: bool,
    pub format: Option<NativeAudioFormat>,
    pub error: Option<String>,
}

/// The engine handle for this process. Created lazily on first use; the engine
/// is process-scoped, so there is no shutdown to run at exit.
pub struct NativeAudioState {
    handle: Mutex<Option<u64>>,
    /// Step E: the verified-EQ + measured-quality service. Fed chunks
    /// cross it (brain verification windows + the seal's measurement);
    /// curve changes go out through it to the engine's DSP stage.
    eq: Mutex<NativeEqService>,
}

impl Default for NativeAudioState {
    fn default() -> Self {
        Self {
            handle: Mutex::new(None),
            eq: Mutex::new(NativeEqService::new()),
        }
    }
}

/// Reads a NUL-terminated engine string: probe the size, then fetch it.
/// Mirrors the engine's own hardware test.
fn abi_string(mut call: impl FnMut(*mut c_char, usize) -> usize) -> Result<String, String> {
    for _ in 0..8 {
        let size = call(std::ptr::null_mut(), 0);
        if size == 0 {
            return Err("engine could not return text".into());
        }
        if size > 16 * 1024 * 1024 {
            return Err("engine text response exceeds limit".into());
        }
        let mut buf = vec![0u8; size];
        let required = call(buf.as_mut_ptr().cast(), buf.len());
        if required == 0 {
            return Err("engine text query failed".into());
        }
        if required <= buf.len() {
            if buf[required - 1] != 0 {
                return Err("engine text was not NUL terminated".into());
            }
            return String::from_utf8(buf[..required - 1].to_vec()).map_err(|e| e.to_string());
        }
    }
    Err("engine text size kept changing; giving up".into())
}

fn last_error() -> String {
    abi_string(|p, n| unsafe { ffi::dae_last_error(p, n) })
        .unwrap_or_else(|_| "engine error unavailable".into())
}

/// The engine's capabilities JSON: only the fields Flow reads.
#[derive(Deserialize)]
struct CapabilitiesJson {
    #[serde(default)]
    hardware_output_available: bool,
    #[serde(default = "default_output_backend")]
    output_backend: String,
    #[serde(default)]
    supported_decoders: Vec<String>,
    #[serde(default)]
    stream: NativeAudioStreamStatus,
}

impl NativeAudioState {
    fn handle(&self) -> Result<u64, String> {
        let mut slot = self
            .handle
            .lock()
            .map_err(|_| "native audio state poisoned".to_string())?;
        if let Some(id) = *slot {
            return Ok(id);
        }
        let id = ffi::dae_init();
        if id == 0 {
            return Err(last_error());
        }
        *slot = Some(id);
        Ok(id)
    }

    fn capabilities_json(id: u64) -> Result<NativeAudioCapabilities, String> {
        let text = abi_string(|p, n| unsafe { ffi::dae_capabilities_json(id, p, n) })
            .map_err(|e| format!("{e}: {}", last_error()))?;
        let parsed: CapabilitiesJson = serde_json::from_str(&text).map_err(|e| e.to_string())?;
        Ok(NativeAudioCapabilities {
            hardware_output_available: parsed.hardware_output_available,
            output_backend: parsed.output_backend,
            engine: engine_attribution(),
            supported_decoders: parsed.supported_decoders,
            stream: parsed.stream,
        })
    }

    /// What the engine can do here, plus the current stream state.
    pub fn capabilities(&self) -> Result<NativeAudioCapabilities, String> {
        let id = self.handle()?;
        Self::capabilities_json(id)
    }

    /// The active render endpoints. Empty when the engine has no output
    /// backend on this platform. Device enumeration needs no engine
    /// handle — `dae_devices_json` is standalone.
    pub fn devices() -> Result<Vec<NativeAudioDevice>, String> {
        let text = abi_string(|p, n| unsafe { ffi::dae_devices_json(p, n) })
            .map_err(|e| format!("{e}: {}", last_error()))?;
        serde_json::from_str(&text).map_err(|e| e.to_string())
    }

    /// Opens a stream on `device_id` (`None` = the default endpoint) at
    /// `sample_rate` / `channels`. The engine negotiates the container
    /// representation; the rate and channels never change. Never opens a
    /// shared stream: on failure the result carries `active: false` and
    /// the engine's reason. A successful PipeWire open is not exclusive
    /// and says so (`exclusive: false`); only WASAPI opens exclusively.
    pub fn open(
        &self,
        device_id: Option<&str>,
        sample_rate: u32,
        channels: u16,
    ) -> Result<NativeAudioOpenResult, String> {
        if !(8000..=384_000).contains(&sample_rate) {
            return Err(format!("unsupported sample rate: {sample_rate} Hz"));
        }
        if !(1..=2).contains(&channels) {
            return Err(format!("unsupported channel count: {channels}"));
        }
        let id = self.handle()?;
        let device = match device_id {
            Some(device) => Some(CString::new(device).map_err(|e| e.to_string())?),
            None => None,
        };
        let device_ptr = device.as_ref().map_or(std::ptr::null(), |c| c.as_ptr());
        let code = unsafe {
            ffi::dae_open_exclusive(
                id,
                device_ptr,
                sample_rate,
                channels,
                NATIVE_REQUEST_CONTAINER_BITS,
                NATIVE_REQUEST_VALID_BITS,
                0,
            )
        };
        if code != 0 {
            return Ok(NativeAudioOpenResult {
                active: false,
                exclusive: false,
                format: None,
                error: Some(last_error()),
            });
        }
        let status = Self::capabilities_json(id)?.stream;
        if status.active {
            // A new stream is a new track for measurement: the EQ
            // verdict and the seal's quality windows restart, and the
            // stored curve is re-applied so the engine's DSP is rebuilt
            // at this stream's format (best-effort: the curve is also
            // stored engine-side, and a failed re-apply surfaces on the
            // next explicit set_eq instead of failing this open).
            if let Ok(mut eq) = self.eq.lock() {
                eq.reset_track();
                if let Some(curve) = eq.current_curve() {
                    let _ = Self::apply_eq_json(id, &curve.engine_json());
                }
            }
        }
        Ok(NativeAudioOpenResult {
            active: status.active,
            exclusive: status.active && status.exclusive,
            format: status.format,
            error: status.error,
        })
    }

    /// Hands one EQ curve document to the engine's DSP stage.
    fn apply_eq_json(id: u64, json: &str) -> Result<(), String> {
        let document = CString::new(json).map_err(|e| e.to_string())?;
        let code = unsafe { ffi::dae_apply_eq_json(id, document.as_ptr()) };
        if code != 0 {
            return Err(last_error());
        }
        Ok(())
    }

    /// Sets (or clears, with `None`) the user's EQ curve on the native
    /// path: the curve is validated, applied by the engine's own DSP
    /// stage, and the brain starts verifying it against the audio that
    /// follows. Returns the verification state as of the change (a
    /// verdict lands only after post-change audio has been measured).
    pub fn set_eq(&self, curve: Option<NativeEqCurve>) -> Result<EqVerification, String> {
        let id = self.handle()?;
        let mut eq = self
            .eq
            .lock()
            .map_err(|_| "native EQ state poisoned".to_string())?;
        eq.set_curve(curve, |json| Self::apply_eq_json(id, json))
    }

    /// Step E-Auto: store the Auto EQ configuration (setting + taste /
    /// device profile data). Transitions that change who owns the EQ
    /// re-apply the newly owning curve through the same engine call.
    pub fn set_auto_eq_config(
        &self,
        config: crate::services::auto_eq::AutoEqConfig,
    ) -> Result<crate::services::auto_eq::AutoEqStatus, String> {
        let id = self.handle()?;
        let mut eq = self
            .eq
            .lock()
            .map_err(|_| "native EQ state poisoned".to_string())?;
        eq.set_auto_config(config, |json| Self::apply_eq_json(id, json))
    }

    /// The Step E snapshot: the EQ verdict so far and the measured
    /// quality of the playing track (the seal's measured input).
    pub fn eq_status(&self) -> Result<NativeEqStatus, String> {
        let eq = self
            .eq
            .lock()
            .map_err(|_| "native EQ state poisoned".to_string())?;
        Ok(eq.status())
    }

    /// Feeds interleaved little-endian f32 PCM for the open stream. The bytes
    /// must match the negotiated rate and channels; the engine rejects a
    /// mismatched, empty, or over-full feed instead of resampling or
    /// truncating. Returns the stream snapshot after the feed.
    pub fn feed(
        &self,
        pcm_bytes: &[u8],
        sample_rate: u32,
        channels: u16,
    ) -> Result<NativeAudioStreamStatus, String> {
        if pcm_bytes.is_empty() || !pcm_bytes.len().is_multiple_of(4) {
            return Err("PCM feed must be whole f32 samples".into());
        }
        // The engine takes &[f32]; the byte buffer is not f32-aligned, so
        // decode instead of reinterpreting the pointer. The length check
        // above guarantees the remainder is empty.
        let (chunks, _remainder) = pcm_bytes.as_chunks::<4>();
        let samples: Vec<f32> = chunks
            .iter()
            .map(|chunk| f32::from_le_bytes(*chunk))
            .collect();
        let id = self.handle()?;
        let code = unsafe {
            ffi::dae_feed_frames(id, samples.as_ptr(), samples.len(), sample_rate, channels)
        };
        if code != 0 {
            return Err(last_error());
        }
        // The samples the engine just accepted are the ones playing:
        // the brain's EQ-verification windows and the seal's quality
        // measurement observe exactly those, nothing else. When this
        // chunk matures a track's measurement, the EQ service hands
        // back a freshly generated Auto EQ curve to apply — a refusal
        // is reported back so the status never claims it landed.
        let pending_auto = if let Ok(mut eq) = self.eq.lock() {
            eq.observe(&samples, sample_rate, channels)
        } else {
            None
        };
        if let Some(json) = pending_auto {
            if let Err(error) = Self::apply_eq_json(id, &json) {
                if let Ok(mut eq) = self.eq.lock() {
                    eq.note_auto_apply_failed(error);
                }
            }
        }
        Ok(Self::capabilities_json(id)?.stream)
    }

    /// Closes the stream, releasing exclusive control. Safe to call with no
    /// stream open.
    pub fn close(&self) -> Result<(), String> {
        let id = self.handle()?;
        let code = ffi::dae_close_stream(id);
        if code != 0 {
            return Err(last_error());
        }
        if let Ok(mut eq) = self.eq.lock() {
            eq.reset_track();
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn abi_string_probes_then_fetches() {
        let text = abi_string(|out, capacity| {
            let wanted = b"exclusive held\0";
            if out.is_null() || capacity == 0 {
                return wanted.len();
            }
            let take = wanted.len().min(capacity);
            unsafe {
                std::ptr::copy_nonoverlapping(wanted.as_ptr().cast(), out, take);
            }
            wanted.len()
        })
        .unwrap();
        assert_eq!(text, "exclusive held");
    }

    #[test]
    fn abi_string_rejects_missing_nul() {
        let err = abi_string(|out, capacity| {
            if out.is_null() || capacity == 0 {
                return 4;
            }
            unsafe {
                std::ptr::copy_nonoverlapping(b"nope".as_ptr().cast(), out, 4);
            }
            4
        })
        .unwrap_err();
        assert!(err.contains("NUL"), "{err}");
    }

    #[test]
    fn capabilities_json_parses_honest_status() {
        let parsed: NativeAudioCapabilities = serde_json::from_str(
            r#"{"abi_version":1,"hardware_output_available":true,"output_backend":"wasapi",
            "supported_decoders":["aac-lc","flac"],
            "stream":{"active":true,"exclusive":true,
            "format":{"sample_rate":48000,"channels":2,"container_bits":32,"valid_bits":24,"float":false},
            "error":null,"underrun_frames":3,"queued_frames":120,"pending_device_frames":64}}"#,
        )
        .unwrap();
        assert!(parsed.hardware_output_available);
        assert_eq!(parsed.output_backend, "wasapi");
        assert!(
            parsed.engine.contains("Designer Core-Engine"),
            "{}",
            parsed.engine
        );
        assert!(parsed.stream.active);
        assert!(parsed.stream.exclusive);
        assert_eq!(parsed.stream.format.unwrap().valid_bits, 24);
        assert_eq!(parsed.stream.underrun_frames, 3);
    }

    #[test]
    fn devices_json_parses() {
        let devices: Vec<NativeAudioDevice> =
            serde_json::from_str(r#"[{"id":"{0.0.0.00000000}.{abc}","name":"CM01 DAC"}]"#).unwrap();
        assert_eq!(devices.len(), 1);
        assert_eq!(devices[0].name, "CM01 DAC");
    }

    #[test]
    fn open_rejects_impossible_formats_before_touching_the_engine() {
        let state = NativeAudioState::default();
        assert!(state.open(None, 0, 2).is_err());
        assert!(state.open(None, 48000, 0).is_err());
        assert!(state.open(None, 48000, 3).is_err());
    }

    #[test]
    fn feed_rejects_unaligned_bytes() {
        let state = NativeAudioState::default();
        assert!(state.feed(&[0u8; 3], 48000, 2).is_err());
        assert!(state.feed(&[], 48000, 2).is_err());
    }

    // Off Windows the Designer hands have whichever backend this build
    // enabled: `none` for a default-features build, `pipewire` for Flow's
    // Linux builds. Flow's crate cannot cfg on the hands' feature, so this
    // test branches on the backend the engine actually reports and holds
    // each answer to its own truth — never a faked stream either way.
    #[cfg(not(windows))]
    #[test]
    fn non_windows_build_is_honest_about_its_backend() {
        let state = NativeAudioState::default();
        let caps = state.capabilities().unwrap();
        match caps.output_backend.as_str() {
            "none" => {
                assert!(!caps.hardware_output_available);
                assert_eq!(NativeAudioState::devices().unwrap(), Vec::new());
                let opened = state.open(None, 48000, 2).unwrap();
                assert!(!opened.active);
                assert!(!opened.exclusive);
                assert!(opened.format.is_none());
                let reason = opened.error.unwrap();
                assert!(reason.contains("Windows"), "{reason}");
                assert!(reason.contains("no shared stream"), "{reason}");
            }
            "pipewire" => {
                // The backend exists and says so. Whether a stream can
                // actually open needs a running PipeWire daemon, so that
                // is exercised by the Toshiba dynamic test, not here; what
                // must hold in every environment is that nothing claims a
                // stream — or exclusivity — before one opens.
                assert!(caps.hardware_output_available);
                assert!(!caps.stream.active);
                assert!(!caps.stream.exclusive);
            }
            other => panic!("unexpected output_backend from the engine: {other}"),
        }
    }

    #[test]
    fn set_eq_applies_a_valid_curve_and_reports_pending() {
        use crate::services::native_eq::{EqVerificationStatus, NativeEqBand, NativeEqBandType};
        let state = NativeAudioState::default();
        let curve = NativeEqCurve {
            preamp_db: -3.0,
            bands: vec![NativeEqBand {
                frequency: 1000.0,
                gain: 6.0,
                q: 1.0,
                band_type: NativeEqBandType::Peak,
                enabled: true,
            }],
        };
        // The engine stores an EQ plan without any stream open (its own
        // seam tests pin that), so this holds in every build config.
        let verdict = state.set_eq(Some(curve)).unwrap();
        assert_eq!(verdict.status, EqVerificationStatus::NotMeasured);
        assert!(!verdict.verified);
        let status = state.eq_status().unwrap();
        assert_eq!(status.measured_quality, None);
        // Clearing applies the flat document and stores no curve.
        let verdict = state.set_eq(None).unwrap();
        assert_eq!(verdict.status, EqVerificationStatus::NotMeasured);
    }

    #[test]
    fn set_eq_rejects_an_out_of_range_curve() {
        let state = NativeAudioState::default();
        let curve = NativeEqCurve {
            preamp_db: 99.0,
            bands: Vec::new(),
        };
        assert!(state.set_eq(Some(curve)).is_err());
    }

    #[cfg(not(windows))]
    #[test]
    fn feed_without_an_open_stream_fails() {
        let state = NativeAudioState::default();
        let err = state.feed(&0f32.to_le_bytes(), 48000, 2).unwrap_err();
        assert!(err.contains("no output stream"), "{err}");
    }
}
