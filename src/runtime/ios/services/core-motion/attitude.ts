import type { Orientation, Vector } from "../../uikit/motion/sensors";

/** CMRotationMatrix: the rotation from the reference frame into the device frame. */
export interface Matrix {
  readonly m11: number;
  readonly m12: number;
  readonly m13: number;
  readonly m21: number;
  readonly m22: number;
  readonly m23: number;
  readonly m31: number;
  readonly m32: number;
  readonly m33: number;
}
export interface Euler {
  readonly pitch: number;
  readonly roll: number;
  readonly yaw: number;
}
export interface Quaternion {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly w: number;
}
const DEGREES_PER_HALF_TURN = 180;
const RADIANS_PER_DEGREE = Math.PI / DEGREES_PER_HALF_TURN;
const QUARTER = 0.25;
const HALF = 0.5;
const DOUBLE = 2;

/**
 * The W3C orientation is intrinsic Z-X'-Y'' and gives the rotation from the device frame into
 * the reference frame (z up); the attitude is its transpose.
 */
export function attitudeMatrix({ alpha, beta, gamma }: Orientation): Matrix {
  const [sa, ca] = [Math.sin(alpha * RADIANS_PER_DEGREE), Math.cos(alpha * RADIANS_PER_DEGREE)],
    [sb, cb] = [Math.sin(beta * RADIANS_PER_DEGREE), Math.cos(beta * RADIANS_PER_DEGREE)],
    [sg, cg] = [Math.sin(gamma * RADIANS_PER_DEGREE), Math.cos(gamma * RADIANS_PER_DEGREE)];
  return {
    m11: ca * cg - sa * sb * sg,
    m12: sa * cg + ca * sb * sg,
    m13: -cb * sg,
    m21: -sa * cb,
    m22: ca * cb,
    m23: sb,
    m31: ca * sg + sa * sb * cg,
    m32: sa * sg - ca * sb * cg,
    m33: cb * cg,
  };
}

export function transpose(m: Matrix): Matrix {
  return {
    m11: m.m11,
    m12: m.m21,
    m13: m.m31,
    m21: m.m12,
    m22: m.m22,
    m23: m.m32,
    m31: m.m13,
    m32: m.m23,
    m33: m.m33,
  };
}

function product(left: Matrix, right: Matrix): Matrix {
  const { m11, m12, m13, m21, m22, m23, m31, m32, m33 } = left;
  return {
    m11: m11 * right.m11 + m12 * right.m21 + m13 * right.m31,
    m12: m11 * right.m12 + m12 * right.m22 + m13 * right.m32,
    m13: m11 * right.m13 + m12 * right.m23 + m13 * right.m33,
    m21: m21 * right.m11 + m22 * right.m21 + m23 * right.m31,
    m22: m21 * right.m12 + m22 * right.m22 + m23 * right.m32,
    m23: m21 * right.m13 + m22 * right.m23 + m23 * right.m33,
    m31: m31 * right.m11 + m32 * right.m21 + m33 * right.m31,
    m32: m31 * right.m12 + m32 * right.m22 + m33 * right.m32,
    m33: m31 * right.m13 + m32 * right.m23 + m33 * right.m33,
  };
}

/** The attitude that remains after taking `reference` away: self times the inverse of it. */
export function relativeTo(attitude: Matrix, reference: Matrix): Matrix {
  return product(attitude, transpose(reference));
}

export function euler(m: Matrix): Euler {
  return {
    pitch: Math.asin(Math.max(-1, Math.min(1, m.m23))),
    roll: Math.atan2(-m.m13, m.m33),
    yaw: Math.atan2(-m.m21, m.m22),
  };
}

/** Gravity in device coordinates, in g. */
export function gravity(m: Matrix): Vector {
  return { x: -m.m13, y: -m.m23, z: -m.m33 };
}

/** The rotation of the device within the reference frame, as a unit quaternion. */
export function quaternion(attitude: Matrix): Quaternion {
  const m = transpose(attitude);
  const trace = m.m11 + m.m22 + m.m33;
  if (trace > 0) {
    const s = HALF / Math.sqrt(trace + 1);
    return {
      w: QUARTER / s,
      x: (m.m32 - m.m23) * s,
      y: (m.m13 - m.m31) * s,
      z: (m.m21 - m.m12) * s,
    };
  }
  if (m.m11 > m.m22 && m.m11 > m.m33) {
    const s = DOUBLE * Math.sqrt(1 + m.m11 - m.m22 - m.m33);
    return {
      w: (m.m32 - m.m23) / s,
      x: QUARTER * s,
      y: (m.m12 + m.m21) / s,
      z: (m.m13 + m.m31) / s,
    };
  }
  if (m.m22 > m.m33) {
    const s = DOUBLE * Math.sqrt(1 + m.m22 - m.m11 - m.m33);
    return {
      w: (m.m13 - m.m31) / s,
      x: (m.m12 + m.m21) / s,
      y: QUARTER * s,
      z: (m.m23 + m.m32) / s,
    };
  }
  const s = DOUBLE * Math.sqrt(1 + m.m33 - m.m11 - m.m22);
  return {
    w: (m.m21 - m.m12) / s,
    x: (m.m13 + m.m31) / s,
    y: (m.m23 + m.m32) / s,
    z: QUARTER * s,
  };
}
