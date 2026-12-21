/**
 * Step E-Auto (Designer Core-Engine™): the frontend half of Auto EQ.
 *
 * The generator itself is the brain's, in Rust (`services/auto_eq.rs`):
 * it reads the playing track's measured 31-band spectrum and builds a
 * corrective curve toward her taste, plus a per-device compensation
 * when the output device is a known one. This module owns the data
 * plumbing: the brain's band layout, interpolating the profile anchors
 * (`autoEqProfiles.ts` — data, edit there) onto those bands, matching
 * the current output device to a profile, and pushing the resulting
 * config to the Rust service.
 *
 * Honesty rules, mirrored from the Rust side: an unmatched device
 * contributes nothing and is never claimed (the config carries
 * `deviceGainsDb: null` and the status never lists a device input);
 * the push helpers fail silently because Auto EQ config is advisory —
 * playback and her manual curve never depend on it landing.
 */
import { getSettingValue } from "../../store/useAppSettingsStore";
import { SETTINGS } from "../settings/schema";
import { DEVICE_EQ_PROFILES, TASTE_ANCHORS, type DeviceEqProfile, type EqAnchor } from "./autoEqProfiles";
import { listNativeAudioDevices, nativeAudio, onNativeAudioEngaged, type NativeAudioDevice } from "./nativeAudio";
import type { AutoEqConfig, NativeEqCurve } from "./nativeEq";
import type { EqBand } from "./eq/models";

/** The brain's locked 31-band layout: geometric centers over 20 Hz–20 kHz (`band_definitions()`). */
export const AUTO_EQ_BAND_CENTERS: readonly number[] = Array.from({ length: 31 }, (_, k) =>
  Math.pow(10, Math.log10(20) + ((Math.log10(20_000) - Math.log10(20)) * (k + 0.5)) / 31),
);

/** Interpolate anchor gains onto band centers in log frequency; ends hold the nearest anchor's gain. */
export function interpolateAnchors(anchors: EqAnchor[], centers: readonly number[] = AUTO_EQ_BAND_CENTERS): number[] {
  const sorted = [...anchors].sort((a, b) => a.frequency - b.frequency);
  return centers.map((center) => {
    if (sorted.length === 0) return 0;
    if (center <= sorted[0]!.frequency) return sorted[0]!.gainDb;
    const last = sorted[sorted.length - 1]!;
    if (center >= last.frequency) return last.gainDb;
    for (let i = 1; i < sorted.length; i++) {
      const hi = sorted[i]!;
      if (center <= hi.frequency) {
        const lo = sorted[i - 1]!;
        const t = (Math.log(center) - Math.log(lo.frequency)) / (Math.log(hi.frequency) - Math.log(lo.frequency));
        return lo.gainDb + t * (hi.gainDb - lo.gainDb);
      }
    }
    return last.gainDb;
  });
}

/**
 * The profile for the device the native path is playing through, or
 * `null` when it is not a known one. The current device is the one the
 * session opened with; with the system default (no explicit id) the
 * first enumerated device is the match candidate — a miss is the safe
 * direction, because a miss means "unknown", never a wrong claim.
 */
export function matchDeviceProfile(
  devices: NativeAudioDevice[],
  currentDeviceId: string | null,
  profiles: DeviceEqProfile[] = DEVICE_EQ_PROFILES,
): DeviceEqProfile | null {
  const device = devices.find((d) => d.id === currentDeviceId) ?? devices[0];
  if (!device) return null;
  const text = `${device.id} ${device.name}`.toLowerCase();
  return profiles.find((profile) => profile.match.some((needle) => text.includes(needle))) ?? null;
}

/** Build the config payload from a device match (pure — the generator's inputs, nothing else). */
export function buildAutoEqConfig(input: {
  enabled: boolean;
  takeover?: boolean;
  profile: DeviceEqProfile | null;
}): AutoEqConfig {
  return {
    enabled: input.enabled,
    takeover: input.takeover ?? false,
    tasteGainsDb: interpolateAnchors(TASTE_ANCHORS),
    deviceGainsDb: input.profile ? interpolateAnchors(input.profile.anchors) : null,
    deviceProfileId: input.profile?.id ?? null,
  };
}

/** Settings values are stored as strings; the schema default for this one is `true`. */
const autoEqEnabledSetting = (): boolean => getSettingValue(SETTINGS.EQ_AUTO_ENABLED) !== "false";

/**
 * Push the current Auto EQ config to the Rust service. `takeover` is
 * only ever true from her explicit "let Auto EQ take over" action —
 * routine pushes (startup, engage, device change, the setting toggle)
 * never steal the EQ from a manual curve in charge.
 */
export async function pushAutoEqConfig(takeover = false): Promise<void> {
  try {
    const devices = await listNativeAudioDevices().catch(() => [] as NativeAudioDevice[]);
    const profile = matchDeviceProfile(devices, nativeAudio.getDeviceId());
    await nativeAudio.setAutoEqConfig(buildAutoEqConfig({ enabled: autoEqEnabledSetting(), takeover, profile }));
  } catch {
    // Advisory only: a failed push leaves the last config standing.
  }
}

/** Re-push after the native stream opens, when the output device is actually known. */
export async function refreshAutoEqDevice(): Promise<void> {
  await pushAutoEqConfig(false);
}

// Registered once this module is loaded (the settings wiring imports
// it): every native engagement refreshes the device profile, because
// the output device is only knowable once a stream is open.
onNativeAudioEngaged(() => {
  void refreshAutoEqDevice();
});

/** A generated Auto EQ curve as drawn bands for the EQ response graph. */
export function autoCurveToDrawnBands(curve: NativeEqCurve | null): EqBand[] {
  if (!curve) return [];
  return curve.bands.map((band) => ({
    frequency: band.frequency,
    gain: band.gain,
    q: band.q,
    type: band.type,
    enabled: band.enabled,
  }));
}
