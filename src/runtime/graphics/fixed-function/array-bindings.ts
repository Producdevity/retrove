import { floatFromBits } from "../../ios/abi/scalars";
import { Attribute } from "./shader";
import { Component, FIXED_SCALE, GL, type GraphicsBridge } from "./host";
import { VERTEX_UNITS } from "./matrix-palette";
import { applyTextureCoordinates } from "./texture-coordinates";
import type { FixedState } from "./state";

const MIN_COORDINATES = 2;
const COLOR_COMPONENTS = 4;
const NORMAL_COMPONENTS = 3;
const BYTE_MAX = 255;
const COORDINATE_TYPES: readonly number[] = [
  GL.Float,
  GL.Fixed,
  GL.Byte,
  GL.Short,
  GL.UnsignedByte,
];
const NUMBER_TYPES: readonly number[] = [GL.Float, GL.Fixed];

/** One of the gl*Pointer calls. */
interface PointerCall {
  readonly name: string;
  readonly attribute: (state: FixedState) => number;
  /** The sizes the first argument may have; a single number means that there is no argument. */
  readonly size: number | readonly [number, number];
  readonly types: readonly number[];
}
const always = (attribute: number) => () => attribute;
const POINTER_CALLS: readonly PointerCall[] = [
  {
    name: "VertexPointer",
    attribute: always(Attribute.Position),
    size: [MIN_COORDINATES, COLOR_COMPONENTS],
    types: COORDINATE_TYPES,
  },
  {
    name: "ColorPointer",
    attribute: always(Attribute.Color),
    size: [COLOR_COMPONENTS, COLOR_COMPONENTS],
    types: COORDINATE_TYPES,
  },
  {
    name: "TexCoordPointer",
    attribute: (state) => Attribute.TextureStart + state.clientTexture,
    size: [MIN_COORDINATES, COLOR_COMPONENTS],
    types: COORDINATE_TYPES,
  },
  {
    name: "NormalPointer",
    attribute: always(Attribute.Normal),
    size: NORMAL_COMPONENTS,
    types: COORDINATE_TYPES,
  },
  {
    name: "PointSizePointerOES",
    attribute: always(Attribute.PointSize),
    size: 1,
    types: NUMBER_TYPES,
  },
  {
    name: "WeightPointerOES",
    attribute: always(Attribute.Weight),
    size: [1, VERTEX_UNITS],
    types: NUMBER_TYPES,
  },
  {
    name: "MatrixIndexPointerOES",
    attribute: always(Attribute.MatrixIndex),
    size: [1, VERTEX_UNITS],
    types: [GL.UnsignedByte],
  },
];

export function arrayAttribute(state: FixedState, name: number): number | undefined {
  switch (name) {
    case GL.VertexArray:
      return Attribute.Position;
    case GL.ColorArray:
      return Attribute.Color;
    case GL.NormalArray:
      return Attribute.Normal;
    case GL.TextureArray:
      return Attribute.TextureStart + state.clientTexture;
    case GL.PointSizeArray:
      return Attribute.PointSize;
    case GL.WeightArray:
      return Attribute.Weight;
    case GL.MatrixIndexArray:
      return Attribute.MatrixIndex;
  }
  return undefined;
}

function installPointers(bridge: GraphicsBridge, current: () => FixedState): void {
  for (const { name, attribute, size, types } of POINTER_CALLS)
    bridge.register(name, (args) => {
      const sized = typeof size !== "number",
        first = Number(sized),
        components = sized ? args(0) : size,
        [least, most] = sized ? size : [size, size],
        type = args(first),
        stride = args(first + 1) | 0,
        pointer = args(first + Component.Z);
      if (stride < 0 || components < least || components > most)
        return bridge.host.error(GL.InvalidValue);
      if (!types.includes(type)) return bridge.host.error(GL.InvalidEnum);
      const state = current(),
        buffer = bridge.host.boundArray();
      state.arrays.set(attribute(state), { size: components, type, stride, pointer, buffer });
    });
}

function installCurrentValues(bridge: GraphicsBridge, current: () => FixedState): void {
  for (const [name, decode] of [
    ["Color4f", floatFromBits],
    ["Color4x", (word: number) => (word | 0) / FIXED_SCALE],
    ["Color4ub", (word: number) => word / BYTE_MAX],
  ] as const)
    bridge.register(name, (args) => {
      const clamp = (index: number) => Math.max(0, Math.min(1, decode(args(index))));
      current().color = [
        clamp(Component.X),
        clamp(Component.Y),
        clamp(Component.Z),
        clamp(Component.W),
      ];
    });
  for (const [suffix, decode] of [
    ["f", floatFromBits],
    ["x", (word: number) => (word | 0) / FIXED_SCALE],
  ] as const) {
    bridge.register("Normal3" + suffix, (args) => {
      current().normal = [decode(args(0)), decode(args(1)), decode(args(Component.Z))];
    });
  }
}

export function installArrays(bridge: GraphicsBridge, current: () => FixedState): void {
  for (const [name, enabled] of [
    ["EnableClientState", true],
    ["DisableClientState", false],
  ] as const)
    bridge.register(name, (args) => {
      const state = current(),
        attribute = arrayAttribute(state, args(0));
      if (attribute === undefined) {
        bridge.host.error(GL.InvalidEnum);
        return;
      }
      if (enabled) state.enabledArrays.add(attribute);
      else state.enabledArrays.delete(attribute);
    });
  // A vertex array object holds the client arrays too.
  for (const name of ["BindVertexArrayOES", "DeleteVertexArraysOES"])
    bridge.register(name, (args) => {
      bridge.call(name, [args(0), args(1)]);
      current().selectArrays(bridge.host.vertexArray());
    });
  installPointers(bridge, current);
  installCurrentValues(bridge, current);
}

/** Leaves only the arrays of `used` enabled, so that a draw reads no memory in vain. */
export function disableOthers(bridge: GraphicsBridge, used: readonly number[]): void {
  for (const index of bridge.host.enabledAttributes())
    if (!used.includes(index)) bridge.call("DisableVertexAttribArray", [index]);
}

/** Points the attributes a draw uses at the guest's arrays or current values. */
export function prepareArrays(
  bridge: GraphicsBridge,
  state: FixedState,
  attributes: readonly number[],
): boolean {
  const saved = bridge.host.boundArray(),
    arrays = attributes.filter((index) => state.enabledArrays.has(index));
  let bound = saved;
  const bind = (buffer: number) => {
    if (buffer !== bound) bridge.call("BindBuffer", [GL.ArrayBuffer, buffer]);
    bound = buffer;
  };
  disableOthers(bridge, arrays);
  try {
    for (const index of arrays) {
      const pointer = state.arrays.get(index);
      if (!pointer) {
        bridge.host.error(GL.InvalidOperation);
        return false;
      }
      bind(pointer.buffer);
      bridge.call("VertexAttribPointer", [
        index,
        pointer.size,
        pointer.type,
        Number(index === Attribute.Color || index === Attribute.Normal),
        pointer.stride,
        pointer.pointer,
      ]);
      if (!bridge.host.enabledAttributes().has(index))
        bridge.call("EnableVertexAttribArray", [index]);
    }
    applyCurrentValues(bridge, state, attributes);
    return true;
  } finally {
    bind(saved);
  }
}

/** Feeds attributes without an array from the current colour, normal and coordinates. */
export function applyCurrentValues(
  bridge: GraphicsBridge,
  state: FixedState,
  attributes: readonly number[],
  arrays: ReadonlySet<number> = state.enabledArrays,
): void {
  const constant = (index: number) => attributes.includes(index) && !arrays.has(index);
  const gl = () => bridge.host.gl();
  if (constant(Attribute.Color)) gl().vertexAttrib4f(Attribute.Color, ...state.color);
  applyTextureCoordinates(gl, state.textureCoordinates, constant);
  if (constant(Attribute.Normal)) gl().vertexAttrib3f(Attribute.Normal, ...state.normal);
}
