import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../../lib/dailyStations", () => ({
  currentDailyStations: vi.fn(async () => [
    { label: "First", seedTrackIds: ["a"] },
    { label: "Second", seedTrackIds: ["b"] },
    { label: "Third", seedTrackIds: ["c"], fringe: true },
  ]),
}));

import { DailyStations } from "./DailyStations";
import { getString } from "../../lib/i18n/index";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  document.body.innerHTML = "";
});

describe("DailyStations and renamed radio strings", () => {
  it("renders Deviant Mix - Tuned #1, #2, #3 with italic Tuned", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);

    await act(async () => {
      root.render(createElement(MemoryRouter, null, createElement(DailyStations)));
    });

    const buttons = [...host.querySelectorAll("button")];
    expect(buttons).toHaveLength(3);
    expect(buttons.map((b) => b.querySelector("span")?.textContent)).toEqual([
      "Deviant Mix - Tuned #1",
      "Deviant Mix - Tuned #2",
      "Deviant Mix - Tuned #3",
    ]);
    for (const button of buttons) {
      const em = button.querySelector("em");
      expect(em?.textContent).toBe("Tuned");
    }

    await act(async () => root.unmount());
  });

  it("uses Deviant D.J., Vid-Bits, and View Later strings", () => {
    expect(getString("settings_radio_genius")).toBe("Deviant D.J.");
    expect(getString("settings_radio_geniusDescription")).toBe(
      "The Inclusive Neurodivergent High I.Q. Disc Jockey where you can select your desired level of discovery!",
    );
    expect(getString("sidebar_shorts")).toBe("Vid-Bits");
    expect(getString("watch_later")).toBe("View Later");
  });
});
