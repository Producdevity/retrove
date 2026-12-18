export const Slider = {
  Width: 118,
  Height: 31,
  Thumb: 28,
  Track: 2,
  Half: 0.5,
} as const;
export const Stepper = { Width: 94, Height: 29 } as const;
export interface Span {
  readonly minimum: number;
  readonly maximum: number;
}
export function clampValue(value: number, { minimum, maximum }: Span): number {
  return Number.isNaN(value) ? minimum : Math.min(maximum, Math.max(minimum, value));
}
/** The thumb's left edge for a value; the thumb travels the track minus its own width. */
export function thumbLeft(
  value: number,
  span: Span,
  trackLeft: number,
  trackWidth: number,
  thumb: number,
): number {
  const range = span.maximum - span.minimum,
    fraction = range > 0 ? (clampValue(value, span) - span.minimum) / range : 0;
  return trackLeft + fraction * Math.max(0, trackWidth - thumb);
}
/** The value for a thumb whose centre sits at `centre`. */
export function valueAtCentre(
  centre: number,
  span: Span,
  trackLeft: number,
  trackWidth: number,
  thumb: number,
): number {
  const travel = trackWidth - thumb;
  if (travel <= 0) return span.minimum;
  const fraction = (centre - thumb * Slider.Half - trackLeft) / travel;
  return clampValue(span.minimum + fraction * (span.maximum - span.minimum), span);
}
/** One stepper press; `direction` is 1 for plus and -1 for minus. */
export function stepValue(
  value: number,
  direction: 1 | -1,
  step: number,
  span: Span,
  wraps: boolean,
): number {
  const next = value + direction * step;
  if (next > span.maximum) return wraps && value >= span.maximum ? span.minimum : span.maximum;
  if (next < span.minimum) return wraps && value <= span.minimum ? span.maximum : span.minimum;
  return next;
}
