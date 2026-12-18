import { floatBits, floatFromBits, WORD_BYTES } from "../../abi/scalars";
import { Argument } from "../../objc/host";
import { postNotification } from "../notifications";
import { touchStoredValues } from "../stored-values";
import { classPointer, type UiContext } from "../touch/context";
import { structureMethod } from "../host";

const SCREEN_CLASS = "UIScreen";
const MODE_CLASS = "UIScreenMode";
const BRIGHTNESS_CHANGED = "UIScreenBrightnessDidChangeNotification";
const DEFAULT_BRIGHTNESS = 0.5;
const SQUARE_PIXELS = 1;
/** UIScreenOverscanCompensationScale. */
const OVERSCAN_SCALE = 0;

/**
 * The one display mode the phone has, brightness and the settings the app can store. The screen
 * is never mirrored, and software dimming and overscan compensation have nothing to act on.
 */
export function installScreenModes(ctx: UiContext): void {
  const { method, hostClass, alloc, names, collections } = ctx;
  hostClass(MODE_CLASS, "NSObject");
  let mode = 0;
  const currentMode = (): number => (mode ||= alloc(classPointer(names, MODE_CLASS)));
  method(
    MODE_CLASS,
    false,
    "size",
    structureMethod((_self, _args, out) => {
      const { width, height, scale } = ctx.phoneScreen;
      [width * scale, height * scale].forEach((value, index) =>
        ctx.write(out + index * WORD_BYTES, floatBits(value)),
      );
    }),
  );
  method(MODE_CLASS, false, "pixelAspectRatio", () => floatBits(SQUARE_PIXELS));
  method(SCREEN_CLASS, false, "availableModes", () => collections.array([currentMode()]));
  for (const getter of ["currentMode", "preferredMode"])
    method(SCREEN_CLASS, false, getter, currentMode);
  // A phone has no other mode to switch to, so the only valid choices leave it unchanged.
  method(SCREEN_CLASS, false, "setCurrentMode:", () => undefined);
  method(SCREEN_CLASS, false, "mirroredScreen", () => 0);
  const values = touchStoredValues(ctx);
  values.install(SCREEN_CLASS, [
    { kind: "word", name: "wantsSoftwareDimming", setters: ["setWantsSoftwareDimming:"] },
    { kind: "word", name: "overscanCompensation", fallback: OVERSCAN_SCALE },
  ]);
  const brightness = (self: number) =>
    values.get(self, "brightness", floatBits(DEFAULT_BRIGHTNESS));
  method(SCREEN_CLASS, false, "brightness", brightness);
  method(SCREEN_CLASS, false, "setBrightness:", async (self, args) => {
    const requested = floatFromBits(args(Argument.First));
    const next = floatBits(Math.min(1, Math.max(0, Number.isNaN(requested) ? 0 : requested)));
    if (next === brightness(self)) return;
    values.set(self, "brightness", next);
    await postNotification(ctx, BRIGHTNESS_CHANGED, self);
  });
}
