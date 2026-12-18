export const PIXELS_PER_POINT = 2;
/** A screen in portrait points, with its pixel scale. */
export interface ScreenSize {
  readonly width: number;
  readonly height: number;
  readonly scale: number;
}
/** iPhone5,1, the model reported by the Darwin sysctl and UIDevice bridges. */
export const TALL_SCREEN: ScreenSize = Object.freeze({
  width: 320,
  height: 568,
  scale: PIXELS_PER_POINT,
});
/** What a 4-inch iPhone gives apps built for 3.5-inch screens: a letterboxed 320×480. */
export const LEGACY_SCREEN: ScreenSize = Object.freeze({
  width: 320,
  height: 480,
  scale: PIXELS_PER_POINT,
});
export const Orientation = {
  UIInterfaceOrientationPortrait: 1,
  UIInterfaceOrientationPortraitUpsideDown: 2,
  UIInterfaceOrientationLandscapeRight: 3,
  UIInterfaceOrientationLandscapeLeft: 4,
} as const;
const LAST_PORTRAIT = Orientation.UIInterfaceOrientationPortraitUpsideDown;
const PORTRAIT = Orientation.UIInterfaceOrientationPortrait;
const ORIENTATIONS = new Map<string, number>(Object.entries(Orientation));
const orientation = (name: unknown) =>
  typeof name === "string" ? ORIENTATIONS.get(name) : undefined;
export function isLandscape(value: number): boolean {
  return value > LAST_PORTRAIT;
}
export function initialOrientation(info: Readonly<Record<string, unknown>>): number {
  const supported = info["UISupportedInterfaceOrientations"];
  const first: unknown = Array.isArray(supported) ? supported[0] : undefined;
  return orientation(info["UIInterfaceOrientation"]) ?? orientation(first) ?? PORTRAIT;
}
/** UIInterfaceOrientationMask: one bit per UIInterfaceOrientation value. */
const MASK_ALL_BUT_UPSIDE_DOWN =
  (1 << Orientation.UIInterfaceOrientationPortrait) |
  (1 << Orientation.UIInterfaceOrientationLandscapeLeft) |
  (1 << Orientation.UIInterfaceOrientationLandscapeRight);
/** The orientations an app declares in Info.plist; an iPhone app without any allows all but upside down. */
export function supportedOrientationMask(info: Readonly<Record<string, unknown>>): number {
  const declared = info["UISupportedInterfaceOrientations"];
  if (!Array.isArray(declared)) return MASK_ALL_BUT_UPSIDE_DOWN;
  const mask = declared.reduce<number>((total, name) => {
    const value = orientation(name);
    return value === undefined ? total : total | (1 << value);
  }, 0);
  return mask || MASK_ALL_BUT_UPSIDE_DOWN;
}
