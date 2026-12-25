/** What the performance overlay can show, in the order it shows them. */
export const OverlayItem = {
  Fps: "fps",
  FrameTime: "frame-time",
  Cpu: "cpu",
  Memory: "memory",
  MemoryDetails: "memory-details",
  Warnings: "warnings",
  Graph: "graph",
} as const;
export type OverlayItem = (typeof OverlayItem)[keyof typeof OverlayItem];
export type OverlayItems = ReadonlySet<OverlayItem>;

const DEFAULTS: OverlayItems = new Set([
  OverlayItem.Fps,
  OverlayItem.FrameTime,
  OverlayItem.Cpu,
  OverlayItem.Memory,
  OverlayItem.Graph,
]);
const SHOWN_KEY = "retrove.debug-overlay";
const ITEMS_KEY = "retrove.debug-overlay-items";
const SHOWN = "on";
const SEPARATOR = ",";

export function isOverlayItem(value: unknown): value is OverlayItem {
  return Object.values(OverlayItem).some((item) => item === value);
}
/** The items of a stored choice; the defaults when nothing was chosen yet. */
export function parseItems(stored: string | null): OverlayItems {
  return stored === null ? DEFAULTS : new Set(stored.split(SEPARATOR).filter(isOverlayItem));
}
function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function save(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // The choice still applies for this session.
  }
}
export const readItems = (): OverlayItems => parseItems(read(ITEMS_KEY));
export const saveItems = (items: OverlayItems): void => save(ITEMS_KEY, [...items].join(SEPARATOR));
export const readShown = (): boolean => read(SHOWN_KEY) === SHOWN;
export const saveShown = (shown: boolean): void => save(SHOWN_KEY, shown ? SHOWN : "");
