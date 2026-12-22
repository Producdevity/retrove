import { GlassLevel, type GlassIntensity } from "../../ui/glass/intensity";
import type { GlassLayer } from "../../ui/glass/layer";
import { refractionSupported } from "../../ui/glass/support";
import type { DockControls, DockLayers } from "./glass-dock";

const RETRY_MS = 1_000;
const MAX_RESTARTS = 3;
/** A context that lasted this long was fine; losing it says nothing about the browser. */
const STEADY_MS = 60_000;

/**
 * Real refraction for the floating controls on phones, loaded only where it runs. At the frosted
 * level there is no WebGL context at all, not even to see whether the browser has one.
 */
export class Dock {
  private layers: DockLayers | undefined;
  private active = false;
  private restarts = 0;
  private mountedAt = 0;
  private supported: boolean | undefined;
  constructor(
    private readonly controls: DockControls,
    private readonly intensity: GlassIntensity,
  ) {
    intensity.follow(() => this.update());
    this.update();
    // A running app must be the only WebGL user, also while this page sits in the back-forward cache.
    addEventListener("pagehide", () => this.release());
    addEventListener("pageshow", (event) => {
      if (event.persisted) this.update();
    });
    // A context lost in the background comes back with the app instead of leaving CSS glass for good.
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible" && this.restarts > 0) this.update();
    });
  }
  /** Renders above the tab bar, for the selection lens. */
  get lens(): GlassLayer | undefined {
    return this.layers?.lens;
  }
  /** Keep the glass rendering while a control animates. */
  wake(milliseconds: number): void {
    this.layers?.dock.wake(milliseconds);
  }
  /** Releases both WebGL contexts and removes their canvases. */
  release(): void {
    this.active = false;
    this.layers?.stop();
    this.layers?.dock.destroy();
    this.layers?.lens.destroy();
    this.layers = undefined;
  }
  private update(): void {
    const { level } = this.intensity;
    if (level === GlassLevel.Frosted) this.release();
    else if (this.layers) this.layers.restyle(level);
    else this.start();
  }
  private lost(): void {
    this.release();
    if (performance.now() - this.mountedAt > STEADY_MS) this.restarts = 0;
    if (++this.restarts > MAX_RESTARTS) {
      this.intensity.refuse();
      return;
    }
    window.setTimeout(() => {
      if (document.visibilityState === "visible") this.update();
    }, RETRY_MS);
  }
  private start(): void {
    if (this.active) return;
    this.supported ??= refractionSupported();
    if (!this.supported) {
      this.intensity.refuse();
      return;
    }
    this.active = true;
    import("./glass-dock")
      .then(({ mountGlass }) => {
        // The level may have changed, or gone back to frosted, while this loaded.
        const { level } = this.intensity;
        if (!this.active || this.layers || level === GlassLevel.Frosted) return;
        this.layers = mountGlass(this.controls, level, () => this.lost());
        this.mountedAt = performance.now();
      })
      .catch(() => {
        this.active = false;
      });
  }
}
