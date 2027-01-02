//! The transcription engine: a trait so everything above it (service,
//! commands, frontend states) is testable against a stub, and exactly one
//! real implementation for v1 — whisper.cpp in-process via whisper-rs, its
//! context loaded lazily at first use and kept warm between presses (a
//! per-press reload would cost seconds on modest hardware before a single
//! word is decoded; the decode itself is the wait, and the benchmark's
//! numbers are in the feasibility report's Addendum A).

use std::path::Path;
use std::time::Duration;

/// What the app says when a build without the engine is asked to listen.
/// The frontend hides the button in that case, so this is a backstop, not
/// a user-facing path.
pub const UNAVAILABLE_MESSAGE: &str = "Voice recognition is not available in this build of Flow";

pub trait Transcriber: Send + Sync {
    /// Whether this build can transcribe at all.
    fn available(&self) -> bool;
    /// Transcribes 16 kHz mono samples with the model at `model_path`.
    fn transcribe(&self, model_path: &Path, samples_16k: &[f32]) -> Result<String, String>;
    /// Drops any warm state if it has been unused for `max_idle`.
    fn unload_if_idle(&self, max_idle: Duration);
}

/// The engine for builds without whisper (non-Linux, or the `voice`
/// feature off): honest about its absence, never a silent no-op.
pub struct UnavailableEngine;

impl Transcriber for UnavailableEngine {
    fn available(&self) -> bool {
        false
    }

    fn transcribe(&self, _model_path: &Path, _samples_16k: &[f32]) -> Result<String, String> {
        Err(UNAVAILABLE_MESSAGE.into())
    }

    fn unload_if_idle(&self, _max_idle: Duration) {}
}

#[cfg(all(feature = "voice", target_os = "linux"))]
pub fn build_engine() -> std::sync::Arc<dyn Transcriber> {
    std::sync::Arc::new(whisper::WhisperEngine::default())
}

#[cfg(not(all(feature = "voice", target_os = "linux")))]
pub fn build_engine() -> std::sync::Arc<dyn Transcriber> {
    std::sync::Arc::new(UnavailableEngine)
}

#[cfg(all(feature = "voice", target_os = "linux"))]
mod whisper {
    use super::*;
    use std::path::PathBuf;
    use std::sync::Mutex;
    use std::time::Instant;
    use whisper_rs::{FullParams, SamplingStrategy, WhisperContext, WhisperContextParameters};

    struct Loaded {
        model_path: PathBuf,
        context: WhisperContext,
    }

    /// whisper.cpp in-process, one warm context. Loads on first use, reloads
    /// when the picked model changes, unloads after the idle timeout.
    #[derive(Default)]
    pub struct WhisperEngine {
        loaded: Mutex<Option<Loaded>>,
        last_used: Mutex<Option<Instant>>,
    }

    impl WhisperEngine {
        fn context_for(&self, model_path: &Path) -> Result<(), String> {
            let mut loaded = self.loaded.lock().unwrap();
            if let Some(current) = loaded.as_ref() {
                if current.model_path == model_path {
                    return Ok(());
                }
            }
            let context =
                WhisperContext::new_with_params(model_path, WhisperContextParameters::default())
                    .map_err(|error| {
                        format!(
                            "The voice model at {} could not be loaded: {error}",
                            model_path.display()
                        )
                    })?;
            *loaded = Some(Loaded {
                model_path: model_path.to_path_buf(),
                context,
            });
            Ok(())
        }
    }

    impl Transcriber for WhisperEngine {
        fn available(&self) -> bool {
            true
        }

        fn transcribe(&self, model_path: &Path, samples_16k: &[f32]) -> Result<String, String> {
            if samples_16k.is_empty() {
                return Ok(String::new());
            }
            self.context_for(model_path)?;
            *self.last_used.lock().unwrap() = Some(Instant::now());
            let loaded = self.loaded.lock().unwrap();
            let loaded = loaded
                .as_ref()
                .ok_or("The voice model is not loaded".to_string())?;
            let mut state = loaded
                .context
                .create_state()
                .map_err(|error| format!("The voice recognizer could not start: {error}"))?;
            let mut params = FullParams::new(SamplingStrategy::Greedy { best_of: 1 });
            let threads = std::thread::available_parallelism()
                .map(|count| count.get().min(4) as i32)
                .unwrap_or(1);
            params.set_n_threads(threads);
            params.set_language(Some("en"));
            params.set_translate(false);
            params.set_no_context(true);
            params.set_suppress_blank(true);
            params.set_print_special(false);
            params.set_print_progress(false);
            params.set_print_realtime(false);
            params.set_print_timestamps(false);
            state
                .full(params, samples_16k)
                .map_err(|error| format!("The recording could not be recognized: {error}"))?;
            let mut text = String::new();
            for segment in 0..state.full_n_segments() {
                if let Some(segment) = state.get_segment(segment) {
                    text.push_str(&segment.to_str_lossy().map_err(|error| {
                        format!("The recognized text could not be read: {error}")
                    })?);
                }
            }
            *self.last_used.lock().unwrap() = Some(Instant::now());
            Ok(text.trim().to_string())
        }

        fn unload_if_idle(&self, max_idle: Duration) {
            let idle = self
                .last_used
                .lock()
                .unwrap()
                .map(|used| used.elapsed() >= max_idle)
                .unwrap_or(false);
            if idle {
                *self.loaded.lock().unwrap() = None;
                *self.last_used.lock().unwrap() = None;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unavailable_engine_says_so() {
        let engine = UnavailableEngine;
        assert!(!engine.available());
        assert_eq!(
            engine.transcribe(Path::new("/nope.bin"), &[0.0; 10]),
            Err(UNAVAILABLE_MESSAGE.to_string())
        );
    }
}
