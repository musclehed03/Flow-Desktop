//! Tauri commands for Google Cast discovery, session lifecycle, media loading,
//! playback controls, and custom receiver state sync.

use std::time::Duration;
use tauri::{AppHandle, State};

use crate::cast::discovery::{CastDevice, DEFAULT_DISCOVERY_TIMEOUT, discover_devices};
use crate::cast::protocol::{CastCustomState, CastErrorPayload};
use crate::cast::session::{
    CastLoadRequest, CastSessionManager, CastSessionSnapshot, CastStopResult,
};
use crate::streaming::proxy::StreamingManager;

#[tauri::command]
pub async fn cast_discover(timeout_ms: Option<u64>) -> Result<Vec<CastDevice>, CastErrorPayload> {
    let timeout = timeout_ms.map_or(DEFAULT_DISCOVERY_TIMEOUT, Duration::from_millis);
    discover_devices(timeout).await
}

#[tauri::command]
pub async fn cast_connect(
    app: AppHandle,
    cast: State<'_, CastSessionManager>,
    device: CastDevice,
) -> Result<CastSessionSnapshot, CastErrorPayload> {
    cast.connect(device, Some(app)).await
}

#[tauri::command]
pub async fn cast_load(
    cast: State<'_, CastSessionManager>,
    streaming: State<'_, StreamingManager>,
    request: CastLoadRequest,
) -> Result<CastSessionSnapshot, CastErrorPayload> {
    cast.load(request, streaming.get_port(), streaming.get_image_port())
        .await
}

#[tauri::command]
pub async fn cast_play(cast: State<'_, CastSessionManager>) -> Result<(), CastErrorPayload> {
    cast.play().await
}

#[tauri::command]
pub async fn cast_pause(cast: State<'_, CastSessionManager>) -> Result<(), CastErrorPayload> {
    cast.pause().await
}

#[tauri::command]
pub async fn cast_seek(
    cast: State<'_, CastSessionManager>,
    position_seconds: f64,
) -> Result<(), CastErrorPayload> {
    cast.seek(position_seconds).await
}

#[tauri::command]
pub async fn cast_set_volume(
    cast: State<'_, CastSessionManager>,
    level: f64,
    muted: bool,
) -> Result<(), CastErrorPayload> {
    cast.set_volume(level, muted).await
}

#[tauri::command]
pub async fn cast_sync_state(
    cast: State<'_, CastSessionManager>,
    state: CastCustomState,
) -> Result<(), CastErrorPayload> {
    cast.sync_custom_state(state).await
}

#[tauri::command]
pub async fn cast_stop(
    cast: State<'_, CastSessionManager>,
) -> Result<CastStopResult, CastErrorPayload> {
    cast.stop().await
}

#[tauri::command]
pub async fn cast_status(
    cast: State<'_, CastSessionManager>,
) -> Result<CastSessionSnapshot, CastErrorPayload> {
    cast.refresh_media_status().await
}
