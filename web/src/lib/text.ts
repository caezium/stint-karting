import type { KeyboardEvent as ReactKeyboardEvent } from "react";

export function isTextComposing(event: ReactKeyboardEvent<HTMLElement>): boolean {
  const native = event.nativeEvent;
  return native.isComposing || native.key === "Process" || native.keyCode === 229;
}

export function firstGrapheme(value: string, fallback = "?"): string {
  const text = value.trim();
  if (!text) return fallback;

  type SegmenterCtor = new (
    locales?: string | string[],
    options?: { granularity: "grapheme" },
  ) => { segment(input: string): Iterable<{ segment: string }> };
  const Segmenter = (Intl as typeof Intl & { Segmenter?: SegmenterCtor }).Segmenter;
  if (Segmenter) {
    const iterator = new Segmenter(undefined, { granularity: "grapheme" }).segment(text)[Symbol.iterator]();
    const first = iterator.next();
    if (!first.done && first.value.segment) return first.value.segment.toLocaleUpperCase();
  }

  return (Array.from(text)[0] ?? fallback).toLocaleUpperCase();
}
