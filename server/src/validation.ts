import { HttpError } from "./http.js";
import { cleanText } from "./text.js";

export function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new HttpError(400, "Expected an object");
  return value as Record<string, unknown>;
}
export function number(value: unknown, field: string, min = 0, max = Number.MAX_SAFE_INTEGER): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) throw new HttpError(400, `${field} must be a number between ${min} and ${max}`);
  return value;
}
export function text(value: unknown, field: string, max: number): string {
  if (typeof value !== "string" || !value.trim()) throw new HttpError(400, `${field} is required`);
  return cleanText(value, "", max);
}
export function drawing(value: unknown): string | null {
  if (value == null) return null;
  const d = object(value);
  number(d.w, "Drawing width", 1, 16384); number(d.h, "Drawing height", 1, 16384);
  if (!Array.isArray(d.strokes) || d.strokes.length > 300) throw new HttpError(400, "Invalid drawing strokes");
  let points = 0;
  for (const item of d.strokes) {
    const stroke = object(item);
    if (typeof stroke.color !== "string" || !/^#[a-f\d]{3,8}$/i.test(stroke.color)) throw new HttpError(400, "Invalid drawing color");
    number(stroke.width, "Stroke width", 0.1, 100);
    if (!Array.isArray(stroke.points)) throw new HttpError(400, "Invalid drawing points");
    points += stroke.points.length;
    if (points > 20000) throw new HttpError(400, "Drawing is too large");
    for (const point of stroke.points) {
      if (!Array.isArray(point) || point.length !== 2) throw new HttpError(400, "Invalid drawing point");
      number(point[0], "Drawing x", 0, d.w as number); number(point[1], "Drawing y", 0, d.h as number);
    }
  }
  return JSON.stringify(d);
}
