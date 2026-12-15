//! Tauri command for querying the real audio output sink (PipeWire/PulseAudio).

use crate::services::audio_output::{AudioOutputInfo, query_audio_output_sink};

/// Returns the real audio output sink for this app's active stream, falling back
/// to the system default sink, or honestly reporting `unknown`.
#[tauri::command]
pub async fn get_audio_output_sink() -> AudioOutputInfo {
    tokio::task::spawn_blocking(query_audio_output_sink)
        .await
        .unwrap_or_else(|_| AudioOutputInfo::unknown("Audio output query interrupted"))
}
