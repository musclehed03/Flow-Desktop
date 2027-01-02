//! Voice dictation: ears for Flow, on-device only.
//!
//! Push-to-talk capture (cpal) → 16 kHz resample (rubato) → whisper.cpp
//! transcription in-process (whisper-rs), with the model context kept warm
//! between presses. Nothing leaves the machine: capture is native (WebKitGTK
//! has no speech backend, and the web Speech API is a cloud service where it
//! exists at all). The engine is Linux-only in v1 — the `voice` cargo feature
//! pulls whisper-rs/cpal/rubato in only on Linux (see Cargo.toml), and other
//! builds get [`engine::UnavailableEngine`], so the frontend hides the button
//! instead of showing a dead one.
//!
//! This module is the tauri-free core: the Tauri commands in
//! `commands::voice` adapt it (shared HTTP client, app events, managed state).

pub mod capture;
pub mod engine;
pub mod model;
pub mod resample;

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::Serialize;

use capture::CaptureSession;
use engine::Transcriber;
use model::VoiceModel;

/// How long a warm whisper context may sit unused before it is dropped, so a
/// user who never talks to the app never pays its RAM for long.
pub const ENGINE_IDLE_UNLOAD: Duration = Duration::from_secs(5 * 60);

/// Download progress, mirrored to the frontend as a `voice://model-progress`
/// event and readable through [`VoiceService::model_status`].
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelProgress {
    pub model: String,
    /// "downloading" | "verifying" | "ready" | "failed" | "canceled"
    pub state: String,
    pub received: u64,
    pub total: u64,
    pub error: Option<String>,
}

/// Where a model stands, as the settings row and the mic button read it.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelStatus {
    /// "absent" | "downloading" | "ready"
    pub state: String,
    pub received: u64,
    pub total: u64,
}

/// The outcome of one finished listen: what the recognizer heard, verbatim.
/// An empty transcript means nothing intelligible was heard — the frontend
/// says so in a toast rather than acting on a guess.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VoiceTranscript {
    pub text: String,
}

struct DownloadHandle {
    model: VoiceModel,
    cancel: Arc<AtomicBool>,
    progress: Arc<Mutex<ModelProgress>>,
}

/// The voice feature's shared state: one capture session, one model download,
/// one warm engine. Managed by Tauri as `Arc<VoiceService>`.
pub struct VoiceService {
    models_dir: PathBuf,
    engine: Arc<dyn Transcriber>,
    session: Mutex<Option<CaptureSession>>,
    download: Mutex<Option<DownloadHandle>>,
    on_level: Arc<dyn Fn(f32) + Send + Sync>,
    on_progress: Arc<dyn Fn(ModelProgress) + Send + Sync>,
}

impl VoiceService {
    pub fn new(
        models_dir: PathBuf,
        on_level: Arc<dyn Fn(f32) + Send + Sync>,
        on_progress: Arc<dyn Fn(ModelProgress) + Send + Sync>,
    ) -> Self {
        Self {
            models_dir,
            engine: engine::build_engine(),
            session: Mutex::new(None),
            download: Mutex::new(None),
            on_level,
            on_progress,
        }
    }

    /// Whether this build can listen at all (Linux + the `voice` feature).
    pub fn available(&self) -> bool {
        self.engine.available()
    }

    pub fn models_dir(&self) -> &PathBuf {
        &self.models_dir
    }

    // -- Model manager ------------------------------------------------------

    pub fn model_status(&self, model_id: &str) -> Result<ModelStatus, String> {
        let model = model::model_by_id(model_id)
            .ok_or_else(|| format!("Unknown voice model: {model_id}"))?;
        if let Some(handle) = self.download.lock().unwrap().as_ref() {
            if handle.model.id == model.id {
                let progress = handle.progress.lock().unwrap();
                if progress.state == "downloading" || progress.state == "verifying" {
                    return Ok(ModelStatus {
                        state: "downloading".into(),
                        received: progress.received,
                        total: progress.total,
                    });
                }
            }
        }
        let ready = model::model_file_ready(&self.models_dir, &model);
        Ok(ModelStatus {
            state: if ready { "ready" } else { "absent" }.into(),
            received: 0,
            total: model.size_bytes,
        })
    }

    /// Registers a download and hands back its id; the caller runs
    /// [`VoiceService::run_download`] on an async runtime. Errors when the
    /// model is unknown, already downloaded, or another download is running.
    pub fn begin_download(&self, model_id: &str) -> Result<String, String> {
        let model = model::model_by_id(model_id)
            .ok_or_else(|| format!("Unknown voice model: {model_id}"))?;
        let mut slot = self.download.lock().unwrap();
        if let Some(handle) = slot.as_ref() {
            let state = handle.progress.lock().unwrap().state.clone();
            if state == "downloading" || state == "verifying" {
                return Err("A voice model download is already running".into());
            }
        }
        if model::model_file_ready(&self.models_dir, &model) {
            return Err("That voice model is already downloaded".into());
        }
        let progress = ModelProgress {
            model: model.id.into(),
            state: "downloading".into(),
            received: 0,
            total: model.size_bytes,
            error: None,
        };
        (self.on_progress)(progress.clone());
        *slot = Some(DownloadHandle {
            model,
            cancel: Arc::new(AtomicBool::new(false)),
            progress: Arc::new(Mutex::new(progress)),
        });
        Ok(model.id.into())
    }

    /// Runs the registered download to completion (or failure/cancel),
    /// emitting progress events as it goes. No-op if none is registered.
    pub async fn run_download(&self, client: &reqwest::Client) {
        let (model, cancel, progress) = {
            let slot = self.download.lock().unwrap();
            match slot.as_ref() {
                Some(handle) => (
                    handle.model,
                    handle.cancel.clone(),
                    handle.progress.clone(),
                ),
                None => return,
            }
        };
        let emit = self.on_progress.clone();
        let result = model::download_model(
            client,
            &self.models_dir,
            &model,
            &cancel,
            |received, total| {
                let snapshot = {
                    let mut current = progress.lock().unwrap();
                    current.received = received;
                    current.total = total;
                    current.clone()
                };
                emit(snapshot);
            },
        )
        .await;
        let snapshot = {
            let mut current = progress.lock().unwrap();
            match &result {
                Ok(_) => {
                    current.state = "ready".into();
                    current.received = current.total;
                }
                Err(error) if error == model::DOWNLOAD_CANCELED => {
                    current.state = "canceled".into();
                }
                Err(error) => {
                    current.state = "failed".into();
                    current.error = Some(error.clone());
                }
            }
            current.clone()
        };
        (self.on_progress)(snapshot);
    }

    pub fn cancel_download(&self) {
        if let Some(handle) = self.download.lock().unwrap().as_ref() {
            handle.cancel.store(true, Ordering::Relaxed);
        }
    }

    // -- Capture + transcription ---------------------------------------------

    /// Starts listening for `model_id`. The model must already be downloaded;
    /// the button checks first and offers the download instead of calling this.
    pub fn begin_listening(&self, model_id: &str) -> Result<(), String> {
        if !self.available() {
            return Err(engine::UNAVAILABLE_MESSAGE.into());
        }
        let model = model::model_by_id(model_id)
            .ok_or_else(|| format!("Unknown voice model: {model_id}"))?;
        if !model::model_file_ready(&self.models_dir, &model) {
            return Err("The voice model has not been downloaded yet".into());
        }
        let mut session = self.session.lock().unwrap();
        if session.is_some() {
            return Err("Already listening".into());
        }
        *session = Some(CaptureSession::start(self.on_level.clone())?);
        Ok(())
    }

    /// Stops listening and transcribes what was heard. Blocking (the decode
    /// takes seconds on modest hardware) — async callers should run it on a
    /// blocking thread.
    pub fn finish_listening(&self, model_id: &str) -> Result<VoiceTranscript, String> {
        let session = self
            .session
            .lock()
            .unwrap()
            .take()
            .ok_or("Not listening")?;
        let audio = session.stop();
        self.transcribe_samples(model_id, &audio.samples, audio.sample_rate)
    }

    /// Stops listening and throws the audio away.
    pub fn cancel_listening(&self) {
        if let Some(session) = self.session.lock().unwrap().take() {
            session.cancel();
        }
    }

    pub fn is_listening(&self) -> bool {
        self.session.lock().unwrap().is_some()
    }

    /// The finish pipeline below capture: resample to 16 kHz and transcribe.
    /// Kept separate from the session handling so it is testable without a mic.
    pub fn transcribe_samples(
        &self,
        model_id: &str,
        samples: &[f32],
        sample_rate: u32,
    ) -> Result<VoiceTranscript, String> {
        if !self.available() {
            return Err(engine::UNAVAILABLE_MESSAGE.into());
        }
        let model = model::model_by_id(model_id)
            .ok_or_else(|| format!("Unknown voice model: {model_id}"))?;
        if samples.is_empty() {
            return Ok(VoiceTranscript { text: String::new() });
        }
        let samples_16k = resample::to_16k_mono(samples, sample_rate)?;
        let path = model::model_path(&self.models_dir, &model);
        let text = self.engine.transcribe(&path, &samples_16k)?;
        Ok(VoiceTranscript { text })
    }

    /// Drops the warm whisper context if it has sat idle past the timeout.
    /// Called by a slow reaper in the app and on every command, so an idle
    /// app gives the RAM back even if the reaper is starved.
    pub fn unload_idle_engine(&self) {
        self.engine.unload_if_idle(ENGINE_IDLE_UNLOAD);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::Path;

    struct FakeEngine;
    impl Transcriber for FakeEngine {
        fn available(&self) -> bool {
            true
        }
        fn transcribe(&self, _path: &Path, samples: &[f32]) -> Result<String, String> {
            Ok(format!("heard {} samples", samples.len()))
        }
        fn unload_if_idle(&self, _max_idle: Duration) {}
    }

    fn service_with_fake_engine(dir: PathBuf) -> VoiceService {
        VoiceService {
            models_dir: dir,
            engine: Arc::new(FakeEngine),
            session: Mutex::new(None),
            download: Mutex::new(None),
            on_level: Arc::new(|_| {}),
            on_progress: Arc::new(|_| {}),
        }
    }

    #[test]
    fn empty_recording_transcribes_to_nothing_heard() {
        let service = service_with_fake_engine(PathBuf::from("/tmp/flow-voice-test"));
        let out = service
            .transcribe_samples(model::MODEL_TINY_ID, &[], 48_000)
            .unwrap();
        assert_eq!(out.text, "");
    }

    #[test]
    fn unknown_model_is_an_error_not_a_guess() {
        let service = service_with_fake_engine(PathBuf::from("/tmp/flow-voice-test"));
        assert!(service.model_status("no-such-model").is_err());
        assert!(service
            .transcribe_samples("no-such-model", &[0.0; 100], 16_000)
            .is_err());
    }

    #[test]
    fn finish_without_listening_is_an_error() {
        let service = service_with_fake_engine(PathBuf::from("/tmp/flow-voice-test"));
        assert!(service.finish_listening(model::MODEL_TINY_ID).is_err());
    }
}
