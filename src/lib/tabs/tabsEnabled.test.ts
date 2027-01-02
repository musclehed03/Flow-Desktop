import { afterEach, describe, expect, it } from "vitest";

import { useAppSettingsStore } from "../../store/useAppSettingsStore";
import { SETTINGS } from "../settings/schema";
import { getSettingDefinition } from "../settings/values";
import { tabsEnabled } from "./tabsEnabled";

const setTabs = (value: string) =>
  useAppSettingsStore.setState((state) => ({ values: { ...state.values, [SETTINGS.TABS_ENABLED]: value } }));

afterEach(() => {
  useAppSettingsStore.setState(useAppSettingsStore.getInitialState());
});

describe("tabs enabled", () => {
  it("defaults on: the schema default is true, so a profile that never stored the setting has tabs", () => {
    expect(getSettingDefinition(SETTINGS.TABS_ENABLED).defaultValue).toBe("true");
    // The store seeds its values from the schema defaults, which is what an
    // unset profile reads everywhere tabs are consulted.
    expect(useAppSettingsStore.getState().values[SETTINGS.TABS_ENABLED]).toBe("true");
    expect(tabsEnabled()).toBe(true);
  });

  it("an explicit off in the profile stays off", () => {
    setTabs("false");
    expect(tabsEnabled()).toBe(false);
  });

  it("an explicit on stays on", () => {
    setTabs("true");
    expect(tabsEnabled()).toBe(true);
  });
});
