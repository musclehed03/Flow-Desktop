//! Designer Core-Engine™ — verified native EQ + measured quality (Step E).
//!
//! Step E of the Designer bolt-on, in three halves that share one proof
//! loop (the assembly's `tests/proof_loop.rs`, running live):
//!
//! - **E1, EQ routing:** when the native path carries the audio, the
//!   user's EQ curve is applied by the Deviant Multimedia Engine™ hands
//!   — the engine's own DSP stage in its feed path, set through
//!   `dae_apply_eq_json` by `services::native_audio` — instead of the
//!   WebAudio `EqChain`. This module owns the curve's Rust shape, its
//!   mapping to both the engine's JSON document and the hands'
//!   `BandSpec`s, and its validation (the engine's own limits, checked
//!   here so a bad curve fails before it crosses). Shelf Q is honored
//!   exactly as stored: the hands design shelves with their real Q,
//!   where WebAudio forces 1/√2.
//! - **E2, verify:** around every curve change the service keeps brain
//!   `SpectrumAnalyzer` windows — the raw input ("before") and a
//!   mirror-`DspProcessor` copy of the same input ("after", the same
//!   deterministic DSP the engine runs) — and runs the brain's
//!   `verify_eq_upgrade` against the analytic claim derived from the
//!   designed biquad coefficients, never a hand-typed expectation. The
//!   verdict rides back to the frontend in the native state.
//! - **E3, measured seal:** a third analyzer window measures the raw
//!   playing track itself; its `QualityReport` (spectral ceiling,
//!   lossy-origin classification, content rate, confidence) is what the
//!   frontend's quality seal consumes, so a fake-lossless file is capped
//!   by measurement, not by its container's claims.
//!
//! Honesty rules, inherited from the brain and never weakened:
//! - The analyzer needs dense content to reach Lossless-grade
//!   confidence. When either window's confidence is below the brain's
//!   `MIN_QUALITY_CONFIDENCE`, verification **abstains**: the status is
//!   `not_measured`, never a failure and never a success. A flat curve
//!   has nothing to verify and also reports `not_measured`.
//! - A measured quality is reported with its confidence; the seal only
//!   lets it cap the tier at or above the same confidence threshold.
//!
//! The curve arrives through an [`EqCurveSource`]: today the only
//! source is the user's own curve ([`ManualCurveSource`]). A future
//! source (Step E-Auto's brain-generated corrective curve) feeds the
//! same apply + verify path through the same trait — there is no second
//! EQ path to build.

use std::sync::Mutex;

use designer_core_engine::brain::input::PcmBlock;
use designer_core_engine::brain::spectrum::{
    EqCurve, MIN_QUALITY_CONFIDENCE, OriginClass, QualityReport, SpectrumAnalyzer,
    band_definitions, verify_eq_upgrade,
};
use designer_core_engine::hands::dsp::{BandSpec, BandType, Coefs, DspProcessor, design};
use serde::{Deserialize, Serialize};

/// One EQ band, the Rust mirror of the frontend's `EqBand`
/// (`src/lib/audio/eq/models.ts`) and of the engine's EQ JSON document.
/// The band type's wire names are the engine's SCREAMING_SNAKE_CASE set.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum NativeEqBandType {
    Peak,
    LowShelf,
    HighShelf,
    LowPass,
    HighPass,
    Notch,
}

impl NativeEqBandType {
    fn dsp_type(self) -> BandType {
        match self {
            Self::Peak => BandType::Peak,
            Self::LowShelf => BandType::LowShelf,
            Self::HighShelf => BandType::HighShelf,
            Self::LowPass => BandType::LowPass,
            Self::HighPass => BandType::HighPass,
            Self::Notch => BandType::Notch,
        }
    }

    /// Whether the type carries a gain (Flow's `hasGain` rule).
    fn has_gain(self) -> bool {
        matches!(self, Self::Peak | Self::LowShelf | Self::HighShelf)
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct NativeEqBand {
    pub frequency: f64,
    pub gain: f64,
    pub q: f64,
    #[serde(rename = "type")]
    pub band_type: NativeEqBandType,
    pub enabled: bool,
}

impl NativeEqBand {
    /// Flow's `isBandActive` rule: gain types are active iff enabled and
    /// non-zero; pass/notch types are active iff enabled.
    fn is_active(&self) -> bool {
        self.enabled && (!self.band_type.has_gain() || self.gain != 0.0)
    }

    fn band_spec(&self) -> BandSpec {
        BandSpec {
            band_type: self.band_type.dsp_type(),
            frequency: self.frequency,
            gain_db: self.gain,
            q: self.q,
            enabled: self.enabled,
        }
    }
}

/// The user's EQ curve as the native path applies it: preamp plus bands,
/// the Rust mirror of the frontend's `EqGraphSpec` (with bass boost
/// already folded in as its 60 Hz low shelf, exactly as the WebAudio
/// chain runs it — see `src/lib/audio/nativeEq.ts`).
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeEqCurve {
    pub preamp_db: f64,
    #[serde(default)]
    pub bands: Vec<NativeEqBand>,
}

impl NativeEqCurve {
    pub fn flat() -> Self {
        Self::default()
    }

    /// Whether running this curve sounds identical to not running it.
    pub fn is_flat(&self) -> bool {
        self.preamp_db == 0.0 && !self.bands.iter().any(NativeEqBand::is_active)
    }

    /// The engine's own validation limits (its `parse_eq_curve`), checked
    /// here so an out-of-range curve fails with Flow's error before it
    /// crosses into the engine.
    pub fn validate(&self) -> Result<(), String> {
        if !self.preamp_db.is_finite() || !(-24.0..=24.0).contains(&self.preamp_db) {
            return Err("EQ preamp out of range -24..24".into());
        }
        if self.bands.len() > 31 {
            return Err("too many EQ bands: at most 31".into());
        }
        for (i, band) in self.bands.iter().enumerate() {
            if !band.frequency.is_finite() || !(20.0..=20_000.0).contains(&band.frequency) {
                return Err(format!("EQ band {i} frequency out of range 20..20000"));
            }
            if !band.gain.is_finite() || !(-24.0..=24.0).contains(&band.gain) {
                return Err(format!("EQ band {i} gain out of range -24..24"));
            }
            if !band.q.is_finite() || !(0.1..=20.0).contains(&band.q) {
                return Err(format!("EQ band {i} q out of range 0.1..20"));
            }
        }
        Ok(())
    }

    /// The hands' band specs, in stored order — the input both the
    /// engine's DSP stage and this service's mirror run.
    pub fn band_specs(&self) -> Vec<BandSpec> {
        self.bands.iter().map(NativeEqBand::band_spec).collect()
    }

    /// The `dae_apply_eq_json` document for this curve.
    pub fn engine_json(&self) -> String {
        #[derive(Serialize)]
        struct EngineCurve<'a> {
            preamp: f64,
            bands: &'a [NativeEqBand],
        }
        serde_json::to_string(&EngineCurve {
            preamp: self.preamp_db,
            bands: &self.bands,
        })
        .expect("an EQ curve always serializes")
    }

    /// The analytic claim for the brain's verifier: this curve's total
    /// magnitude response at each of the brain's 31 band centers —
    /// preamp included, because the verifier compares raw per-band
    /// deltas and the preamp really is applied to every band — derived
    /// from the designed biquad coefficients (the Designer proof
    /// loop's method), never hand-typed, so the claim is exactly what
    /// the hands were told to do.
    pub fn analytic_claim(&self, sample_rate: u32) -> EqCurve {
        let defs = band_definitions();
        let mut gains_db = [0.0f32; 31];
        for (slot, def) in gains_db.iter_mut().zip(defs.iter()) {
            let mut total = self.preamp_db;
            for band in self.bands.iter().filter(|b| b.is_active()) {
                let spec = band.band_spec();
                if let Some(coefs) = design(
                    spec.band_type,
                    spec.frequency,
                    spec.gain_db,
                    spec.q,
                    sample_rate,
                ) {
                    total += biquad_mag_db(&coefs, f64::from(def.center_hz), sample_rate);
                }
            }
            *slot = total as f32;
        }
        EqCurve { gains_db }
    }
}

/// Magnitude response (dB) of one designed biquad at `freq_hz` — the
/// proof loop's formula, shared so Flow's claim and the assembly's
/// claim are computed the same way.
fn biquad_mag_db(c: &Coefs, freq_hz: f64, sample_rate: u32) -> f64 {
    let w = 2.0 * std::f64::consts::PI * freq_hz / f64::from(sample_rate);
    let (sw, cw) = w.sin_cos();
    let (s2w, c2w) = (2.0 * w).sin_cos();
    let num_re = c.b0 + c.b1 * cw + c.b2 * c2w;
    let num_im = -(c.b1 * sw + c.b2 * s2w);
    let den_re = 1.0 + c.a1 * cw + c.a2 * c2w;
    let den_im = -(c.a1 * sw + c.a2 * s2w);
    let num = num_re * num_re + num_im * num_im;
    let den = den_re * den_re + den_im * den_im;
    10.0 * (num / den).log10()
}

/// Where the applied curve comes from. Today: the user's own curve.
/// Step E-Auto's brain-generated source implements this same trait and
/// reuses the one apply + verify path below — no second EQ path.
pub trait EqCurveSource: Send {
    /// The curve to apply, or `None` for no curve (flat).
    fn current_curve(&self) -> Option<NativeEqCurve>;
}

/// The user's own EQ curve, set from the frontend's equalizer.
#[derive(Default)]
pub struct ManualCurveSource {
    curve: Mutex<Option<NativeEqCurve>>,
}

impl ManualCurveSource {
    pub fn set(&self, curve: Option<NativeEqCurve>) {
        if let Ok(mut slot) = self.curve.lock() {
            *slot = curve;
        }
    }
}

impl EqCurveSource for ManualCurveSource {
    fn current_curve(&self) -> Option<NativeEqCurve> {
        self.curve.lock().ok().and_then(|slot| slot.clone())
    }
}

/// The live verdict on the currently applied curve.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum EqVerificationStatus {
    /// The brain measured the applied curve and it matches the claim.
    Verified,
    /// The brain measured with confidence and the curve did not land.
    Rejected,
    /// Not measured: pending, flat, or the content abstained. Never a
    /// failure and never a success.
    NotMeasured,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EqVerification {
    pub status: EqVerificationStatus,
    /// True only for `Verified` — kept as its own field because that is
    /// the shape the plan and the frontend state agreed on.
    pub verified: bool,
    pub reasons: Vec<String>,
}

impl EqVerification {
    fn not_measured(reason: impl Into<String>) -> Self {
        Self {
            status: EqVerificationStatus::NotMeasured,
            verified: false,
            reasons: vec![reason.into()],
        }
    }
}

/// Post-change audio (seconds) before a verdict is attempted.
const VERIFY_MIN_SECONDS: f64 = 4.0;
/// Post-change audio after which a still-low-confidence measurement
/// resolves as an abstention instead of pending forever.
const VERIFY_GIVE_UP_SECONDS: f64 = 12.0;

/// Pushes interleaved samples into an analyzer as one block, tracking
/// the media-time cursor the brain's blocks carry.
fn push_block(
    analyzer: &mut SpectrumAnalyzer,
    samples: &[f32],
    rate: u32,
    channels: u16,
    cursor: &mut f64,
) {
    if samples.is_empty() || rate == 0 || channels == 0 {
        return;
    }
    let block = PcmBlock {
        start: *cursor,
        sample_rate: rate,
        channels,
        samples: samples.to_vec(),
    };
    *cursor += block.duration();
    analyzer.push_pcm(&block);
}

struct PendingVerify {
    curve: NativeEqCurve,
    /// The "before" report: `Some` is the frozen snapshot taken at a
    /// curve change; `None` means read the live before-window at
    /// resolve time (the track-reset case, where both windows
    /// accumulate over the same new track from its start).
    before: Option<QualityReport>,
    after: SpectrumAnalyzer,
    after_cursor: f64,
    after_seconds: f64,
    /// Built lazily on the first post-change feed, at that feed's rate.
    mirror: Option<DspProcessor>,
    claim: Option<EqCurve>,
}

/// The E2 verifier: before/after analyzer windows around a curve change.
struct EqVerifier {
    before: SpectrumAnalyzer,
    before_cursor: f64,
    pending: Option<PendingVerify>,
    last: EqVerification,
}

impl EqVerifier {
    fn new() -> Self {
        Self {
            before: SpectrumAnalyzer::new(),
            before_cursor: 0.0,
            pending: None,
            last: EqVerification::not_measured("no EQ change measured yet"),
        }
    }

    /// Start verifying `curve`: the accumulated before-window is
    /// snapshotted and reset, and the after-window starts empty.
    fn begin(&mut self, curve: &NativeEqCurve) {
        let before = self.before.quality_report();
        self.before = SpectrumAnalyzer::new();
        self.before_cursor = 0.0;
        if curve.is_flat() {
            self.pending = None;
            self.last = EqVerification::not_measured("EQ is flat — nothing to verify");
            return;
        }
        self.pending = Some(PendingVerify {
            curve: curve.clone(),
            before: Some(before),
            after: SpectrumAnalyzer::new(),
            after_cursor: 0.0,
            after_seconds: 0.0,
            mirror: None,
            claim: None,
        });
        self.last =
            EqVerification::not_measured("verification pending — measuring the applied curve");
    }

    /// Start verifying `curve` against a live before-window (track
    /// reset: the curve did not change, the content did — both windows
    /// accumulate over the new track from its start).
    fn begin_live(&mut self, curve: &NativeEqCurve) {
        if curve.is_flat() {
            self.pending = None;
            self.last = EqVerification::not_measured("EQ is flat — nothing to verify");
            return;
        }
        self.pending = Some(PendingVerify {
            curve: curve.clone(),
            before: None,
            after: SpectrumAnalyzer::new(),
            after_cursor: 0.0,
            after_seconds: 0.0,
            mirror: None,
            claim: None,
        });
        self.last =
            EqVerification::not_measured("verification pending — measuring the applied curve");
    }

    /// Raw input, always: it is the next change's "before" window and
    /// the current window's source signal.
    fn observe_before(&mut self, samples: &[f32], rate: u32, channels: u16) {
        push_block(
            &mut self.before,
            samples,
            rate,
            channels,
            &mut self.before_cursor,
        );
    }

    /// The same input run through the mirror DSP: the "after" window,
    /// fed only while a verification is pending.
    fn observe_after(&mut self, samples: &[f32], rate: u32, channels: u16) {
        // Phase 1: feed the mirror and, once the window is long enough,
        // snapshot what a verdict needs (the live before-window is read
        // in phase 2, after this borrow ends).
        let resolution = {
            let Some(pending) = &mut self.pending else {
                return;
            };
            if pending.mirror.is_none() {
                let mut mirror = DspProcessor::new();
                mirror.set_curve(
                    pending.curve.preamp_db,
                    &pending.curve.band_specs(),
                    None,
                    rate,
                    usize::from(channels),
                );
                pending.claim = Some(pending.curve.analytic_claim(rate));
                pending.mirror = Some(mirror);
            }
            let mirror = pending.mirror.as_mut().expect("mirror just built");
            let mut processed = samples.to_vec();
            mirror.process(&mut processed, rate, usize::from(channels));
            let frames = processed.len() / usize::from(channels.max(1));
            pending.after_seconds += frames as f64 / f64::from(rate.max(1));
            push_block(
                &mut pending.after,
                &processed,
                rate,
                channels,
                &mut pending.after_cursor,
            );
            if pending.after_seconds < VERIFY_MIN_SECONDS {
                return;
            }
            Some((
                pending.after.quality_report(),
                pending.before.clone(),
                pending.claim.clone(),
                pending.after_seconds,
            ))
        };
        let Some((after, frozen_before, claim, after_seconds)) = resolution else {
            return;
        };
        let before = frozen_before.unwrap_or_else(|| self.before.quality_report());
        let confident = before.confidence.meets(MIN_QUALITY_CONFIDENCE)
            && after.confidence.meets(MIN_QUALITY_CONFIDENCE);
        if !confident {
            if after_seconds >= VERIFY_GIVE_UP_SECONDS {
                self.last = EqVerification::not_measured(
                    "not measured — the content is too sparse for a confident reading",
                );
                self.pending = None;
            }
            return;
        }
        let claim = claim.expect("claim built with mirror");
        let verdict = verify_eq_upgrade(&before, &after, &claim);
        self.last = EqVerification {
            status: if verdict.upgrade_verified {
                EqVerificationStatus::Verified
            } else {
                EqVerificationStatus::Rejected
            },
            verified: verdict.upgrade_verified,
            reasons: verdict.reasons,
        };
        self.pending = None;
    }

    fn reset(&mut self) {
        self.before = SpectrumAnalyzer::new();
        self.before_cursor = 0.0;
        self.pending = None;
        self.last = EqVerification::not_measured("no EQ change measured yet");
    }
}

/// What the brain measured about the playing track's own audio (E3).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MeasuredQuality {
    /// Highest frequency with real content, Hz.
    pub spectral_ceiling_hz: u32,
    /// The content's true sample-rate class, Hz (never the container's
    /// inflated claim).
    pub content_sample_rate: u32,
    /// True only on corroborated lossy-origin evidence.
    pub lossy_origin: bool,
    /// Stable wire name for the brain's `OriginClass`.
    pub origin_class: String,
    /// The brain's confidence in this report (0..=1).
    pub confidence: f32,
}

impl MeasuredQuality {
    fn from_report(report: &QualityReport) -> Self {
        Self {
            spectral_ceiling_hz: report.spectral_ceiling_hz,
            content_sample_rate: report.content_rate,
            lossy_origin: report.lossy_origin,
            origin_class: match report.origin_class {
                OriginClass::Unknown => "unknown",
                OriginClass::BandLimited => "band_limited",
                OriginClass::Mp3128OrBelow => "mp3_128_or_below",
                OriginClass::Mp3192 => "mp3_192",
                OriginClass::Mp3320 => "mp3_320",
                OriginClass::Lossless => "lossless",
            }
            .to_string(),
            confidence: report.confidence.score(),
        }
    }
}

/// The E3 tracker: one analyzer window over the playing track's raw
/// input, reset per track.
struct QualityTracker {
    analyzer: SpectrumAnalyzer,
    cursor: f64,
    fed_seconds: f64,
}

impl QualityTracker {
    fn new() -> Self {
        Self {
            analyzer: SpectrumAnalyzer::new(),
            cursor: 0.0,
            fed_seconds: 0.0,
        }
    }

    fn observe(&mut self, samples: &[f32], rate: u32, channels: u16) {
        if rate == 0 || channels == 0 {
            return;
        }
        self.fed_seconds += (samples.len() / usize::from(channels)) as f64 / f64::from(rate);
        push_block(
            &mut self.analyzer,
            samples,
            rate,
            channels,
            &mut self.cursor,
        );
    }

    fn report(&self) -> Option<MeasuredQuality> {
        if self.fed_seconds <= 0.0 {
            return None;
        }
        Some(MeasuredQuality::from_report(
            &self.analyzer.quality_report(),
        ))
    }

    fn reset(&mut self) {
        *self = Self::new();
    }
}

/// The native-state snapshot Step E adds: the EQ verdict and the
/// measured quality of what's playing.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeEqStatus {
    pub eq_verification: EqVerification,
    pub measured_quality: Option<MeasuredQuality>,
}

/// The Step E service: curve source + verifier + quality tracker. The
/// engine apply itself is injected by `services::native_audio` (the FFI
/// lives there), which keeps this service free of engine handles and
/// harness-testable exactly like `services::track_analysis`.
pub struct NativeEqService {
    source: ManualCurveSource,
    verifier: EqVerifier,
    quality: QualityTracker,
}

impl Default for NativeEqService {
    fn default() -> Self {
        Self::new()
    }
}

impl NativeEqService {
    pub fn new() -> Self {
        Self {
            source: ManualCurveSource::default(),
            verifier: EqVerifier::new(),
            quality: QualityTracker::new(),
        }
    }

    /// The curve source the apply path reads (the E-Auto seam).
    pub fn curve_source(&self) -> &dyn EqCurveSource {
        &self.source
    }

    /// The curve currently set, if any.
    pub fn current_curve(&self) -> Option<NativeEqCurve> {
        self.source.current_curve()
    }

    /// Set a new curve from the manual source: validate it, hand its
    /// engine JSON to `apply` (the `dae_apply_eq_json` call), and start
    /// verifying it. `None` clears the curve (a flat document is applied
    /// so the engine's DSP goes identity). An engine rejection surfaces
    /// as an error and nothing is left pretending to be applied.
    pub fn set_curve(
        &mut self,
        curve: Option<NativeEqCurve>,
        apply: impl FnOnce(&str) -> Result<(), String>,
    ) -> Result<EqVerification, String> {
        let effective = curve.clone().unwrap_or_default();
        effective.validate()?;
        apply(&effective.engine_json())?;
        self.source.set(curve);
        self.verifier.begin(&effective);
        Ok(self.verifier.last.clone())
    }

    /// One fed chunk of raw input, as the native feed path delivers it:
    /// the quality tracker and the verifier's windows all see the same
    /// samples the engine received.
    pub fn observe(&mut self, samples: &[f32], sample_rate: u32, channels: u16) {
        self.quality.observe(samples, sample_rate, channels);
        self.verifier.observe_before(samples, sample_rate, channels);
        self.verifier.observe_after(samples, sample_rate, channels);
    }

    /// A new track (or a closed stream): measurement windows restart;
    /// the curve persists, and a non-flat curve starts verifying again
    /// against the new track's own content.
    pub fn reset_track(&mut self) {
        self.quality.reset();
        self.verifier.reset();
        // Re-begin so the verdict describes this track's content, not
        // the previous track's.
        if let Some(curve) = self.current_curve() {
            self.verifier.begin_live(&curve);
        }
    }

    pub fn status(&self) -> NativeEqStatus {
        NativeEqStatus {
            eq_verification: self.verifier.last.clone(),
            measured_quality: self.quality.report(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn peak_curve() -> NativeEqCurve {
        NativeEqCurve {
            preamp_db: -3.0,
            bands: vec![
                NativeEqBand {
                    frequency: 200.0,
                    gain: 4.0,
                    q: std::f64::consts::FRAC_1_SQRT_2,
                    band_type: NativeEqBandType::LowShelf,
                    enabled: true,
                },
                NativeEqBand {
                    frequency: 1000.0,
                    gain: 6.0,
                    q: 1.0,
                    band_type: NativeEqBandType::Peak,
                    enabled: true,
                },
                NativeEqBand {
                    frequency: 8000.0,
                    gain: -5.0,
                    q: std::f64::consts::FRAC_1_SQRT_2,
                    band_type: NativeEqBandType::HighShelf,
                    enabled: true,
                },
            ],
        }
    }

    /// Deterministic dense noise, the proof loop's generator and seed
    /// discipline: dense to Nyquist so the analyzer reaches confidence.
    fn noise(frames: usize, seed: u64) -> Vec<f32> {
        let mut state = seed;
        let mut out = Vec::with_capacity(frames * 2);
        for _ in 0..frames * 2 {
            let mut x = state;
            x ^= x >> 12;
            x ^= x << 25;
            x ^= x >> 27;
            state = x;
            let bits = x.wrapping_mul(0x2545_F491_4F6C_DD1D) >> 33;
            out.push(((bits as f64 / ((1u64 << 31) as f64)) as f32 * 2.0 - 1.0) * 0.4);
        }
        out
    }

    fn feed_seconds(service: &mut NativeEqService, seconds: f64, seed: u64) {
        let rate = 48_000;
        let frames = (seconds * f64::from(rate)) as usize;
        let samples = noise(frames, seed);
        for chunk in samples.chunks(4096 * 2) {
            service.observe(chunk, rate, 2);
        }
    }

    #[test]
    fn curve_validation_matches_the_engine_limits() {
        assert!(NativeEqCurve::flat().validate().is_ok());
        assert!(peak_curve().validate().is_ok());
        let mut bad = peak_curve();
        bad.preamp_db = 30.0;
        assert!(bad.validate().is_err());
        let mut bad = peak_curve();
        bad.bands[0].q = 0.01;
        assert!(bad.validate().is_err());
        let mut bad = peak_curve();
        bad.bands[0].frequency = 10.0;
        assert!(bad.validate().is_err());
    }

    #[test]
    fn engine_json_matches_the_engine_document_shape() {
        let json = peak_curve().engine_json();
        let parsed: serde_json::Value = serde_json::from_str(&json).unwrap();
        assert_eq!(parsed["preamp"], -3.0);
        assert_eq!(parsed["bands"][0]["type"], "LOW_SHELF");
        assert_eq!(parsed["bands"][1]["type"], "PEAK");
        assert_eq!(parsed["bands"][1]["gain"], 6.0);
        assert_eq!(parsed["bands"][2]["enabled"], true);
    }

    #[test]
    fn flat_curve_has_nothing_to_verify() {
        assert!(NativeEqCurve::flat().is_flat());
        let mut service = NativeEqService::new();
        let verdict = service
            .set_curve(Some(NativeEqCurve::flat()), |_| Ok(()))
            .unwrap();
        assert_eq!(verdict.status, EqVerificationStatus::NotMeasured);
        assert!(!verdict.verified);
    }

    #[test]
    fn engine_rejection_surfaces_and_nothing_is_stored() {
        let mut service = NativeEqService::new();
        let err = service
            .set_curve(Some(peak_curve()), |_| Err("engine said no".into()))
            .unwrap_err();
        assert!(err.contains("engine said no"));
        assert_eq!(service.current_curve(), None);
    }

    /// The proof-loop gate, inside Flow's test surface: a wet curve
    /// (applied by the mirror DSP, the same code the engine runs)
    /// verifies; the same claim against unprocessed content is rejected
    /// — exercised here by never applying a curve while a stale claim
    /// would be needed, so instead the flat control runs through the
    /// verifier directly below.
    #[test]
    fn wet_curve_verifies_on_dense_content() {
        let mut service = NativeEqService::new();
        // Before window: dense content under no curve.
        feed_seconds(&mut service, 6.0, 0x1111_2222_3333_4444);
        service.set_curve(Some(peak_curve()), |_| Ok(())).unwrap();
        // After window: the same class of dense content, mirror-applied.
        feed_seconds(&mut service, 6.0, 0x5555_6666_7777_8888);
        let status = service.status();
        assert!(
            status.eq_verification.verified,
            "wet curve must verify: {:?}",
            status.eq_verification.reasons
        );
        assert_eq!(
            status.eq_verification.status,
            EqVerificationStatus::Verified
        );
    }

    #[test]
    fn flat_control_is_rejected_by_the_brain_verifier() {
        // The negative half of the proof loop, run at the verifier level:
        // a real claim about the peak curve, checked against content the
        // mirror never processed, must not verify.
        let curve = peak_curve();
        let mut before_an = SpectrumAnalyzer::new();
        let mut after_an = SpectrumAnalyzer::new();
        let mut cursor = 0.0;
        let dry = noise(48_000 * 6, 0x1234_5678_9abc_def1);
        for chunk in dry.chunks(4096 * 2) {
            push_block(&mut before_an, chunk, 48_000, 2, &mut cursor);
        }
        let mut cursor = 0.0;
        for chunk in dry.chunks(4096 * 2) {
            push_block(&mut after_an, chunk, 48_000, 2, &mut cursor);
        }
        let verdict = verify_eq_upgrade(
            &before_an.quality_report(),
            &after_an.quality_report(),
            &curve.analytic_claim(48_000),
        );
        assert!(
            !verdict.upgrade_verified,
            "flat control must be rejected: {:?}",
            verdict.reasons
        );
    }

    #[test]
    fn sparse_content_abstains_as_not_measured() {
        // A single quiet sine is exactly the Build-6 sparse case: the
        // analyzer cannot reach confidence, so the verdict must resolve
        // as not measured — never verified, never rejected.
        let mut service = NativeEqService::new();
        let rate = 48_000u32;
        let sine: Vec<f32> = (0..rate as usize * 14)
            .flat_map(|i| {
                let s = (2.0 * std::f64::consts::PI * 440.0 * i as f64 / f64::from(rate)).sin()
                    as f32
                    * 0.2;
                [s, s]
            })
            .collect();
        for chunk in sine.chunks(4096 * 2) {
            service.observe(chunk, rate, 2);
        }
        service.set_curve(Some(peak_curve()), |_| Ok(())).unwrap();
        for chunk in sine.chunks(4096 * 2) {
            service.observe(chunk, rate, 2);
        }
        let status = service.status();
        assert_eq!(
            status.eq_verification.status,
            EqVerificationStatus::NotMeasured,
            "sparse content must abstain: {:?}",
            status.eq_verification.reasons
        );
        assert!(!status.eq_verification.verified);
    }

    #[test]
    fn measured_quality_reports_the_tracks_own_ceiling() {
        // Dense full-band noise measures as full-band content: a high
        // ceiling and no lossy-origin accusation.
        let mut service = NativeEqService::new();
        feed_seconds(&mut service, 6.0, 0x9999_aaaa_bbbb_cccc);
        let quality = service
            .status()
            .measured_quality
            .expect("fed content is measured");
        assert!(quality.spectral_ceiling_hz > 15_000, "{quality:?}");
        assert!(!quality.lossy_origin, "{quality:?}");
        assert!(quality.confidence >= MIN_QUALITY_CONFIDENCE, "{quality:?}");
    }
}
