import { GL, type GraphicsBridge } from "./host";

const Hint = { Perspective: 0x0c50, PointSmooth: 0x0c51, LineSmooth: 0x0c52, Fog: 0x0c54 } as const;
const Mode = { DontCare: 0x1100, Fastest: 0x1101, Nicest: 0x1102 } as const;
const HINTS: ReadonlySet<number> = new Set(Object.values(Hint));
const MODES: ReadonlySet<number> = new Set(Object.values(Mode));

interface HintTarget {
  readonly hints: Map<number, number>;
}
/** glHint for the hints that WebGL does not know. */
export function installHints(bridge: GraphicsBridge, current: () => HintTarget): void {
  bridge.register("Hint", (args) => {
    const name = args(0),
      mode = args(1);
    if (!HINTS.has(name)) return bridge.call("Hint", [name, mode]);
    if (MODES.has(mode)) current().hints.set(name, mode);
    else bridge.host.error(GL.InvalidEnum);
    return undefined;
  });
}
/** The mode of one of these hints, or undefined for another name. */
export const hintQuery = (hints: ReadonlyMap<number, number>, name: number): number | undefined =>
  HINTS.has(name) ? (hints.get(name) ?? Mode.DontCare) : undefined;
