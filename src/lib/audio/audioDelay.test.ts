import { describe, expect, it } from "vitest";

import {
  AUDIO_DELAY_DEFAULT_MS,
  AUDIO_DELAY_MAX_MS,
  AUDIO_DELAY_MIN_MS,
  AUDIO_DELAY_STEP_MS,
  audioDelaySeconds,
  clampAudioDelayMs,
  formatAudioDelay,
} from "./audioDelay";
import { SETTINGS } from "../settings/schema";
import { getSettingDefinition, normalizeSettingValue } from "../settings/values";

describe("audio delay value", () => {
  it("spans -1000 to +1000 ms in 25 ms steps, defaulting to 0", () => {
    expect(AUDIO_DELAY_MIN_MS).toBe(-1000);
    expect(AUDIO_DELAY_MAX_MS).toBe(1000);
    expect(AUDIO_DELAY_STEP_MS).toBe(25);
    expect(AUDIO_DELAY_DEFAULT_MS).toBe(0);
  });

  it("clamps to the range and rounds to whole milliseconds", () => {
    expect(clampAudioDelayMs(250)).toBe(250);
    expect(clampAudioDelayMs(-250)).toBe(-250);
    expect(clampAudioDelayMs(1001)).toBe(1000);
    expect(clampAudioDelayMs(-1001)).toBe(-1000);
    expect(clampAudioDelayMs(12.6)).toBe(13);
    expect(clampAudioDelayMs(Number.NaN)).toBe(0);
  });

  it("reaches the audio node as seconds", () => {
    expect(audioDelaySeconds(500)).toBe(0.5);
    expect(audioDelaySeconds(1000)).toBe(1);
    expect(audioDelaySeconds(25)).toBe(0.025);
    expect(audioDelaySeconds(0)).toBe(0);
  });

  it("formats with an explicit sign", () => {
    expect(formatAudioDelay(0)).toBe("0 ms");
    expect(formatAudioDelay(250)).toBe("+250 ms");
    expect(formatAudioDelay(-250)).toBe("-250 ms");
    expect(formatAudioDelay(1001)).toBe("+1000 ms");
  });
});

describe("video_audio_delay_ms setting", () => {
  const definition = getSettingDefinition(SETTINGS.VIDEO_AUDIO_DELAY_MS);

  it("defaults to 0 and spans -1000 to +1000", () => {
    expect(definition.defaultValue).toBe("0");
    expect(definition.min).toBe(-1000);
    expect(definition.max).toBe(1000);
    expect(definition.type).toBe("number");
  });

  it("round-trips a stored value", () => {
    expect(normalizeSettingValue(definition, "250").value).toBe("250");
    expect(normalizeSettingValue(definition, "-250").value).toBe("-250");
    expect(normalizeSettingValue(definition, "0").value).toBe("0");
  });

  it("falls back to the default for out-of-range or unreadable values", () => {
    expect(normalizeSettingValue(definition, "1001").value).toBe("0");
    expect(normalizeSettingValue(definition, "-1001").value).toBe("0");
    expect(normalizeSettingValue(definition, "abc").value).toBe("0");
    expect(normalizeSettingValue(definition, null).value).toBe("0");
  });
});
