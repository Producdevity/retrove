import type { GuestArguments } from "../objc/host";

const OFF = 0;
/** UIGuidedAccessRestrictionStateAllow: no Guided Access session restricts anything. */
const ALLOWED = 0;
const STATUS_QUERIES = [
  "UIAccessibilityIsVoiceOverRunning",
  "UIAccessibilityIsClosedCaptioningEnabled",
  "UIAccessibilityIsGuidedAccessEnabled",
  "UIAccessibilityIsInvertColorsEnabled",
  "UIAccessibilityIsMonoAudioEnabled",
] as const;
const NO_OPS = [
  "UIAccessibilityPostNotification",
  "UIAccessibilityZoomFocusChanged",
  "UIAccessibilityRegisterGestureConflictWithZoom",
] as const;

/** Accessibility services are off in the page, so status queries answer NO and posts go nowhere. */
export function accessibilityFunctions(): Record<string, (args: GuestArguments) => number | void> {
  const functions: Record<string, (args: GuestArguments) => number | void> = {};
  for (const name of STATUS_QUERIES) functions[`_${name}`] = () => OFF;
  for (const name of NO_OPS) functions[`_${name}`] = () => undefined;
  functions["_UIGuidedAccessRestrictionStateForIdentifier"] = () => ALLOWED;
  return functions;
}
