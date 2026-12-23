import { floatFromBits } from "../../ios/abi/scalars";
import { Component, FIXED_SCALE, GL, type GraphicsBridge } from "./host";
import { readWords } from "./value-encoding";

export const PointParameter = {
  SizeMin: 0x8126,
  SizeMax: 0x8127,
  FadeThreshold: 0x8128,
  DistanceAttenuation: 0x8129,
} as const;
/** The largest aliased point size iOS devices report. */
export const MAX_POINT_SIZE = 511;
const ATTENUATION_TERMS = 3;
const RANGE_ENDS = 2;
export type Attenuation = readonly [number, number, number];
const NO_ATTENUATION: Attenuation = [1, 0, 0];

/** glPointSize and glPointParameter state with the ES 1.1 initial values. */
export class PointState {
  size = 1;
  min = 0;
  max: number = MAX_POINT_SIZE;
  fadeThreshold = 1;
  attenuation: Attenuation = NO_ATTENUATION;
}
/** What a draw needs to size its points. */
export interface PointDraw {
  readonly size: number;
  readonly min: number;
  readonly max: number;
  readonly fadeThreshold: number;
  readonly attenuation: Attenuation;
  /** Attenuation only affects primitives drawn as points. */
  readonly attenuated: boolean;
}
export function pointDraw(point: PointState, drawingPoints: boolean): PointDraw {
  return {
    size: point.size,
    min: point.min,
    max: point.max,
    fadeThreshold: point.fadeThreshold,
    attenuation: point.attenuation,
    attenuated:
      drawingPoints && point.attenuation.some((term, index) => term !== NO_ATTENUATION[index]),
  };
}
/** The size limits to upload: the ES 1.1 limits clamped to the context's aliased point range. */
export function pointLimits(range: readonly [number, number], point: PointDraw): [number, number] {
  const [low, high] = range;
  return [Math.max(point.min, low), Math.min(point.max, high)];
}

/** Reads the aliased point size range, which WebGL guarantees to include 1. */
export function aliasedPointRange(value: unknown): [number, number] {
  return value instanceof Float32Array && value.length >= RANGE_ENDS
    ? [value[0] ?? 1, value[1] ?? 1]
    : [1, 1];
}

export function pointShader(array: boolean, attenuated: boolean, smooth: boolean) {
  const size = array ? "aPointSize" : "uPoint.x";
  return {
    declarations: `uniform vec4 uPoint;${array ? "\nattribute float aPointSize;" : ""}${
      attenuated ? "\nuniform vec3 uPointAttenuation;" : ""
    }`,
    varying:
      (attenuated ? "varying float vPointFade;" : "") +
      (smooth ? "varying COORDINATE float vPointSize;" : ""),
    vertex:
      (attenuated
        ? `float pointDistance = length((uModelView * aPosition).xyz);
 float pointScale = uPointAttenuation.x + pointDistance * (uPointAttenuation.y + pointDistance * uPointAttenuation.z);
 float derived = clamp(pointScale > 0.0 ? ${size} * inversesqrt(pointScale) : uPoint.z, uPoint.y, uPoint.z);
 float fade = derived >= uPoint.w ? 1.0 : (derived * derived) / (uPoint.w * uPoint.w);
 vPointFade = fade;
 gl_PointSize = max(derived, uPoint.w);`
        : `gl_PointSize = clamp(${size}, uPoint.y, uPoint.z);`) +
      (smooth ? "\n vPointSize = gl_PointSize;" : ""),
    fragment:
      (attenuated ? "color.a *= vPointFade;" : "") +
      (smooth
        ? `
 float coverage = vPointSize * (0.5 - length(gl_PointCoord - 0.5)) + 0.5;
 if (coverage <= 0.0) discard;
 color.a *= min(coverage, 1.0);`
        : ""),
  };
}

/** The value glGet reports for a point parameter, or undefined for another name. */
export function pointQuery(
  point: PointState,
  name: number,
): number | readonly number[] | undefined {
  switch (name) {
    case PointParameter.SizeMin:
      return point.min;
    case PointParameter.SizeMax:
      return point.max;
    case PointParameter.FadeThreshold:
      return point.fadeThreshold;
    case PointParameter.DistanceAttenuation:
      return point.attenuation;
  }
  return undefined;
}

/** Sets a scalar point parameter and returns the GL error it raises, or 0. */
function setScalar(point: PointState, name: number, value: number): number {
  switch (name) {
    case PointParameter.SizeMin:
    case PointParameter.SizeMax:
    case PointParameter.FadeThreshold:
      if (value < 0) return GL.InvalidValue;
      if (name === PointParameter.SizeMin) point.min = value;
      else if (name === PointParameter.SizeMax) point.max = value;
      else point.fadeThreshold = value;
      return 0;
  }
  return GL.InvalidEnum;
}

/** glPointSize{,x} and glPointParameter{f,x}[v]. */
export function installPoints(bridge: GraphicsBridge, current: () => PointState): void {
  const report = (error: number) => {
    if (error) bridge.host.error(error);
  };
  for (const [suffix, number] of [
    ["f", floatFromBits],
    ["x", (bits: number) => (bits | 0) / FIXED_SCALE],
  ] as const) {
    bridge.register(suffix === "f" ? "PointSize" : "PointSizex", (args) => {
      const size = number(args(0));
      if (size <= 0) bridge.host.error(GL.InvalidValue);
      else current().size = size;
    });
    bridge.register(`PointParameter${suffix}`, (args) =>
      report(setScalar(current(), args(0), number(args(1)))),
    );
    bridge.register(`PointParameter${suffix}v`, (args) => {
      const name = args(0);
      if (name !== PointParameter.DistanceAttenuation) {
        report(setScalar(current(), name, number(readWords(bridge.host, args(1), 1)(0))));
        return;
      }
      const word = readWords(bridge.host, args(1), ATTENUATION_TERMS);
      current().attenuation = [number(word(0)), number(word(1)), number(word(Component.Z))];
    });
  }
}
