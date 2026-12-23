import type { BrowserPad } from "./browser-pads";
import { Field } from "./constants";

export const STANDARD_MAPPING = "standard";
/** Button indices of the W3C "standard" layout. */
const Button = {
  Bottom: 0,
  Right: 1,
  Left: 2,
  Top: 3,
  LeftShoulder: 4,
  RightShoulder: 5,
  LeftTrigger: 6,
  RightTrigger: 7,
  Start: 9,
  Up: 12,
  Down: 13,
  PadLeft: 14,
  PadRight: 15,
} as const;
const STANDARD_AXES = 4;
const BUTTON_FIELDS = [
  [Field.ButtonA, Button.Bottom],
  [Field.ButtonB, Button.Right],
  [Field.ButtonX, Button.Left],
  [Field.ButtonY, Button.Top],
  [Field.LeftShoulder, Button.LeftShoulder],
  [Field.RightShoulder, Button.RightShoulder],
  [Field.LeftTrigger, Button.LeftTrigger],
  [Field.RightTrigger, Button.RightTrigger],
] as const;
const STICKS = [Field.LeftStickX, Field.LeftStickY, Field.RightStickX, Field.RightStickY] as const;
/**
 * Apple documents that the framework removes noise from sticks and buttons but not the limits it
 * uses; these are large enough for the noise of worn sticks and triggers.
 */
const DEAD_ZONE = 0.1;
const PRESS_LIMIT = 0.1;
const RELEASE_LIMIT = 0.05;
/** How far a stick moves when a player moves it. */
const MOVEMENT = 0.1;

function pressure(pad: BrowserPad, index: number): number {
  const button = pad.buttons[index];
  if (!button) return 0;
  return Math.min(1, Math.max(0, button.value || Number(button.pressed)));
}
/** The full range outside the dead zone, so that small movements stay possible. */
function deflection(value: number): number {
  const size = Math.min(1, Math.abs(value));
  return size > DEAD_ZONE ? (Math.sign(value) * (size - DEAD_ZONE)) / (1 - DEAD_ZONE) : 0;
}
/** Reads a "standard" controller into `values`, which hold its previous state. */
export function readStandard(pad: BrowserPad, values: Float32Array): void {
  values[Field.DpadX] = pressure(pad, Button.PadRight) - pressure(pad, Button.PadLeft);
  values[Field.DpadY] = pressure(pad, Button.Up) - pressure(pad, Button.Down);
  for (const [field, index] of BUTTON_FIELDS) {
    const value = pressure(pad, index),
      limit = values[field] ? RELEASE_LIMIT : PRESS_LIMIT;
    values[field] = value < limit ? 0 : value;
  }
  for (const [axis, field] of STICKS.entries()) {
    const value = deflection(pad.axes[axis] ?? 0),
      vertical = field === Field.LeftStickY || field === Field.RightStickY;
    // Browsers count down as positive and Apple counts up.
    values[field] = vertical ? 0 - value : value;
  }
}
export const startPressed = (pad: BrowserPad): boolean => pressure(pad, Button.Start) > 0;
/**
 * Whether the player has done something since the state in `counted`, which then becomes the new
 * one. A stick that rests off its centre, or a button that something holds down, is no use of it.
 */
export function used(pad: BrowserPad, counted: number[]): boolean {
  const { axes, buttons } = pad,
    first = counted.length === 0;
  const changed =
    axes.some((value, index) => Math.abs(value - (counted[index] ?? 0)) >= MOVEMENT) ||
    buttons.some(({ pressed }, index) => Number(pressed) !== counted[axes.length + index]);
  if (!changed) return false;
  for (const [index, value] of axes.entries()) counted[index] = value;
  for (const [index, { pressed }] of buttons.entries())
    counted[axes.length + index] = Number(pressed);
  return !first;
}
/** Whether the controller has all that a GCExtendedGamepad promises. */
export const hasSticks = (pad: BrowserPad): boolean => pad.axes.length >= STANDARD_AXES;
