export function cleanText(value: unknown, fallback: string, maxLength: number): string {
  const trimmed = typeof value === "string" ? value.trim() : "";
  return limitText(trimmed, maxLength) || fallback;
}

export function limitText(value: string, maxLength: number): string {
  if (value.length <= maxLength) return value;

  const Segmenter = (Intl as typeof Intl & {
    Segmenter?: new (
      locales?: string | string[],
      options?: { granularity: "grapheme" },
    ) => { segment(input: string): Iterable<{ segment: string }> };
  }).Segmenter;

  const pieces = Segmenter
    ? Array.from(new Segmenter(undefined, { granularity: "grapheme" }).segment(value), (part) => part.segment)
    : Array.from(value);

  return pieces.slice(0, maxLength).join("");
}
