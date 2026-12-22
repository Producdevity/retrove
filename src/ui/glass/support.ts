const Preference = {
  Transparency: "(prefers-reduced-transparency: reduce)",
  Motion: "(prefers-reduced-motion: reduce)",
} as const;

/** Why the glass stays frosted, whatever the player chose. */
export const GlassLimit = {
  Transparency: "transparency",
  /** Refraction moves with everything that scrolls under it. */
  Motion: "motion",
  Browser: "browser",
} as const;
export type GlassLimit = (typeof GlassLimit)[keyof typeof GlassLimit];

/** What the device's own settings ask for; this never touches WebGL. */
export function preferredLimit(): GlassLimit | undefined {
  if (matchMedia(Preference.Transparency).matches) return GlassLimit.Transparency;
  return matchMedia(Preference.Motion).matches ? GlassLimit.Motion : undefined;
}
export function watchPreferences(changed: () => void): void {
  for (const query of Object.values(Preference))
    matchMedia(query).addEventListener("change", changed);
}
/**
 * Whether the browser can draw refraction. Asking takes a WebGL context for a moment, so this
 * is only called once glass that needs one is about to start.
 */
export function refractionSupported(): boolean {
  const probe = document.createElement("canvas").getContext("webgl2");
  if (!probe) return false;
  probe.getExtension("WEBGL_lose_context")?.loseContext();
  return true;
}
