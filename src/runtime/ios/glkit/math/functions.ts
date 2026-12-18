import { floatBits, floatFromBits } from "../../abi/scalars";
import { geometryText } from "../../foundation/archives/geometry-coding";
import type { GuestAccess } from "../../objc/guest-access";
import { Argument, type GuestArguments } from "../../objc/host";
import type { StandardHost } from "../../objc/core";
import {
  FloatCount,
  ViewportInts,
  readFloats,
  readMemoryFloats,
  returnStructure,
  writeFloats,
} from "./floats";
import { MatrixOrder, invert, invertAndTranspose, type Inverse } from "./matrix";
import { MatrixStack } from "./matrix-stack";
import { project, unproject, type Viewport } from "./project";
import * as quaternions from "./quaternion";
import { GlkStringLayout } from "./strings";

export type GlkFunctions = Record<string, (args: GuestArguments) => number>;
export type GlkMathHost = Pick<
  StandardHost,
  "hostClass" | "method" | "alloc" | "destroy" | "string"
> & { readonly memory: GuestAccess };

const MATRIX_STACK_CLASS = "GLKMatrixStack";
/** The argument after a structure result's destination pointer. */
const AFTER_DESTINATION = 1;
const FLAG_TRUE = 1;
const FLAG_FALSE = 0;
const PAIR = 2;
/** Beside the CoreFoundation and Quartz id ranges. */
const MATRIX_STACK_TYPE_ID = 0x4c47;
/** Argument indices of x, y and z after a leading vector or scalar word. */
const COMPONENT_ARGUMENT = { X: 1, Y: 2, Z: 3 } as const;

function writeFlag(memory: GuestAccess, address: number, value: boolean): void {
  if (address) memory.writeBytes(address, Uint8Array.of(value ? FLAG_TRUE : FLAG_FALSE));
}
const inversion =
  (memory: GuestAccess, order: number, compute: (m: number[], order: number) => Inverse) =>
  (a: GuestArguments): number => {
    const count = order * order;
    const { matrix, invertible } = compute(readFloats(a, AFTER_DESTINATION, count), order);
    writeFlag(memory, a(AFTER_DESTINATION + count), invertible);
    return returnStructure(memory, a(0), matrix);
  };
function readViewport(memory: GuestAccess, address: number): Viewport {
  const [x = 0, y = 0, width = 0, height = 0] = Array.from(
    { length: ViewportInts },
    (_, index) => memory.read(address + index * Int32Array.BYTES_PER_ELEMENT) | 0,
  );
  return [x, y, width, height];
}
function projectionFunctions(memory: GuestAccess): GlkFunctions {
  const vector = FloatCount.Vector3,
    matrix = FloatCount.Matrix4;
  const model = AFTER_DESTINATION + vector,
    projection = model + matrix,
    viewport = projection + matrix;
  const point = (a: GuestArguments): [number, number, number] => {
    const [x = 0, y = 0, z = 0] = readFloats(a, AFTER_DESTINATION, vector);
    return [x, y, z];
  };
  return {
    _GLKMathProject: (a) =>
      returnStructure(
        memory,
        a(0),
        project(
          point(a),
          readFloats(a, model, matrix),
          readFloats(a, projection, matrix),
          readViewport(memory, a(viewport)),
        ),
      ),
    _GLKMathUnproject: (a) => {
      const result = unproject(
        point(a),
        readFloats(a, model, matrix),
        readFloats(a, projection, matrix),
        readViewport(memory, a(viewport)),
      );
      writeFlag(memory, a(viewport + 1), result.success);
      return returnStructure(memory, a(0), result.point);
    },
  };
}
function readQuaternion(a: GuestArguments, first: number): quaternions.Quaternion {
  const [x = 0, y = 0, z = 0, w = 1] = readFloats(a, first, FloatCount.Quaternion);
  return [x, y, z, w];
}
function quaternionFunctions(memory: GuestAccess): GlkFunctions {
  const rotateArray = (width: number) => (a: GuestArguments) => {
    const rotation = readQuaternion(a, 0),
      base = a(FloatCount.Quaternion),
      count = a(FloatCount.Quaternion + 1);
    for (let index = 0; index < count; index++) {
      const address = base + index * width * Float32Array.BYTES_PER_ELEMENT;
      const [x = 0, y = 0, z = 0, w = 0] = readMemoryFloats(memory, address, width);
      const [rx, ry, rz] = quaternions.rotate(rotation, x, y, z);
      writeFloats(memory, address, width === FloatCount.Vector4 ? [rx, ry, rz, w] : [rx, ry, rz]);
    }
    return 0;
  };
  return {
    _GLKQuaternionAngle: (a) => floatBits(quaternions.angle(readQuaternion(a, 0))),
    _GLKQuaternionAxis: (a) =>
      returnStructure(memory, a(0), quaternions.axis(readQuaternion(a, AFTER_DESTINATION))),
    _GLKQuaternionMakeWithMatrix3: (a) =>
      returnStructure(
        memory,
        a(0),
        quaternions.fromMatrix(
          readFloats(a, AFTER_DESTINATION, FloatCount.Matrix3),
          MatrixOrder.Three,
        ),
      ),
    _GLKQuaternionMakeWithMatrix4: (a) =>
      returnStructure(
        memory,
        a(0),
        quaternions.fromMatrix(
          readFloats(a, AFTER_DESTINATION, FloatCount.Matrix4),
          MatrixOrder.Four,
        ),
      ),
    _GLKQuaternionSlerp: (a) =>
      returnStructure(
        memory,
        a(0),
        quaternions.slerp(
          readQuaternion(a, AFTER_DESTINATION),
          readQuaternion(a, AFTER_DESTINATION + FloatCount.Quaternion),
          floatFromBits(a(AFTER_DESTINATION + FloatCount.Quaternion * PAIR)),
        ),
      ),
    _GLKQuaternionRotateVector3Array: rotateArray(FloatCount.Vector3),
    _GLKQuaternionRotateVector4Array: rotateArray(FloatCount.Vector4),
  };
}
function stringFunctions(host: GlkMathHost): GlkFunctions {
  const named = (
    name: string,
    count: number,
    layout: (values: readonly string[]) => string,
  ): GlkFunctions => ({
    [`_NSStringFromGLK${name}`]: (a) => host.string(geometryText(readFloats(a, 0, count), layout)),
  });
  return {
    ...named("Matrix2", FloatCount.Matrix2, GlkStringLayout.Matrix2),
    ...named("Matrix3", FloatCount.Matrix3, GlkStringLayout.Matrix3),
    ...named("Matrix4", FloatCount.Matrix4, GlkStringLayout.Matrix4),
    ...named("Vector2", FloatCount.Vector2, GlkStringLayout.Vector),
    ...named("Vector3", FloatCount.Vector3, GlkStringLayout.Vector),
    ...named("Vector4", FloatCount.Vector4, GlkStringLayout.Vector),
    ...named("Quaternion", FloatCount.Quaternion, GlkStringLayout.Vector),
  };
}
const stackGetters = {
  _GLKMatrixStackGetMatrix3: (target) => target.matrix3(),
  _GLKMatrixStackGetMatrix2: (target) => target.matrix2(),
  _GLKMatrixStackGetMatrix4Inverse: (target) => target.inverse4(),
  _GLKMatrixStackGetMatrix4InverseTranspose: (target) => target.inverseTranspose4(),
  _GLKMatrixStackGetMatrix3Inverse: (target) => target.inverse3(),
  _GLKMatrixStackGetMatrix3InverseTranspose: (target) => target.inverseTranspose3(),
} satisfies Record<string, (target: MatrixStack) => number[]>;
const getters = (
  read: (getter: (target: MatrixStack) => number[]) => GlkFunctions[string],
): GlkFunctions =>
  Object.fromEntries(Object.entries(stackGetters).map(([name, getter]) => [name, read(getter)]));
function stackFunctions(host: GlkMathHost): GlkFunctions {
  const { memory } = host;
  const cls = host.hostClass(MATRIX_STACK_CLASS, "NSObject");
  const stacks = new Map<number, MatrixStack>();
  host.method(MATRIX_STACK_CLASS, false, "dealloc", (self) => {
    stacks.delete(self);
    host.destroy(self);
  });
  const stack = (pointer: number): MatrixStack => {
    const found = stacks.get(pointer);
    if (!found) throw new TypeError("Not a GLKMatrixStackRef");
    return found;
  };
  const operate =
    (apply: (target: MatrixStack, a: GuestArguments) => void) => (a: GuestArguments) => {
      apply(stack(a(0)), a);
      return 0;
    };
  const read = (getter: (target: MatrixStack) => number[]) => (a: GuestArguments) =>
    returnStructure(memory, a(0), getter(stack(a(AFTER_DESTINATION))));
  const component = (a: GuestArguments, index: number) => floatFromBits(a(index));
  const vector3 = (a: GuestArguments): [number, number, number] => [
    component(a, COMPONENT_ARGUMENT.X),
    component(a, COMPONENT_ARGUMENT.Y),
    component(a, COMPONENT_ARGUMENT.Z),
  ];
  const translate = operate((target, a) => target.translate(...vector3(a)));
  const scale = operate((target, a) => target.scale(...vector3(a)));
  const rotate = operate((target, a) =>
    target.rotate(
      component(a, Argument.Second),
      component(a, Argument.Third),
      component(a, Argument.Fourth),
      component(a, Argument.Fifth),
    ),
  );
  return {
    _GLKMatrixStackCreate: () => {
      const pointer = host.alloc(cls);
      stacks.set(pointer, new MatrixStack());
      return pointer;
    },
    _GLKMatrixStackPush: operate((target) => target.push()),
    _GLKMatrixStackPop: operate((target) => target.pop()),
    _GLKMatrixStackSize: (a) => stack(a(0)).size,
    _GLKMatrixStackLoadMatrix4: operate((target, a) =>
      target.load(readFloats(a, AFTER_DESTINATION, FloatCount.Matrix4)),
    ),
    _GLKMatrixStackMultiplyMatrix4: operate((target, a) =>
      target.multiply(readFloats(a, AFTER_DESTINATION, FloatCount.Matrix4)),
    ),
    _GLKMatrixStackMultiplyMatrixStack: operate((target, a) =>
      target.multiply(stack(a(AFTER_DESTINATION)).current),
    ),
    _GLKMatrixStackGetMatrix4: read((target) => [...target.current]),
    ...getters(read),
    _GLKMatrixStackTranslate: translate,
    _GLKMatrixStackTranslateWithVector3: translate,
    _GLKMatrixStackTranslateWithVector4: translate,
    _GLKMatrixStackScale: scale,
    _GLKMatrixStackScaleWithVector3: scale,
    _GLKMatrixStackScaleWithVector4: scale,
    _GLKMatrixStackRotate: rotate,
    _GLKMatrixStackRotateWithVector3: rotate,
    _GLKMatrixStackRotateWithVector4: rotate,
    _GLKMatrixStackRotateX: operate((target, a) =>
      target.rotate(component(a, Argument.Second), 1, 0, 0),
    ),
    _GLKMatrixStackRotateY: operate((target, a) =>
      target.rotate(component(a, Argument.Second), 0, 1, 0),
    ),
    _GLKMatrixStackRotateZ: operate((target, a) =>
      target.rotate(component(a, Argument.Second), 0, 0, 1),
    ),
    _GLKMatrixStackGetTypeID: () => MATRIX_STACK_TYPE_ID,
  };
}
/** The exported, non-inline functions of GLKMathTypes, GLKMatrix*, GLKQuaternion and GLKMatrixStack. */
export function glkitMathFunctions(host: GlkMathHost): GlkFunctions {
  const { memory } = host;
  return {
    _GLKMatrix3Invert: inversion(memory, MatrixOrder.Three, invert),
    _GLKMatrix3InvertAndTranspose: inversion(memory, MatrixOrder.Three, invertAndTranspose),
    _GLKMatrix4Invert: inversion(memory, MatrixOrder.Four, invert),
    _GLKMatrix4InvertAndTranspose: inversion(memory, MatrixOrder.Four, invertAndTranspose),
    ...projectionFunctions(memory),
    ...quaternionFunctions(memory),
    ...stringFunctions(host),
    ...stackFunctions(host),
  };
}
