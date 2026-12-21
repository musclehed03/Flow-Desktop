//! Tauri commands for Designer Core-Engine™ (native output).
//!
//! Thin wrappers over `services::native_audio`: the frontend's native output
//! path probes availability, lists devices, opens a stream, feeds
//! it decoded PCM, and closes it. Step E adds the EQ pair: set the
//! user's curve on the engine's DSP stage, and read back the brain's
//! verification verdict plus the measured track quality. An open that fails is data, not
//! an error — the result carries `active: false` and the engine's reason,
//! so the frontend falls back to the web path with an honest notice instead
//! of guessing. Only unexpected engine failures (invalid handle, poisoned
//! state) surface as command errors.

use tauri::State;

use crate::errors::{AppError, ErrorResponse};
use crate::services::native_audio::{
    NativeAudioCapabilities, NativeAudioDevice, NativeAudioOpenResult, NativeAudioState,
    NativeAudioStreamStatus,
};
use crate::services::native_eq::{EqVerification, NativeEqCurve, NativeEqStatus};

/// What the engine can do on this machine, plus the current stream state.
#[tauri::command]
pub fn native_audio_status(
    state: State<'_, NativeAudioState>,
) -> Result<NativeAudioCapabilities, ErrorResponse> {
    state
        .capabilities()
        .map_err(|error| AppError::Internal(format!("Native audio status failed: {error}")).into())
}

/// The active render endpoints. Empty when the engine has no output
/// backend on this platform. Needs no engine state — device enumeration
/// is a standalone engine call.
#[tauri::command]
pub fn native_audio_devices() -> Result<Vec<NativeAudioDevice>, ErrorResponse> {
    NativeAudioState::devices().map_err(|error| {
        AppError::Internal(format!("Native audio device list failed: {error}")).into()
    })
}

/// Opens a stream on `device_id` (`None` = the default endpoint)
/// at `sample_rate` / `channels`. The engine negotiates the container
/// representation; the rate and channels never change. Never opens a shared
/// stream. The stream is exclusive only on WASAPI; a PipeWire stream opens
/// with `active: true, exclusive: false`.
#[tauri::command]
pub fn native_audio_open(
    state: State<'_, NativeAudioState>,
    device_id: Option<String>,
    sample_rate: u32,
    channels: u16,
) -> Result<NativeAudioOpenResult, ErrorResponse> {
    state
        .open(device_id.as_deref(), sample_rate, channels)
        .map_err(|error| AppError::Internal(format!("Native audio open failed: {error}")).into())
}

/// Feeds interleaved little-endian f32 PCM for the open stream. The bytes
/// must match the negotiated rate and channels; the engine rejects a
/// mismatched or over-full feed instead of resampling or truncating.
#[tauri::command]
pub fn native_audio_feed(
    state: State<'_, NativeAudioState>,
    pcm: Vec<u8>,
    sample_rate: u32,
    channels: u16,
) -> Result<NativeAudioStreamStatus, ErrorResponse> {
    state
        .feed(&pcm, sample_rate, channels)
        .map_err(|error| AppError::Internal(format!("Native audio feed failed: {error}")).into())
}

/// Closes the stream, releasing exclusive control. Safe with no stream open.
#[tauri::command]
pub fn native_audio_close(state: State<'_, NativeAudioState>) -> Result<(), ErrorResponse> {
    state
        .close()
        .map_err(|error| AppError::Internal(format!("Native audio close failed: {error}")).into())
}

/// Sets (or clears, with `curve: null`) the user's EQ curve on the
/// native path (Step E): the engine's own DSP stage applies it, and the
/// brain starts verifying it. The returned verdict is the state as of
/// the change — a measured verdict arrives later and is read through
/// `native_audio_eq_status`.
#[tauri::command]
pub fn native_audio_set_eq(
    state: State<'_, NativeAudioState>,
    curve: Option<NativeEqCurve>,
) -> Result<EqVerification, ErrorResponse> {
    state
        .set_eq(curve)
        .map_err(|error| AppError::Internal(format!("Native audio EQ set failed: {error}")).into())
}

/// Step E-Auto: store the Auto EQ configuration — the persisted
/// on/off setting, her taste anchor as per-band gains, and the matched
/// output-device profile's gains when the device is known. `takeover`
/// is her explicit hand-back; a routine push never steals the EQ from
/// a manual curve in charge.
#[tauri::command]
pub fn native_audio_set_auto_eq_config(
    state: State<'_, NativeAudioState>,
    config: crate::services::auto_eq::AutoEqConfig,
) -> Result<crate::services::auto_eq::AutoEqStatus, ErrorResponse> {
    state.set_auto_eq_config(config).map_err(|error| {
        AppError::Internal(format!("Native audio Auto EQ config failed: {error}")).into()
    })
}

/// The Step E snapshot: the EQ verification verdict so far, plus the
/// brain's measured quality of the playing track (the seal's measured
/// input; `null` until audio has been fed).
#[tauri::command]
pub fn native_audio_eq_status(
    state: State<'_, NativeAudioState>,
) -> Result<NativeEqStatus, ErrorResponse> {
    state.eq_status().map_err(|error| {
        AppError::Internal(format!("Native audio EQ status failed: {error}")).into()
    })
}
