import { BackdropPainter } from "../../ui/glass/backdrop";
import { GlassLevel } from "../../ui/glass/intensity";
import { GlassLayer } from "../../ui/glass/layer";

const COMPACT = "(max-width: 699px)";
const DARK = "(prefers-color-scheme: dark)";
type RefractingLevel = Exclude<GlassLevel, typeof GlassLevel.Frosted>;
/** The milkier the bar, the less it bends what is under it. */
const BARS: Readonly<Record<RefractingLevel, { tint: number; frost: number; refraction: number }>> =
  {
    [GlassLevel.Soft]: { tint: 1, frost: 0.6, refraction: 22 },
    [GlassLevel.Balanced]: { tint: 0.62, frost: 0.32, refraction: 34 },
    [GlassLevel.Light]: { tint: 0.42, frost: 0.14, refraction: 48 },
    [GlassLevel.Clear]: { tint: 0.24, frost: 0.03, refraction: 62 },
  };
const MATERIAL = { dispersion: 1.2, edgeReach: 0.1, reflection: 0.16, echo: 0.12 };
const LENS_MATERIAL = { refraction: 92, dispersion: 2.2, highlight: 0.42 };
const WATCHED = ["hidden", "class", "aria-current", "open"];

export interface DockControls {
  readonly sidebar: HTMLElement;
  readonly nav: HTMLElement;
}
export interface DockLayers {
  readonly dock: GlassLayer;
  readonly lens: GlassLayer;
  /** Moves the glass to another level without a new WebGL context. */
  readonly restyle: (level: RefractingLevel) => void;
  readonly stop: () => void;
}

/** Calls back for everything that can move or repaint what lies under the bar, until stopped. */
function watchPage(nav: HTMLElement, changed: () => void): () => void {
  const listeners = new AbortController();
  const signal = listeners.signal;
  for (const query of [COMPACT, DARK])
    matchMedia(query).addEventListener("change", changed, { signal });
  document.addEventListener("load", changed, { capture: true, signal });
  // Content that animates or resizes into place moves after the mutation that announced it.
  for (const type of ["transitionend", "animationend"])
    document.addEventListener(type, changed, { capture: true, signal });
  const resized = new ResizeObserver(changed);
  resized.observe(document.querySelector("main") ?? document.body);
  // iOS can blank a WebGL canvas while the app is in the background without losing its context.
  document.addEventListener(
    "visibilitychange",
    () => {
      if (document.visibilityState === "visible") changed();
    },
    { signal },
  );
  const observer = new MutationObserver(changed);
  observer.observe(document.querySelector("main") ?? document.body, {
    subtree: true,
    childList: true,
    characterData: true,
    attributeFilter: WATCHED,
  });
  observer.observe(nav, { subtree: true, attributeFilter: WATCHED });
  observer.observe(document.documentElement, { attributeFilter: ["data-theme"] });
  void document.fonts.ready.then(() => {
    if (!signal.aborted) changed();
  });
  return () => {
    listeners.abort();
    observer.disconnect();
    resized.disconnect();
  };
}

function chrome(element: Element): boolean {
  return (
    element instanceof HTMLCanvasElement ||
    element instanceof HTMLDialogElement ||
    element.classList.contains("top-edge")
  );
}
/** The lens magnifies the bar and its labels, not the page the bar floats over. */
function lensLayer({ sidebar, nav }: DockControls, lost: () => void): GlassLayer {
  return new GlassLayer(
    new BackdropPainter(
      document.body,
      (element) => chrome(element) || element.classList.contains("selection"),
      (element) => element === nav,
    ),
    LENS_MATERIAL,
    true,
    lost,
    sidebar,
  );
}
/** Makes a second layer; when the browser has no context left for it, the first gives up its own. */
function besides(first: GlassLayer, make: () => GlassLayer): GlassLayer {
  try {
    return make();
  } catch (error) {
    first.destroy();
    throw error;
  }
}

/** Creates the two glass layers of the phone dock; loaded only where refraction runs. */
export function mountGlass(
  controls: DockControls,
  initial: RefractingLevel,
  lost: () => void,
): DockLayers {
  let level = initial;
  const { sidebar, nav } = controls;
  const dock = new GlassLayer(
    new BackdropPainter(document.body, (element) => chrome(element) || element === sidebar),
    { ...MATERIAL, refraction: BARS[level].refraction },
    false,
    lost,
    sidebar,
  );
  const lens = besides(dock, () => lensLayer(controls, lost));
  const compact = matchMedia(COMPACT);
  const sync = (): void => {
    const { tint, frost } = BARS[level];
    if (compact.matches) dock.set("bar", { element: nav, look: { shape: "pill", tint, frost } });
    else dock.remove("bar");
  };
  const changed = (): void => {
    dock.invalidate();
    lens.invalidate();
    sync();
  };
  const stop = watchPage(nav, changed);
  sync();
  return {
    dock,
    lens,
    restyle: (next) => {
      level = next;
      dock.restyle({ refraction: BARS[level].refraction });
      changed();
    },
    stop,
  };
}
