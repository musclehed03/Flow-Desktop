//! Designer Core-Engine™ — brain-fed track transitions (Deviant NomosLock™).
//!
//! Step D of the Designer bolt-on: the producer that finally populates
//! `SongItem.transition`, so the beat/key-aware plans in
//! `planCrossfade` — phrase-aligned fades, tempo-mismatch tails, Camelot
//! clash fades — engage on real tracks instead of never. The consumer is
//! untouched; this service only writes the metadata it reads.
//!
//! Two feed routes, smallest first:
//! 1. **Downloads / local media (`FullTrack`):** the frontend decodes the
//!    on-disk copy it already plays (WebAudio decode of the offline/local
//!    loopback URL) and feeds the PCM here in blocks. The brain's offline
//!    full-track decision (`TempoDecision::analyze_track`) cross-examines
//!    the whole track before answering.
//! 2. **Streams (`Streaming`):** a copy of the same tap chunks that already
//!    cross into `native_audio_feed` is fed here while the track plays.
//!    The causal tracker answers from what has actually been heard.
//!
//! Honesty rules, inherited from the brain's own types and never weakened:
//! - A tempo becomes a number **only on a strict lock**. The full-track
//!   path additionally requires the estimate's confidence to meet the
//!   brain's `MIN_CONFIDENCE`; the streaming path takes
//!   `TempoReadout::locked()`, so a `BestEffort` readout maps to
//!   `bpm: None` by construction — never a number.
//! - The key is reported only when the track-level `KeyDecision` has
//!   locked (`current()`), formatted with the brain's own Camelot mapping.
//! - `downbeat_seconds` and `beats_per_phrase` stay unset: brain v1.0.0
//!   exposes no downbeat time or phrase length, and inventing either
//!   would be fabrication. `planCrossfade`'s documented defaults
//!   (offset 0, 16-beat phrase) apply instead.
//! - A track the brain abstains on caches that abstention: its transition
//!   stays unset and it gets the plain timed fade, exactly as before
//!   Step D. Analysis results (including abstentions) are cached per
//!   track id, so a track is never re-analyzed per play.
//!
//! Analysis runs in feed-sized pieces on the caller's thread and never
//! touches the playback path: the frontend feeds asynchronously and a
//! slow or failed analysis simply leaves the transition unset.

use std::collections::{HashMap, VecDeque};
use std::sync::Mutex;

use designer_core_engine::brain::analyzer::{AnalysisFrame, Analyzer};
use designer_core_engine::brain::input::PcmBlock;
use designer_core_engine::brain::key::MusicalKey;
use designer_core_engine::brain::onset_tempo::TempoDecision;
use designer_core_engine::brain::tempo::{TempoEstimate, MIN_CONFIDENCE};
use designer_core_engine::brain::{BandAnalyzer, KeyDecision, TempoReadout};
use serde::Serialize;

/// Which brain route a session runs. Chosen when the session begins.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum AnalysisMode {
    /// Offline full-track decision over every frame fed.
    FullTrack,
    /// Causal streaming decision over the frames heard so far.
    Streaming,
}

/// The transition metadata the brain measured for one track — the Rust
/// mirror of the frontend's `TempoMetadata` (`src/lib/audio/crossfade.ts`).
/// Every field is optional and serialized only when the brain actually
/// measured it; an all-empty measurement is reported as no transition
/// at all (see [`TrackAnalysisState::finish`]).
#[derive(Clone, Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrackTransition {
    /// Beats per minute, only from a strict tempo lock.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bpm: Option<f64>,
    /// Camelot key (`1A`–`12B`), only from a locked key decision.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub musical_key: Option<String>,
}

/// Map a streaming readout to a transition. This is the one place the
/// brain's type-level honesty rule becomes Flow's: `TempoReadout`'s
/// `locked()` yields an estimate only for `Locked`, so a `BestEffort`
/// readout contributes no BPM — by construction, not by a check a
/// future edit could drop.
pub fn transition_from_readout(
    readout: Option<TempoReadout>,
    key: Option<MusicalKey>,
) -> Option<TrackTransition> {
    let bpm = readout
        .and_then(|readout| readout.locked())
        .map(|est| est.bpm);
    finish_transition(bpm, key)
}

/// Map a full-track estimate to a transition. `analyze_track` abstains
/// with `None`; when it does answer, the estimate still has to meet the
/// brain's own confidence threshold before its BPM becomes a number.
pub fn transition_from_full_track(
    estimate: Option<TempoEstimate>,
    key: Option<MusicalKey>,
) -> Option<TrackTransition> {
    let bpm = estimate
        .filter(|est| est.confidence.meets(MIN_CONFIDENCE))
        .map(|est| est.bpm);
    finish_transition(bpm, key)
}

fn finish_transition(bpm: Option<f64>, key: Option<MusicalKey>) -> Option<TrackTransition> {
    let transition = TrackTransition {
        bpm: bpm.filter(|bpm| bpm.is_finite() && *bpm > 0.0),
        musical_key: key.map(|key| key.camelot()),
    };
    if transition.bpm.is_none() && transition.musical_key.is_none() {
        None
    } else {
        Some(transition)
    }
}

/// PCM frames per analysis block. The brain's own adapters feed
/// 1024-frame blocks; the session re-blocks whatever chunk sizes the
/// frontend sends so analyzer state sees a steady cadence.
const BLOCK_FRAMES: usize = 1024;

/// Stored frames are capped so a very long track cannot grow the session
/// without bound (≈ 39 minutes at 44.1 kHz in 1024-frame blocks). Past
/// the cap the streaming trackers keep learning; only the full-track
/// frame record stops growing.
const MAX_STORED_FRAMES: usize = 100_000;

/// Concurrent sessions are few by construction (the playing track, the
/// next one, a download being scanned). The cap keeps a runaway caller
/// from accumulating analyzer state.
const MAX_SESSIONS: usize = 8;

/// Cached results kept per process. A cache entry is the finished
/// answer for a track id — including `None`, the brain's abstention —
/// so a track is analyzed at most once per process (the frontend adds
/// its own persisted cache for downloads across restarts).
const CACHE_CAPACITY: usize = 256;

struct Session {
    mode: AnalysisMode,
    analyzer: BandAnalyzer,
    tempo: TempoDecision,
    key: KeyDecision,
    frames: Vec<AnalysisFrame>,
    /// Leftover interleaved samples not yet filling a whole block.
    pending: Vec<f32>,
    /// Media time of the next block's first frame.
    cursor: f64,
    sample_rate: u32,
    channels: u16,
}

impl Session {
    fn new(mode: AnalysisMode) -> Self {
        Self {
            mode,
            analyzer: BandAnalyzer::new(),
            tempo: TempoDecision::new(),
            key: KeyDecision::new(),
            frames: Vec::new(),
            pending: Vec::new(),
            cursor: 0.0,
            sample_rate: 0,
            channels: 0,
        }
    }

    fn feed(&mut self, samples: &[f32], sample_rate: u32, channels: u16) -> Result<(), String> {
        if sample_rate == 0 || channels == 0 {
            return Err("analysis feed needs a sample rate and channel count".into());
        }
        if self.sample_rate != 0 && (self.sample_rate != sample_rate || self.channels != channels) {
            return Err("analysis feed format changed mid-session".into());
        }
        self.sample_rate = sample_rate;
        self.channels = channels;
        self.pending.extend_from_slice(samples);
        let channel_count = usize::from(channels);
        while self.pending.len() >= BLOCK_FRAMES * channel_count {
            let block_samples: Vec<f32> =
                self.pending.drain(..BLOCK_FRAMES * channel_count).collect();
            let block = PcmBlock {
                start: self.cursor,
                sample_rate,
                channels,
                samples: block_samples,
            };
            self.cursor += block.duration();
            let frame = self.analyzer.analyze(&block);
            self.tempo.push(&frame);
            self.key.push_pcm(&block);
            if self.frames.len() < MAX_STORED_FRAMES {
                self.frames.push(frame);
            }
        }
        Ok(())
    }

    fn finish(&self) -> Option<TrackTransition> {
        let key = self.key.current();
        match self.mode {
            AnalysisMode::FullTrack => {
                transition_from_full_track(TempoDecision::analyze_track(&self.frames), key)
            }
            AnalysisMode::Streaming => transition_from_readout(self.tempo.best_effort(), key),
        }
    }
}

#[derive(Default)]
struct Inner {
    sessions: HashMap<String, Session>,
    cache: VecDeque<(String, Option<TrackTransition>)>,
}

/// Tauri managed state for brain track analysis: live sessions plus the
/// per-track result cache.
#[derive(Default)]
pub struct TrackAnalysisState {
    inner: Mutex<Inner>,
}

impl TrackAnalysisState {
    /// The cached answer for `track_id`: `Some(result)` when the track
    /// has been analyzed this process (the result itself is `None` when
    /// the brain abstained), `None` when it has not been analyzed.
    pub fn cached(&self, track_id: &str) -> Option<Option<TrackTransition>> {
        let mut inner = self.inner.lock().ok()?;
        let position = inner.cache.iter().position(|(id, _)| id == track_id)?;
        let (_, result) = inner.cache.remove(position)?;
        let result = result.clone();
        inner
            .cache
            .push_back((track_id.to_string(), result.clone()));
        Some(result)
    }

    /// Start (or restart) an analysis session for `track_id`.
    pub fn begin(&self, track_id: &str, mode: AnalysisMode) -> Result<(), String> {
        let mut inner = self.locked()?;
        if !inner.sessions.contains_key(track_id) && inner.sessions.len() >= MAX_SESSIONS {
            return Err("too many concurrent track analyses".into());
        }
        inner
            .sessions
            .insert(track_id.to_string(), Session::new(mode));
        Ok(())
    }

    /// Feed one chunk of interleaved f32 PCM (little-endian bytes, the
    /// same wire shape as `native_audio_feed`) into the session.
    pub fn feed(
        &self,
        track_id: &str,
        pcm_bytes: &[u8],
        sample_rate: u32,
        channels: u16,
    ) -> Result<(), String> {
        if pcm_bytes.is_empty() || !pcm_bytes.len().is_multiple_of(4) {
            return Err("analysis PCM feed must be whole f32 samples".into());
        }
        let (chunks, _remainder) = pcm_bytes.as_chunks::<4>();
        let samples: Vec<f32> = chunks
            .iter()
            .map(|chunk| f32::from_le_bytes(*chunk))
            .collect();
        let mut inner = self.locked()?;
        let session = inner
            .sessions
            .get_mut(track_id)
            .ok_or_else(|| "no analysis session for this track".to_string())?;
        session.feed(&samples, sample_rate, channels)
    }

    /// Finish the session: run the session's brain route, cache the
    /// answer (abstentions included) under the track id, and return it.
    /// `None` means the brain abstained — the track keeps today's plain
    /// timed fade.
    pub fn finish(&self, track_id: &str) -> Result<Option<TrackTransition>, String> {
        let mut inner = self.locked()?;
        let session = inner
            .sessions
            .remove(track_id)
            .ok_or_else(|| "no analysis session for this track".to_string())?;
        let result = session.finish();
        inner.cache.retain(|(id, _)| id != track_id);
        inner
            .cache
            .push_back((track_id.to_string(), result.clone()));
        while inner.cache.len() > CACHE_CAPACITY {
            inner.cache.pop_front();
        }
        Ok(result)
    }

    /// Drop a session without an answer (the track went away mid-feed).
    pub fn cancel(&self, track_id: &str) {
        if let Ok(mut inner) = self.inner.lock() {
            inner.sessions.remove(track_id);
        }
    }

    fn locked(&self) -> Result<std::sync::MutexGuard<'_, Inner>, String> {
        self.inner
            .lock()
            .map_err(|_| "track analysis state poisoned".to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use designer_core_engine::brain::onset_tempo::BestEffortEstimate;
    use designer_core_engine::brain::types::Confidence;
    use designer_core_engine::brain::{Mode, PitchClass};

    fn best_effort_readout() -> TempoReadout {
        TempoReadout::BestEffort(BestEffortEstimate {
            bpm: 128.0,
            confidence: Confidence::new(0.4),
            octave_corrected: false,
            recurring_windows: 3,
            agreement_span_s: 12.0,
        })
    }

    fn key(tonic: PitchClass, mode: Mode) -> MusicalKey {
        MusicalKey {
            tonic,
            mode,
            confidence: Confidence::new(0.9),
        }
    }

    #[test]
    fn best_effort_readout_never_becomes_a_number() {
        // The brain's honesty rule, enforced at Flow's boundary: a
        // best-effort tempo with no key lock is no transition at all.
        assert_eq!(
            transition_from_readout(Some(best_effort_readout()), None),
            None
        );
        // With a locked key, the key survives — the BPM still does not.
        let key = key(PitchClass::A, Mode::Minor);
        let transition = transition_from_readout(Some(best_effort_readout()), Some(key))
            .expect("locked key is a real measurement");
        assert_eq!(transition.bpm, None);
        assert_eq!(transition.musical_key.as_deref(), Some("8A"));
    }

    #[test]
    fn locked_readout_maps_bpm_and_camelot_key() {
        let estimate = TempoEstimate {
            bpm: 122.5,
            confidence: Confidence::new(0.9),
            octave_corrected: false,
        };
        let key = key(PitchClass::C, Mode::Major);
        let transition = transition_from_readout(Some(TempoReadout::Locked(estimate)), Some(key))
            .expect("locked readout is a transition");
        assert_eq!(transition.bpm, Some(122.5));
        assert_eq!(transition.musical_key.as_deref(), Some("8B"));
    }

    #[test]
    fn full_track_estimate_below_confidence_threshold_abstains() {
        let weak = TempoEstimate {
            bpm: 97.0,
            confidence: Confidence::new(0.3),
            octave_corrected: false,
        };
        assert_eq!(transition_from_full_track(Some(weak), None), None);
        let strong = TempoEstimate {
            bpm: 97.0,
            confidence: Confidence::new(0.9),
            octave_corrected: false,
        };
        assert_eq!(
            transition_from_full_track(Some(strong), None).and_then(|t| t.bpm),
            Some(97.0)
        );
        assert_eq!(transition_from_full_track(None, None), None);
    }

    #[test]
    fn silence_abstains_in_both_modes() {
        for mode in [AnalysisMode::FullTrack, AnalysisMode::Streaming] {
            let state = TrackAnalysisState::default();
            state.begin("silent-track", mode).unwrap();
            let silence = vec![0u8; BLOCK_FRAMES * 2 * 4 * 30];
            state.feed("silent-track", &silence, 44_100, 2).unwrap();
            assert_eq!(state.finish("silent-track").unwrap(), None);
            // The abstention is cached: no re-analysis per play.
            assert_eq!(state.cached("silent-track"), Some(None));
        }
    }

    #[test]
    fn feed_rejects_unaligned_bytes_and_unknown_sessions() {
        let state = TrackAnalysisState::default();
        assert!(state.feed("nope", &[0u8; 4], 44_100, 2).is_err());
        state.begin("t", AnalysisMode::Streaming).unwrap();
        assert!(state.feed("t", &[0u8; 3], 44_100, 2).is_err());
        assert!(state.feed("t", &[], 44_100, 2).is_err());
    }

    #[test]
    fn cache_evicts_oldest_beyond_capacity() {
        let state = TrackAnalysisState::default();
        for index in 0..=CACHE_CAPACITY {
            let id = format!("track-{index}");
            state.begin(&id, AnalysisMode::Streaming).unwrap();
            state.finish(&id).unwrap();
        }
        assert_eq!(state.cached("track-0"), None);
        assert_eq!(state.cached(&format!("track-{CACHE_CAPACITY}")), Some(None));
    }
}
