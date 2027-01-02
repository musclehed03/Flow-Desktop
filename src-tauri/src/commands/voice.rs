//! Voice dictation commands: the thin Tauri skin over `crate::voice`.
//! Events: `voice://level` (the live listening meter, an f32 0..=1) and
//! `voice://model-progress` (a `ModelProgress`) — everything else is a
//! request/response command.

use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use tauri::{AppHandle, Emitter, State};

use crate::errors::{AppError, ErrorResponse};
use crate::voice::{ModelStatus, VoiceService, VoiceTranscript};

pub const LEVEL_EVENT: &str = "voice://level";
pub const PROGRESS_EVENT: &str = "voice://model-progress";

/// Builds the managed voice service for this install, wired to app events.
/// Models live in `app_data_dir/voice-models` — device-local, never synced,
/// never in a profile export (the custom font's rule).
pub fn voice_service(app: &AppHandle, app_data_dir: PathBuf) -> Arc<VoiceService> {
    let level_app = app.clone();
    let progress_app = app.clone();
    Arc::new(VoiceService::new(
        app_data_dir.join("voice-models"),
        Arc::new(move |level| {
            let _ = level_app.emit(LEVEL_EVENT, level);
        }),
        Arc::new(move |progress| {
            let _ = progress_app.emit(PROGRESS_EVENT, progress);
        }),
    ))
}

/// The slow reaper that gives the warm whisper context's RAM back after the
/// idle timeout. Spawned once at startup.
pub fn spawn_engine_reaper(service: Arc<VoiceService>) {
    tauri::async_runtime::spawn(async move {
        loop {
            tokio::time::sleep(Duration::from_secs(60)).await;
            service.unload_idle_engine();
        }
    });
}

fn voice_error(error: String) -> ErrorResponse {
    AppError::Internal(error).into()
}

/// Whether this build can listen at all (Linux + the `voice` feature in v1).
/// The frontend hides the mic button when this is false — no dead buttons.
#[tauri::command]
pub fn voice_available(service: State<'_, Arc<VoiceService>>) -> bool {
    service.available()
}

#[tauri::command]
pub fn voice_model_status(
    service: State<'_, Arc<VoiceService>>,
    model: String,
) -> Result<ModelStatus, ErrorResponse> {
    service.model_status(&model).map_err(voice_error)
}

/// Starts the (one at a time) model download and returns at once; progress
/// arrives as `voice://model-progress` events and through
/// `voice_model_status`. The download only ever starts from this command —
/// never silently, never as a side effect of a mic press.
#[tauri::command]
pub fn voice_model_download(
    service: State<'_, Arc<VoiceService>>,
    model: String,
) -> Result<(), ErrorResponse> {
    service.begin_download(&model).map_err(voice_error)?;
    let service = service.inner().clone();
    tauri::async_runtime::spawn(async move {
        service
            .run_download(crate::api::http::shared_client())
            .await;
    });
    Ok(())
}

#[tauri::command]
pub fn voice_model_download_cancel(service: State<'_, Arc<VoiceService>>) {
    service.cancel_download();
}

/// Begins a push-to-talk listen with the given model (already downloaded).
#[tauri::command]
pub fn voice_begin(
    service: State<'_, Arc<VoiceService>>,
    model: String,
) -> Result<(), ErrorResponse> {
    service.unload_idle_engine();
    service.begin_listening(&model).map_err(voice_error)
}

/// Ends the listen and transcribes. The decode takes seconds on modest
/// hardware, so it runs on a blocking thread, never the UI's runtime.
#[tauri::command]
pub async fn voice_finish(
    service: State<'_, Arc<VoiceService>>,
    model: String,
) -> Result<VoiceTranscript, ErrorResponse> {
    let service = service.inner().clone();
    tauri::async_runtime::spawn_blocking(move || service.finish_listening(&model))
        .await
        .map_err(|error| voice_error(format!("The voice task ended early: {error}")))?
        .map_err(voice_error)
}

#[tauri::command]
pub fn voice_cancel(service: State<'_, Arc<VoiceService>>) {
    service.cancel_listening();
}
