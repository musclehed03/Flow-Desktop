import { describe, expect, it } from "vitest";

import {
  OFFICIAL_VIDEO_FAILURE_WINDOW_MS,
  OFFICIAL_VIDEO_MAX_AUTO_FAILURES,
  OfficialVideoFailureLedger,
} from "./officialVideoFailureLedger";

describe("OfficialVideoFailureLedger (Defect J loop bound)", () => {
  it("allows the first attempts, then blocks automatic re-entry within the window", () => {
    const ledger = new OfficialVideoFailureLedger();
    const t0 = 1_000_000;
    expect(ledger.autoEnterAllowed("track-a", t0)).toBe(true);
    for (let i = 0; i < OFFICIAL_VIDEO_MAX_AUTO_FAILURES; i += 1) {
      ledger.recordFailure("track-a", t0 + i * 1000);
    }
    // At most MAX stage mounts per track per window, then the cycle stops:
    // no sequence of recordFailure calls can re-allow entry inside it.
    expect(ledger.autoEnterAllowed("track-a", t0 + 5000)).toBe(false);
    ledger.recordFailure("track-a", t0 + 6000);
    expect(ledger.autoEnterAllowed("track-a", t0 + 7000)).toBe(false);
  });

  it("re-allows entry after the window passes and isolates tracks", () => {
    const ledger = new OfficialVideoFailureLedger();
    const t0 = 2_000_000;
    for (let i = 0; i < OFFICIAL_VIDEO_MAX_AUTO_FAILURES; i += 1) {
      ledger.recordFailure("track-a", t0 + i * 1000);
    }
    expect(ledger.autoEnterAllowed("track-a", t0 + 5000)).toBe(false);
    expect(ledger.autoEnterAllowed("track-b", t0 + 5000)).toBe(true);
    const afterWindow = t0 + 1000 + OFFICIAL_VIDEO_FAILURE_WINDOW_MS + 1;
    expect(ledger.autoEnterAllowed("track-a", afterWindow)).toBe(true);
  });

  it("a manual request forgives the record", () => {
    const ledger = new OfficialVideoFailureLedger();
    const t0 = 3_000_000;
    for (let i = 0; i < OFFICIAL_VIDEO_MAX_AUTO_FAILURES; i += 1) {
      ledger.recordFailure("track-a", t0 + i * 1000);
    }
    expect(ledger.autoEnterAllowed("track-a", t0 + 5000)).toBe(false);
    ledger.forgive("track-a");
    expect(ledger.autoEnterAllowed("track-a", t0 + 5000)).toBe(true);
  });
});
