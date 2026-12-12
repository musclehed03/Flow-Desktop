// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tooltipTextFor } from "../ui/GlobalTooltip";

vi.mock("../../lib/api/db", () => ({
  getSetting: vi.fn(async () => null),
  setSetting: vi.fn(async () => undefined),
}));

const { useUpdaterStore } = await import("../../store/useUpdaterStore");
const { UpdateTickerCard } = await import("./UpdateTickerCard");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("UpdateTickerCard", () => {
  let host: HTMLDivElement;
  let root: Root;

  const renderCard = async () => {
    await act(async () => {
      root.render(createElement(UpdateTickerCard));
    });
  };

  beforeEach(() => {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    useUpdaterStore.setState({
      phase: "idle",
      dialogOpen: false,
      latestVersion: null,
      currentVersion: "0.1.0",
      autoCheck: true,
      updateNotifications: true,
      dismissedBannerVersion: null,
      skippedVersion: null,
      prefsLoaded: true,
    });
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    host.remove();
  });

  it("is hidden when there is no update available", async () => {
    await renderCard();
    expect(host.querySelector("[data-update-ticker]")).toBeNull();
  });

  it("shows slim in-flow ticker card with version, pink pinstripe, icon+text, and fast tooltips when update is available", async () => {
    useUpdaterStore.setState({ phase: "available", latestVersion: "0.2.0" });
    await renderCard();

    const ticker = host.querySelector<HTMLElement>("[data-update-ticker]");
    expect(ticker).not.toBeNull();
    expect(ticker?.getAttribute("role")).toBe("region");
    expect(ticker?.textContent).toContain("Update available — v0.2.0");
    expect(ticker?.textContent).toContain("Click here to update");

    const card = ticker?.firstElementChild as HTMLElement | null;
    expect(card?.className).toContain("--dd-pink");
    expect(card?.className).not.toContain("fixed");
    expect(card?.className).not.toContain("animate-");

    // Grayscale-safe: icons alongside text, never color alone
    expect(ticker?.querySelectorAll("svg").length).toBeGreaterThanOrEqual(3);

    const actionBtn = host.querySelector<HTMLButtonElement>("[data-update-ticker-action]");
    const dismissBtn = host.querySelector<HTMLButtonElement>("[data-update-ticker-dismiss]");
    expect(actionBtn?.getAttribute("title")).toBeNull();
    expect(dismissBtn?.getAttribute("title")).toBeNull();
    expect(tooltipTextFor(actionBtn!)).toBe("Open update details and install v0.2.0");
    expect(tooltipTextFor(dismissBtn!)).toBe("Hide notice for v0.2.0");
  });

  it("hides when dismissed for the same version and reappears for a newer version", async () => {
    useUpdaterStore.setState({ phase: "available", latestVersion: "0.2.0" });
    await renderCard();

    const dismissBtn = host.querySelector<HTMLButtonElement>("[data-update-ticker-dismiss]");
    expect(dismissBtn).not.toBeNull();

    await act(async () => {
      dismissBtn!.click();
    });

    expect(useUpdaterStore.getState().dismissedBannerVersion).toBe("0.2.0");
    expect(host.querySelector("[data-update-ticker]")).toBeNull();

    // Newer version arrives -> ticker reappears automatically
    await act(async () => {
      useUpdaterStore.setState({ phase: "available", latestVersion: "0.3.0" });
    });

    const ticker = host.querySelector<HTMLElement>("[data-update-ticker]");
    expect(ticker).not.toBeNull();
    expect(ticker?.textContent).toContain("Update available — v0.3.0");
  });

  it("opens the existing update dialog when clicking 'Click here to update'", async () => {
    useUpdaterStore.setState({ phase: "available", latestVersion: "0.2.0", dialogOpen: false });
    await renderCard();

    const actionBtn = host.querySelector<HTMLButtonElement>("[data-update-ticker-action]");
    expect(actionBtn).not.toBeNull();

    await act(async () => {
      actionBtn!.click();
    });

    expect(useUpdaterStore.getState().dialogOpen).toBe(true);
  });

  it("hides when update notifications toggle is turned off", async () => {
    useUpdaterStore.setState({ phase: "available", latestVersion: "0.2.0", updateNotifications: false });
    await renderCard();

    expect(host.querySelector("[data-update-ticker]")).toBeNull();
  });
});
