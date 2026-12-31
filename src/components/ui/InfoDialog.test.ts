import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import "../../lib/i18n";
import { SETTINGS } from "../../lib/settings/schema";
import { useAppSettingsStore } from "../../store/useAppSettingsStore";
import { InfoDialog } from "./InfoDialog";

const originalValues = useAppSettingsStore.getState().values;
(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  useAppSettingsStore.setState({ values: originalValues });
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("InfoDialog", () => {
  it("gives its scrolling body a nested-width Deviant Pink rail (the changelog dialog's scroller)", async () => {
    useAppSettingsStore.setState({
      values: {
        ...originalValues,
        [SETTINGS.SHOW_SCROLLBARS]: "true",
        [SETTINGS.SCROLLBAR_STYLE]: "deviant-pink",
        [SETTINGS.SCROLLBAR_WIDTH]: "50",
        [SETTINGS.SCROLLBAR_NESTED_WIDTH]: "34",
      },
    });
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);

    await act(async () => {
      root.render(
        createElement(InfoDialog, {
          title: "Changelog",
          closeLabel: "Close",
          onClose: () => {},
          wide: true,
          children: createElement("p", null, "Release notes"),
        }),
      );
    });

    // The dialog portals to document.body.
    const rail = document.querySelector<HTMLElement>('[data-deviant-scrollbar="vertical"]');
    expect(rail).not.toBeNull();
    expect(rail?.style.width).toBe("34px");

    const body = rail?.parentElement?.querySelector<HTMLElement>(".deviant-scrollbar-managed");
    expect(body).not.toBeNull();
    expect(body?.textContent).toContain("Release notes");

    await act(async () => root.unmount());
  });
});
