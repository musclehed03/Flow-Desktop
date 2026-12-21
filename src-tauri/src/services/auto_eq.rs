//! Designer Core-Engine™ — Auto EQ generation (Step E-Auto).
//!
//! Sonja's design (2026-12-21): Auto EQ works from THREE inputs on every
//! track, and says which ones it used:
//!
//! 1. **Track** — the Deviant NomosLock™ brain's measured 31-band
//!    spectrum of the playing track, corrected toward the brain's
//!    documented perceptual target by the brain's own
//!    `suggest_auto_eq` (its ±12 dB clamp and 3 dB adjacent-step limit
//!    are the brain's, not re-invented here). No second analyzer: the
//!    suggestion comes from the same `SpectrumAnalyzer` Step E's
//!    quality tracker already feeds.
//! 2. **Taste** — her target anchor, arriving as per-band gains the
//!    frontend interpolates from her taste profile (Sonja Mix lineage,
//!    editable data there). Auto is the automatic first pass toward it.
//! 3. **Equipment** — a per-output-device compensation profile, matched
//!    by the frontend against the device the native path is playing
//!    through and arriving as per-band gains (editable data there:
//!    device classes + anchor shapes, not logic here). Crappy speakers
//!    get real compensation, good gear gets almost none. An unknown
//!    device contributes NOTHING and is never claimed: the status lists
//!    exactly the inputs a curve was built from.
//!
//! The generated curve is an ordinary [`NativeEqCurve`] handed to Step
//! E's one apply + verify path through the [`EqCurveSource`] seam —
//! there is no second EQ path, and the double-EQ guard's ownership rule
//! is unchanged. Generation abstains exactly where the brain does: below
//! its confidence floor the status is `not_measured` and no curve is
//! generated, never a guess.

use std::sync::Mutex;

use designer_core_engine::brain::spectrum::{
    AUTO_EQ_MAX_ADJACENT_STEP_DB, AUTO_EQ_MAX_GAIN_DB, EqCurve as BrainEqCurve, band_definitions,
};
use serde::{Deserialize, Serialize};

use super::native_eq::{EqCurveSource, NativeEqBand, NativeEqBandType, NativeEqCurve};

/// Q for the generated per-band peaks. The brain's 31 centers are
/// geometric over 20 Hz–20 kHz, so each band spans a frequency ratio of
/// `10^(3/31)`; a peak whose bandwidth is exactly that span has
/// `Q = 1 / (sqrt(r) − 1/sqrt(r)) ≈ 4.48`. The claim Step E verifies is
/// computed from these same designed biquads, so the verification stays
/// truthful whatever Q is chosen — this one makes adjacent peaks tile
/// the spectrum the way the brain's bands do.
pub const AUTO_EQ_BAND_Q: f64 = 4.48;

/// Seconds of a track the quality window must hold before a suggestion
/// is even attempted (matches Step E's verify-window scale: the brain
/// needs dense, settled content, not a track's first breath).
pub const AUTO_EQ_MIN_SECONDS: f64 = 6.0;

/// The frontend's Auto EQ configuration: the persisted on/off setting,
/// her taste anchor as per-band gains over the brain's 31 bands, and —
/// only when the output device matched a known profile — that profile's
/// per-band gains and id. `takeover` is the one deliberate exception to
/// manual-wins: set only by her explicit "let Auto EQ take over again"
/// action, never by a routine config push.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AutoEqConfig {
    pub enabled: bool,
    #[serde(default)]
    pub takeover: bool,
    pub taste_gains_db: [f32; 31],
    #[serde(default)]
    pub device_gains_db: Option<[f32; 31]>,
    #[serde(default)]
    pub device_profile_id: Option<String>,
}

impl Default for AutoEqConfig {
    /// Automatic-first (her standing principle): on, track + a zero
    /// taste anchor, no device claimed — the frontend's first config
    /// push replaces the taste/device data with her real profiles.
    fn default() -> Self {
        Self {
            enabled: true,
            takeover: false,
            taste_gains_db: [0.0; 31],
            device_gains_db: None,
            device_profile_id: None,
        }
    }
}

/// Where Auto EQ stands, in the open. `ManualOverride` is not a
/// failure: her hand on a band outranks the generator until she hands
/// it back.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AutoEqState {
    /// The setting is off.
    Disabled,
    /// On and in charge, still measuring this track.
    Pending,
    /// A generated curve is applied (Step E's verdict on it rides in
    /// the EQ verification status, as for any curve).
    Applied,
    /// The brain abstained: too sparse / too unsure to read. No curve
    /// was generated — never a guess.
    NotMeasured,
    /// Her manual curve owns the EQ; Auto is standing by.
    ManualOverride,
    /// The engine refused the generated curve; nothing pretends to be
    /// applied.
    Failed,
}

/// The Auto EQ snapshot the native state carries: the state, exactly
/// which inputs the current curve was built from (`"track"`, `"taste"`,
/// `"device"` — a device input is listed only when a profile matched),
/// the matched profile's id, the generated curve itself (so the EQ
/// screen can draw what Auto is doing, live), and a plain-language
/// detail for the states that need one.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AutoEqStatus {
    pub state: AutoEqState,
    pub inputs_used: Vec<String>,
    pub device_profile_id: Option<String>,
    pub curve: Option<NativeEqCurve>,
    pub detail: Option<String>,
}

impl AutoEqStatus {
    pub fn new(state: AutoEqState) -> Self {
        Self {
            state,
            inputs_used: Vec::new(),
            device_profile_id: None,
            curve: None,
            detail: None,
        }
    }
}

/// The generated curve, held behind the Step E source seam.
#[derive(Default)]
pub struct AutoCurveSource {
    curve: Mutex<Option<NativeEqCurve>>,
}

impl AutoCurveSource {
    pub fn set(&self, curve: Option<NativeEqCurve>) {
        if let Ok(mut slot) = self.curve.lock() {
            *slot = curve;
        }
    }
}

impl EqCurveSource for AutoCurveSource {
    fn current_curve(&self) -> Option<NativeEqCurve> {
        self.curve.lock().ok().and_then(|slot| slot.clone())
    }
}

/// Combine the three inputs in the brain's 31-band gain space: the
/// track suggestion plus the taste anchor plus (when matched) the
/// device compensation, held to the brain's own limits — ±12 dB per
/// band and no adjacent jump over 3 dB, enforced with the same
/// bidirectional slew clamp `suggest_auto_eq` uses, so a stacked curve
/// is as smooth as a brain-only one.
pub fn combine_gains(
    suggested: &BrainEqCurve,
    taste_gains_db: &[f32; 31],
    device_gains_db: Option<&[f32; 31]>,
) -> [f32; 31] {
    let mut gains = [0.0f32; 31];
    for (i, slot) in gains.iter_mut().enumerate() {
        let mut total = suggested.gains_db[i] + taste_gains_db[i];
        if let Some(device) = device_gains_db {
            total += device[i];
        }
        *slot = total.clamp(-AUTO_EQ_MAX_GAIN_DB, AUTO_EQ_MAX_GAIN_DB);
    }
    let step = AUTO_EQ_MAX_ADJACENT_STEP_DB;
    for i in 1..31 {
        gains[i] = gains[i].clamp(gains[i - 1] - step, gains[i - 1] + step);
    }
    for i in (0..30).rev() {
        gains[i] = gains[i].clamp(gains[i + 1] - step, gains[i + 1] + step);
    }
    for v in &mut gains {
        *v = v.clamp(-AUTO_EQ_MAX_GAIN_DB, AUTO_EQ_MAX_GAIN_DB);
    }
    gains
}

/// A 31-band gain set as an applicable curve: one peak per brain band
/// center, plus an auto preamp that takes back exactly the largest
/// boost (headroom the curve itself created, nothing more). An all-zero
/// gain set is the flat curve — the track already sits on the target.
pub fn gains_to_curve(gains_db: &[f32; 31]) -> NativeEqCurve {
    let max_gain = gains_db.iter().copied().fold(0.0f32, f32::max);
    let preamp_db = if max_gain > 0.0 {
        -f64::from(max_gain)
    } else {
        0.0
    };
    let defs = band_definitions();
    let bands = defs
        .iter()
        .zip(gains_db.iter())
        .filter(|(_, gain)| **gain != 0.0)
        .map(|(def, gain)| NativeEqBand {
            frequency: f64::from(def.center_hz),
            gain: f64::from(*gain),
            q: AUTO_EQ_BAND_Q,
            band_type: NativeEqBandType::Peak,
            enabled: true,
        })
        .collect();
    NativeEqCurve { preamp_db, bands }
}

/// Generate the curve for one track from the brain's suggestion and the
/// current config, and name the inputs that actually contributed: the
/// track always (the suggestion IS the track, measured), taste only
/// when the anchor is non-zero somewhere, device only when a profile
/// matched.
pub fn generate(suggested: &BrainEqCurve, config: &AutoEqConfig) -> (NativeEqCurve, Vec<String>) {
    let gains = combine_gains(
        suggested,
        &config.taste_gains_db,
        config.device_gains_db.as_ref(),
    );
    let mut inputs = vec!["track".to_string()];
    if config.taste_gains_db.iter().any(|g| g.abs() > 0.01) {
        inputs.push("taste".to_string());
    }
    if config.device_gains_db.is_some() {
        inputs.push("device".to_string());
    }
    (gains_to_curve(&gains), inputs)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn suggestion(gains: [f32; 31]) -> BrainEqCurve {
        BrainEqCurve { gains_db: gains }
    }

    fn config() -> AutoEqConfig {
        AutoEqConfig {
            enabled: true,
            takeover: false,
            taste_gains_db: [0.0; 31],
            device_gains_db: None,
            device_profile_id: None,
        }
    }

    #[test]
    fn combined_gains_respect_the_brains_caps_and_step_limit() {
        // A violent suggestion plus a violent taste anchor still lands
        // inside ±12 dB with no adjacent jump over 3 dB.
        let mut raw = [0.0f32; 31];
        for (i, v) in raw.iter_mut().enumerate() {
            *v = if i % 2 == 0 { 11.0 } else { -11.0 };
        }
        let mut cfg = config();
        cfg.taste_gains_db = [6.0; 31];
        let gains = combine_gains(&suggestion(raw), &cfg.taste_gains_db, None);
        for (i, g) in gains.iter().enumerate() {
            assert!((-12.0..=12.0).contains(g), "band {i} out of cap: {g}");
            if i > 0 {
                assert!(
                    (g - gains[i - 1]).abs() <= 3.0 + f32::EPSILON,
                    "adjacent jump at {i}"
                );
            }
        }
    }

    #[test]
    fn device_gains_stack_and_a_spike_is_slew_limited() {
        let mut device = [0.0f32; 31];
        device[4] = 5.0; // a low-band device compensation spike
        let gains = combine_gains(&suggestion([0.0; 31]), &[0.0; 31], Some(&device));
        // The step limit does its job: a lone 5 dB spike cannot stand
        // next to flat neighbours — it is pulled to the 3 dB step.
        assert_eq!(gains[4], 3.0);
        assert!(gains.iter().enumerate().all(|(i, g)| i == 4 || *g == 0.0));
    }

    #[test]
    fn gains_to_curve_builds_peaks_at_the_brain_centers_with_auto_preamp() {
        let mut gains = [0.0f32; 31];
        gains[10] = 6.0;
        gains[11] = 3.0;
        let curve = gains_to_curve(&gains);
        assert_eq!(curve.preamp_db, -6.0);
        assert_eq!(curve.bands.len(), 2);
        let defs = band_definitions();
        assert_eq!(curve.bands[0].frequency, f64::from(defs[10].center_hz));
        assert_eq!(curve.bands[0].gain, 6.0);
        assert!(curve.validate().is_ok());
        // All-zero gains are the flat curve, and flat validates.
        let flat = gains_to_curve(&[0.0; 31]);
        assert!(flat.is_flat());
        assert_eq!(flat.preamp_db, 0.0);
    }

    #[test]
    fn generate_names_only_the_inputs_that_contributed() {
        let (_, inputs) = generate(&suggestion([0.0; 31]), &config());
        assert_eq!(inputs, vec!["track".to_string()]);

        let mut cfg = config();
        cfg.taste_gains_db[10] = 2.0;
        cfg.device_gains_db = Some([0.0; 31]);
        cfg.device_profile_id = Some("laptop-speaker".into());
        let (_, inputs) = generate(&suggestion([0.0; 31]), &cfg);
        assert_eq!(
            inputs,
            vec![
                "track".to_string(),
                "taste".to_string(),
                "device".to_string()
            ]
        );
    }
}
