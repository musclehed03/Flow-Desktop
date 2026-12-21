/**
 * Step E-Auto data: her taste anchor and the output-device compensation
 * profiles. This file is DATA, not logic — edit the anchors to retune a
 * class, add a profile to cover a new device. Matching and interpolation
 * live in `autoEq.ts`; generation lives in the Rust brain service
 * (`services/auto_eq.rs`), which receives these shapes as per-band gains.
 *
 * Anchors are (frequency Hz, gain dB) points, interpolated in log
 * frequency onto the brain's 31 band centers, ends held flat.
 */

export interface EqAnchor {
  frequency: number;
  gainDb: number;
}

export interface DeviceEqProfile {
  id: string;
  /** Plain label the EQ screen names when this profile is in use. */
  label: string;
  /** Lowercase substrings matched against the output device's id + name. First matching profile wins. */
  match: string[];
  anchors: EqAnchor[];
}

/**
 * Her taste anchor — the "what I want" Auto EQ works toward on top of
 * the brain's reference target (Sonja Mix lineage: warm low end, a
 * little presence, a little air; nothing drastic — her hand-made
 * presets were always a tilt, never a smiley face).
 */
export const TASTE_ANCHORS: EqAnchor[] = [
  { frequency: 40, gainDb: 1.5 },
  { frequency: 125, gainDb: 1.5 },
  { frequency: 400, gainDb: 0.5 },
  { frequency: 1_000, gainDb: 0 },
  { frequency: 3_000, gainDb: 1 },
  { frequency: 8_000, gainDb: 1.5 },
  { frequency: 14_000, gainDb: 1 },
];

export const DEVICE_EQ_PROFILES: DeviceEqProfile[] = [
  {
    // Good gear gets almost nothing: the CM01 DAC + OneOdio headphones
    // are already honest, so this profile is a whisper, not a reshape.
    id: "headphone-dac",
    label: "Headphones / DAC",
    match: ["cm01", "oneodio", "dac", "headphone", "usb audio", "usb-audio"],
    anchors: [
      { frequency: 60, gainDb: 0.5 },
      { frequency: 250, gainDb: 0 },
      { frequency: 3_000, gainDb: 0.5 },
      { frequency: 10_000, gainDb: 0 },
    ],
  },
  {
    // Tinny laptop speakers (her Sonja Mix Surface shape): cut the
    // sub-bass the drivers cannot reproduce (it only eats headroom),
    // and lift the 120–500 Hz harmonic region instead — the ear hears
    // the missing fundamental from its harmonics, which is how a small
    // speaker fakes bass. Presence up a touch, harsh top down.
    id: "laptop-speaker",
    label: "Laptop speakers",
    match: ["surface", "alc298", "alc285", "alc274", "sof-hda", "internal speaker", "laptop"],
    anchors: [
      { frequency: 40, gainDb: -6 },
      { frequency: 80, gainDb: -3 },
      { frequency: 120, gainDb: 4 },
      { frequency: 250, gainDb: 5 },
      { frequency: 500, gainDb: 2 },
      { frequency: 1_000, gainDb: 0 },
      { frequency: 3_000, gainDb: 2 },
      { frequency: 6_000, gainDb: -2 },
      { frequency: 12_000, gainDb: -3 },
    ],
  },
  {
    // A Bluetooth speaker box (her SP-0254 class): small driver, same
    // harmonic-bass trick gentler, top tamed for the codec's edge.
    id: "bluetooth-speaker",
    label: "Bluetooth speaker",
    match: ["sp-0254", "sp0254", "a2dp", "bluetooth"],
    anchors: [
      { frequency: 50, gainDb: -3 },
      { frequency: 150, gainDb: 4 },
      { frequency: 300, gainDb: 3 },
      { frequency: 1_000, gainDb: 0 },
      { frequency: 2_500, gainDb: 1 },
      { frequency: 9_000, gainDb: -2 },
    ],
  },
  {
    // TV speakers over HDMI: full-size enough to use real low end,
    // usually dull on top and boomy in the low mids.
    id: "tv",
    label: "TV",
    match: ["hdmi", "philips", "tv"],
    anchors: [
      { frequency: 80, gainDb: 3 },
      { frequency: 200, gainDb: 2 },
      { frequency: 500, gainDb: -1 },
      { frequency: 3_000, gainDb: 1 },
      { frequency: 8_000, gainDb: -1 },
    ],
  },
];
