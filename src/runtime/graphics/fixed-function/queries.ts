import { GL, type GraphicsBridge } from "./host";
import { CLIP_PLANE_COUNT } from "./clip-planes";
import { pointQuery } from "./point";
import { extendedParameter, NORMALIZED_PARAMETERS } from "./state-parameters";
import { encodeValues } from "./value-encoding";
import {
  FIXED_TEXTURE_UNITS,
  MODEL_VIEW_STACK_DEPTH,
  PROJECTION_STACK_DEPTH,
  TEXTURE_STACK_DEPTH,
} from "./matrix-stack";
import type { FixedState } from "./state";
const Parameter = {
  MatrixMode: 0x0ba0,
  ModelView: 0x0ba6,
  Projection: 0x0ba7,
  Texture: 0x0ba8,
  ModelViewDepth: 0x0ba3,
  ProjectionDepth: 0x0ba4,
  TextureDepth: 0x0ba5,
  MaxModelViewDepth: 0x0d36,
  MaxProjectionDepth: 0x0d38,
  MaxTextureDepth: 0x0d39,
  MaxTextureUnits: 0x84e2,
  CurrentColor: 0x0b00,
  CurrentNormal: 0x0b02,
  CurrentTextureCoords: 0x0b03,
  MaxClipPlanes: 0x0d32,
  LogicOpMode: 0x0bf0,
  PointSize: 0x0b11,
  ShadeModel: 0x0b54,
  AlphaFunction: 0x0bc1,
  AlphaReference: 0x0bc2,
  ClientActiveTexture: 0x84e1,
} as const;
const INT_MAX = 0x7fffffff;
/** Parameters that OpenGL ES 2.0 split in two; the first half answers for the original. */
const BlendFactor = {
  Destination: 0x0be0,
  Source: 0x0be1,
  DestinationRgb: 0x80c8,
  SourceRgb: 0x80c9,
} as const;
const DRIVER_NAMES: ReadonlyMap<number, number> = new Map([
  [BlendFactor.Destination, BlendFactor.DestinationRgb],
  [BlendFactor.Source, BlendFactor.SourceRgb],
]);
export function fixedParameter(
  state: FixedState,
  name: number,
): number | Float32Array | readonly number[] | undefined {
  switch (name) {
    case Parameter.MatrixMode:
      return state.matrices.mode;
    case Parameter.ModelView:
      return state.matrices.modelView.value;
    case Parameter.Projection:
      return state.matrices.projection.value;
    case Parameter.Texture:
      return state.matrices.texture(state.matrices.textureUnit).value;
    case Parameter.ModelViewDepth:
      return state.matrices.modelView.depth;
    case Parameter.ProjectionDepth:
      return state.matrices.projection.depth;
    case Parameter.TextureDepth:
      return state.matrices.texture(state.matrices.textureUnit).depth;
    case Parameter.MaxModelViewDepth:
      return MODEL_VIEW_STACK_DEPTH;
    case Parameter.MaxProjectionDepth:
      return PROJECTION_STACK_DEPTH;
    case Parameter.MaxTextureDepth:
      return TEXTURE_STACK_DEPTH;
    case Parameter.MaxTextureUnits:
      return FIXED_TEXTURE_UNITS;
    case Parameter.CurrentColor:
      return state.color;
    case Parameter.CurrentNormal:
      return state.normal;
    case Parameter.PointSize:
      return state.point.size;
    case Parameter.CurrentTextureCoords:
      return state.textureCoordinates[state.clientTexture];
    case Parameter.MaxClipPlanes:
      return CLIP_PLANE_COUNT;
    case Parameter.LogicOpMode:
      return state.logicOp;
    case Parameter.ShadeModel:
      return state.shadeModel;
    case Parameter.AlphaFunction:
      return state.alphaFunction;
    case Parameter.AlphaReference:
      return state.alphaReference;
    case Parameter.ClientActiveTexture:
      return GL.Texture0 + state.clientTexture;
  }
  return pointQuery(state.point, name);
}
const FORMATS = [
  ["GetFloatv", "float"],
  ["GetIntegerv", "integer"],
  ["GetBooleanv", "boolean"],
  ["GetFixedv", "fixed"],
] as const;
/** glGet{Float,Integer,Boolean,Fixed}v for the state that WebGL does not have. */
export function installQueries(bridge: GraphicsBridge, current: () => FixedState): void {
  for (const [name, format] of FORMATS)
    bridge.register(name, (args) => {
      const state = current(),
        parameter = args(0),
        source = DRIVER_NAMES.get(parameter);
      if (source !== undefined) return bridge.call(name, [source, args(1)]);
      const value = fixedParameter(state, parameter) ?? extendedParameter(state, parameter);
      if (value === undefined) return bridge.call(name, [parameter, args(1)]);
      let values = typeof value === "number" ? [value] : value;
      // Integer queries map colours and normals to the full int range.
      if (format === "integer" && NORMALIZED_PARAMETERS.has(parameter))
        values = Array.from(values, (component) => component * INT_MAX);
      bridge.host.write(args(1), encodeValues(values, format));
      return undefined;
    });
}
