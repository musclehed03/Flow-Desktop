import { describe, expect, it } from "vitest";
// @ts-expect-error raw css import
import css from "../App.css?raw";
describe("outline flatten", () => {
  it("suppresses hover frames on sliders and nested containers", () => {
    expect(css).toContain(".m3-slider__input");
    expect(css).toContain(':has(:where(button, a[href], input, [role="slider"]):hover)');
  });
  it("keeps focus-visible accessibility ring", () => {
    expect(css).toContain("outline: 4px solid var(--color-interactive-accent)");
  });
});
