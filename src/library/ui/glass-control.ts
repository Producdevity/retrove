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
const HINT = "If Retrove feels slow, choose Frosted. It's the easiest on older devices.";
const LIMITS: Readonly<Record<GlassLimit, string>> = {
  [GlassLimit.Transparency]:
    "Reduce Transparency is on for this device, so the glass stays frosted.",
  [GlassLimit.Motion]: "Reduce Motion is on for this device, so the glass stays frosted.",
  [GlassLimit.Browser]: "This browser can't draw clear glass, so it stays frosted.",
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
