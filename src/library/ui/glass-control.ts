import { glassLevel, GlassLevel, type GlassIntensity } from "../../ui/glass/intensity";
import { GlassLimit } from "../../ui/glass/support";
import { element } from "../../ui/dom";

const NAMES: Readonly<Record<GlassLevel, string>> = {
  [GlassLevel.Frosted]: "Frosted",
  [GlassLevel.Soft]: "Mostly frosted",
  [GlassLevel.Balanced]: "Balanced",
  [GlassLevel.Light]: "Mostly clear",
  [GlassLevel.Clear]: "Clear",
};
const HINT = "Choose Frosted if Retrove is slow.";
const LIMITS: Readonly<Record<GlassLimit, string>> = {
  [GlassLimit.Transparency]: "Only Frosted is available because Reduce Transparency is on.",
  [GlassLimit.Motion]: "Only Frosted is available because Reduce Motion is on.",
  [GlassLimit.Browser]:
    "Only Frosted is available because this browser does not support clear glass.",
};

/** The slider from frosted to clear glass; it shows what is on screen, not a choice that can't apply. */
export function connectGlass(intensity: GlassIntensity, failed: (error: unknown) => void): void {
  const slider = element("glass-level", HTMLInputElement),
    note = element("glass-level-note", HTMLParagraphElement);
  const refresh = (): void => {
    const { level, limit } = intensity;
    slider.value = String(level);
    slider.disabled = limit !== undefined;
    slider.setAttribute("aria-valuetext", NAMES[level]);
    slider.style.setProperty("--filled", String(level / GlassLevel.Clear));
    note.textContent = limit ? LIMITS[limit] : HINT;
  };
  slider.addEventListener("input", () => {
    const level = glassLevel(slider.value);
    if (level === undefined) return;
    try {
      intensity.choose(level);
    } catch (error) {
      failed(error);
    }
  });
  intensity.follow(refresh);
  refresh();
}
