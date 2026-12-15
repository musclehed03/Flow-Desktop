/** "31.5", "250", "1k", "1.25k", "16k": ISO 1/3-octave frequency axis labels. */
export function formatFrequency(hz: number): string {
  if (hz >= 1_000) {
    const k = hz / 1_000;
    return `${Number(k.toFixed(2))}k`;
  }
  return String(Number(hz.toFixed(1)));
}

/** A signed gain with one decimal where it has one: "+3", "-1.5", "0". */
export function formatDb(db: number): string {
  const rounded = Math.round(db * 10) / 10;
  const text = Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
  return rounded > 0 ? `+${text}` : text;
}
