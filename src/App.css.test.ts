import { describe, expect, it } from "vitest";

import appCss from "./App.css?raw";

/**
 * The contract that keeps the Deviant Pink CSS tier alive in WebKitGTK. WebKit drops
 * ::-webkit-scrollbar styling on any element carrying a non-auto scrollbar-color or
 * scrollbar-width, so those declarations must never reach it — the one place
 * scrollbar-color is allowed is the Firefox-only block at the end of the scrollbar
 * section, which @supports keeps away from every WebKit engine.
 */
describe("App.css scrollbar contract", () => {
  it("keeps scrollbar-color inside the Firefox-only @supports guard, and nowhere else", () => {
    const guard = "@supports not selector(::-webkit-scrollbar)";
    const guardAt = appCss.indexOf(guard);
    expect(guardAt).toBeGreaterThan(-1);
    expect(appCss.slice(0, guardAt)).not.toMatch(/scrollbar-color\s*:/);

    const declarations = [...appCss.matchAll(/scrollbar-color\s*:/g)].map((match) => match.index ?? -1);
    expect(declarations.length).toBeGreaterThan(0);
    for (const at of declarations) expect(at).toBeGreaterThan(guardAt);
  });

  it("never declares scrollbar-width (the same WebKit hazard, upstream #893)", () => {
    expect(appCss).not.toMatch(/scrollbar-width\s*:/);
  });

  it("sizes the Deviant Pink CSS tier from the nested-width setting, arrows included", () => {
    expect(appCss).toContain(':root[data-scrollbars="deviant-pink"] ::-webkit-scrollbar');
    expect(appCss).toContain("width: var(--dd-scrollbar-nested-width, 30px)");
    expect(appCss).toContain("::-webkit-scrollbar-button:single-button");
  });

  it("grows the expanded sidebar by the nested width when it carries its rail", () => {
    expect(appCss).toContain('.sidebar-rail[data-expanded="true"][data-has-rail="true"]');
    expect(appCss).toContain("width: calc(240px + var(--dd-scrollbar-nested-width, 30px))");
  });
});
