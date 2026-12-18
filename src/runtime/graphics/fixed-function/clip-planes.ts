import { floatFromBits } from "../../ios/abi/scalars";
import { Component, FIXED_SCALE, GL, type GraphicsBridge } from "./host";
import type { Vector4 } from "./matrix";
import { inverse, planeTimes } from "./matrix-inverse";
import { encodeValues, readWords, type ValueKind } from "./value-encoding";

/** GL_MAX_CLIP_PLANES as iOS reports it. */
export const CLIP_PLANE_COUNT = 6;
const EMPTY_PLANE: Vector4 = [0, 0, 0, 0];

export const isClipPlane = (capability: number): boolean =>
  capability >= GL.ClipPlane0 && capability < GL.ClipPlane0 + CLIP_PLANE_COUNT;

/** Plane equations in eye coordinates, all zero until glClipPlane sets them. */
export class ClipPlanes {
  readonly equations: Vector4[] = Array.from({ length: CLIP_PLANE_COUNT }, () => EMPTY_PLANE);
  /** The equations of the planes `capabilities` enables, in plane order. */
  enabled(capabilities: ReadonlySet<number>): Vector4[] {
    return this.equations.filter((_, index) => capabilities.has(GL.ClipPlane0 + index));
  }
}

/** Moves an object-space plane to eye space; a singular modelview gives an empty plane. */
export function eyePlane(plane: Vector4, modelView: Float32Array): Vector4 {
  const matrix = inverse(modelView);
  return matrix ? planeTimes(plane, matrix) : EMPTY_PLANE;
}

interface ClipTarget {
  readonly clip: ClipPlanes;
  readonly matrices: { readonly modelView: { readonly value: Float32Array } };
}

/** glClipPlane{f,x} and glGetClipPlane{f,x}. */
export function installClipPlanes(bridge: GraphicsBridge, current: () => ClipTarget): void {
  const plane = (name: number): number | undefined => {
    const index = name - GL.ClipPlane0;
    if (index >= 0 && index < CLIP_PLANE_COUNT) return index;
    bridge.host.error(GL.InvalidEnum);
    return undefined;
  };
  for (const [suffix, number, kind] of [
    ["f", floatFromBits, "float"],
    ["x", (bits: number) => (bits | 0) / FIXED_SCALE, "fixed"],
  ] as const satisfies readonly (readonly [string, (bits: number) => number, ValueKind])[]) {
    bridge.register(`ClipPlane${suffix}`, (args) => {
      const index = plane(args(0));
      if (index === undefined) return;
      const word = readWords(bridge.host, args(1), EMPTY_PLANE.length);
      const state = current();
      state.clip.equations[index] = eyePlane(
        [
          number(word(Component.X)),
          number(word(Component.Y)),
          number(word(Component.Z)),
          number(word(Component.W)),
        ],
        state.matrices.modelView.value,
      );
    });
    bridge.register(`GetClipPlane${suffix}`, (args) => {
      const index = plane(args(0));
      if (index === undefined) return;
      bridge.host.write(
        args(1),
        encodeValues(current().clip.equations[index] ?? EMPTY_PLANE, kind),
      );
    });
  }
}

/** Discards fragments whose interpolated eye-space distance to an enabled plane is negative. */
export function clipShader(count: number): {
  declarations: string;
  varying: string;
  vertex: string;
  fragment: string;
} {
  const planes = Array.from({ length: count }, (_, index) => index);
  if (!count) return { declarations: "", varying: "", vertex: "", fragment: "" };
  return {
    declarations: `uniform vec4 uClipPlanes[${count}];`,
    varying: planes.map((index) => `varying float vClip${index};`).join("\n"),
    vertex: `vec4 clipEye = uModelView * aPosition;
 ${planes.map((index) => `vClip${index} = dot(clipEye, uClipPlanes[${index}]);`).join("\n ")}`,
    fragment: planes.map((index) => `if (vClip${index} < 0.0) discard;`).join("\n "),
  };
}
