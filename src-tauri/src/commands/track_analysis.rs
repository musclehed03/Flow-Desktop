//! Tauri commands for Designer Core-Engine™ brain track analysis (Step D).
//!
//! Thin wrappers over `services::track_analysis`: the frontend opens a
//! session for a track, feeds decoded PCM in blocks, and finishes to get
//! the brain's measured transition (or an honest abstention). A failed or
//! abstained analysis is data, not an error — the track simply keeps its
//! plain timed fade. Only misuse (feeding a session that does not exist,
//! malformed PCM) surfaces as a command error, and the frontend treats
//! those as "no transition" too.

use serde::Serialize;
use tauri::State;

use crate::errors::{AppError, ErrorResponse};
use crate::services::track_analysis::{AnalysisMode, TrackAnalysisState, TrackTransition};

/// The finished answer for a track: `transition` is `None` when the
/// brain abstained (no confident tempo lock and no locked key).
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrackAnalysisResult {
    pub transition: Option<TrackTransition>,
}

/// Whether a track already has a cached answer this process, and the
/// answer itself when it does.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrackAnalysisCached {
    pub analyzed: bool,
    pub transition: Option<TrackTransition>,
}

fn mode_from(mode: &str) -> Result<AnalysisMode, ErrorResponse> {
    match mode {
        "full" => Ok(AnalysisMode::FullTrack),
        "stream" => Ok(AnalysisMode::Streaming),
        _ => Err(AppError::Internal(format!("unknown track analysis mode: {mode}")).into()),
    }
}

/// The cached transition for `track_id`, when it was already analyzed.
#[tauri::command]
pub fn track_analysis_cached(
    state: State<'_, TrackAnalysisState>,
    track_id: String,
) -> TrackAnalysisCached {
    match state.cached(&track_id) {
        Some(transition) => TrackAnalysisCached {
            analyzed: true,
            transition,
        },
        None => TrackAnalysisCached {
            analyzed: false,
            transition: None,
        },
    }
}

/// Begin an analysis session: `mode` is `"full"` (downloads / local
/// media, whole-track decision) or `"stream"` (tap-fed while playing).
#[tauri::command]
pub fn track_analysis_begin(
    state: State<'_, TrackAnalysisState>,
    track_id: String,
    mode: String,
) -> Result<(), ErrorResponse> {
    state
        .begin(&track_id, mode_from(&mode)?)
        .map_err(|error| AppError::Internal(format!("Track analysis begin failed: {error}")).into())
}

/// Feed one chunk of interleaved f32 PCM (little-endian bytes) into the
/// session for `track_id`.
#[tauri::command]
pub fn track_analysis_feed(
    state: State<'_, TrackAnalysisState>,
    track_id: String,
    pcm: Vec<u8>,
    sample_rate: u32,
    channels: u16,
) -> Result<(), ErrorResponse> {
    state
        .feed(&track_id, &pcm, sample_rate, channels)
        .map_err(|error| AppError::Internal(format!("Track analysis feed failed: {error}")).into())
}

/// Finish the session and return the measured transition (cached under
/// the track id, abstentions included).
#[tauri::command]
pub fn track_analysis_finish(
    state: State<'_, TrackAnalysisState>,
    track_id: String,
) -> Result<TrackAnalysisResult, ErrorResponse> {
    state
        .finish(&track_id)
        .map(|transition| TrackAnalysisResult { transition })
        .map_err(|error| {
            AppError::Internal(format!("Track analysis finish failed: {error}")).into()
        })
}

/// Drop a session without an answer.
#[tauri::command]
pub fn track_analysis_cancel(state: State<'_, TrackAnalysisState>, track_id: String) {
    state.cancel(&track_id);
}
