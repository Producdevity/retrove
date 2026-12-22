import { GlassLimit, preferredLimit, watchPreferences } from "./support";

/** From a CSS blur without any WebGL to glass that hides almost nothing. */
export const GlassLevel = { Frosted: 0, Soft: 1, Balanced: 2, Light: 3, Clear: 4 } as const;
export type GlassLevel = (typeof GlassLevel)[keyof typeof GlassLevel];
export const GLASS_KEY = "retrove.glass";

const LEVELS: readonly GlassLevel[] = Object.values(GlassLevel);
export function glassLevel(value: string | null): GlassLevel | undefined {
  return LEVELS.find((level) => String(level) === value);
}
function stored(): GlassLevel {
  try {
    return glassLevel(localStorage.getItem(GLASS_KEY)) ?? GlassLevel.Balanced;
  } catch {
    return GlassLevel.Balanced;
  }
}

/** How strong the glass is on this page. The stylesheets read it from the root element. */
export class GlassIntensity {
  private chosen = stored();
  private refused = false;
  private readonly followers: (() => void)[] = [];
  constructor() {
    const reload = (): void => {
      this.chosen = stored();
      this.apply();
    };
    addEventListener("storage", (event) => {
      if (event.key === GLASS_KEY || event.key === null) reload();
    });
    // A page in the back-forward cache hears nothing about changes made in the meantime.
    addEventListener("pageshow", (event) => {
      if (event.persisted) reload();
    });
    watchPreferences(() => this.apply());
    this.apply();
  }
  get limit(): GlassLimit | undefined {
    return preferredLimit() ?? (this.refused ? GlassLimit.Browser : undefined);
  }
  get level(): GlassLevel {
    return this.limit ? GlassLevel.Frosted : this.chosen;
  }
  /** Applies at once; throws when the browser cannot remember it. */
  choose(level: GlassLevel): void {
    this.chosen = level;
    this.apply();
    localStorage.setItem(GLASS_KEY, String(level));
  }
  /** The browser turned out not to draw refraction, so this page stays frosted. */
  refuse(): void {
    this.refused = true;
    this.apply();
  }
  follow(changed: () => void): void {
    this.followers.push(changed);
  }
  private apply(): void {
    document.documentElement.dataset["glassLevel"] = String(this.level);
    for (const changed of this.followers) changed();
  }
}
