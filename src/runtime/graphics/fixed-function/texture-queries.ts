import { Component, GL, type GraphicsBridge } from "./host";
import { getCombine, isScaleParameter } from "./texture-combine";
import type { FixedState } from "./state";
import { encodeValues, type ValueKind } from "./value-encoding";

const INT_COLOR_MAX = 0x7fffffff;
/** How a glTexEnv value converts for each glGetTexEnv variant. */
type Quantity = "enumeration" | "scale" | "color" | "flag";
interface Reading {
  readonly quantity: Quantity;
  readonly values: readonly number[];
}

function reading(state: FixedState, target: number, name: number): Reading | undefined {
  const stage = state.texture();
  if (target === GL.PointSprite)
    return name === GL.CoordReplace
      ? { quantity: "flag", values: [Number(stage.coordReplace)] }
      : undefined;
  if (target === GL.FilterControl)
    return name === GL.LodBias ? { quantity: "scale", values: [stage.bias] } : undefined;
  if (target !== GL.TextureEnvironment) return undefined;
  if (name === GL.EnvironmentMode) return { quantity: "enumeration", values: [stage.mode] };
  if (name === GL.EnvironmentColor) return { quantity: "color", values: stage.color };
  const value = getCombine(stage.combine, name);
  if (value === undefined) return undefined;
  return { quantity: isScaleParameter(name) ? "scale" : "enumeration", values: [value] };
}

/** Integer queries map a colour to the full int range; enumerations are raw integers in x. */
function convert({ quantity, values }: Reading, kind: ValueKind): [readonly number[], ValueKind] {
  if (quantity === "enumeration" && kind === "fixed") return [values, "integer"];
  if (quantity === "color" && kind === "integer")
    return [values.map((v) => v * INT_COLOR_MAX), kind];
  return [values, kind];
}

/** glGetTexEnv{f,i,x}v. */
export function installTextureQueries(bridge: GraphicsBridge, current: () => FixedState): void {
  for (const [suffix, kind] of [
    ["f", "float"],
    ["i", "integer"],
    ["x", "fixed"],
  ] as const satisfies readonly (readonly [string, ValueKind])[])
    bridge.register(`GetTexEnv${suffix}v`, (args) => {
      const result = reading(current(), args(0), args(1));
      if (!result) {
        bridge.host.error(GL.InvalidEnum);
        return;
      }
      bridge.host.write(args(Component.Z), encodeValues(...convert(result, kind)));
    });
}
