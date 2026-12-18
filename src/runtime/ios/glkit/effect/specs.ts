import { FogMode, LightingType, TextureEnvMode } from "../constants";
import { GlEnum } from "../gl-constants";
import { IDENTITY4 } from "../math/matrix";
import type { PropertySpec } from "./properties";

const color = (red: number, green: number, blue: number, alpha: number): number[] => [
  red,
  green,
  blue,
  alpha,
];
const BLACK = color(0, 0, 0, 1);
const WHITE = color(1, 1, 1, 1);
export const SPOT_OFF_DEGREES = 180;
const GRAY_AMBIENT = 0.2;
const GRAY_DIFFUSE = 0.8;

/** Defaults follow the fixed-function OpenGL ES 1.1 state GLKBaseEffect stands in for. */
export const TRANSFORM_SPECS: readonly PropertySpec[] = [
  { name: "modelviewMatrix", kind: "matrix4", initial: IDENTITY4 },
  { name: "projectionMatrix", kind: "matrix4", initial: IDENTITY4 },
];
export const LIGHT_SPECS: readonly PropertySpec[] = [
  { name: "enabled", kind: "byte", initial: 0 },
  { name: "position", kind: "vector4", initial: color(0, 0, 1, 0) },
  { name: "ambientColor", kind: "vector4", initial: BLACK },
  { name: "diffuseColor", kind: "vector4", initial: WHITE },
  { name: "specularColor", kind: "vector4", initial: BLACK },
  { name: "spotDirection", kind: "vector3", initial: [0, 0, -1] },
  { name: "spotExponent", kind: "float", initial: 0 },
  { name: "spotCutoff", kind: "float", initial: SPOT_OFF_DEGREES },
  { name: "constantAttenuation", kind: "float", initial: 1 },
  { name: "linearAttenuation", kind: "float", initial: 0 },
  { name: "quadraticAttenuation", kind: "float", initial: 0 },
  { name: "transform", kind: "retain", initial: 0 },
];
export const MATERIAL_SPECS: readonly PropertySpec[] = [
  {
    name: "ambientColor",
    kind: "vector4",
    initial: color(GRAY_AMBIENT, GRAY_AMBIENT, GRAY_AMBIENT, 1),
  },
  {
    name: "diffuseColor",
    kind: "vector4",
    initial: color(GRAY_DIFFUSE, GRAY_DIFFUSE, GRAY_DIFFUSE, 1),
  },
  { name: "specularColor", kind: "vector4", initial: BLACK },
  { name: "emissiveColor", kind: "vector4", initial: BLACK },
  { name: "shininess", kind: "float", initial: 0 },
];
export const TEXTURE_SPECS: readonly PropertySpec[] = [
  { name: "enabled", kind: "byte", initial: 0 },
  { name: "name", kind: "word", initial: 0 },
  { name: "target", kind: "word", initial: GlEnum.Texture2D },
  { name: "envMode", kind: "word", initial: TextureEnvMode.Modulate },
];
export const FOG_SPECS: readonly PropertySpec[] = [
  { name: "enabled", kind: "byte", initial: 0 },
  { name: "mode", kind: "word", initial: FogMode.Exp },
  { name: "color", kind: "vector4", initial: color(0, 0, 0, 0) },
  { name: "density", kind: "float", initial: 1 },
  { name: "start", kind: "float", initial: 0 },
  { name: "end", kind: "float", initial: 1 },
];
/** The effect's own settings; its property objects are added separately. */
export const EFFECT_SPECS: readonly PropertySpec[] = [
  { name: "lightingType", kind: "word", initial: LightingType.PerVertex },
  { name: "lightModelTwoSided", kind: "byte", initial: 0 },
  { name: "colorMaterialEnabled", kind: "byte", initial: 0 },
  {
    name: "lightModelAmbientColor",
    kind: "vector4",
    initial: color(GRAY_AMBIENT, GRAY_AMBIENT, GRAY_AMBIENT, 1),
  },
  { name: "constantColor", kind: "vector4", initial: WHITE },
  { name: "useConstantColor", kind: "byte", initial: 1 },
  { name: "textureOrder", kind: "copy", initial: 0 },
  { name: "label", kind: "copy", initial: 0 },
  { name: "transform", kind: "retain", initial: 0, readonly: true },
  { name: "light0", kind: "retain", initial: 0, readonly: true },
  { name: "light1", kind: "retain", initial: 0, readonly: true },
  { name: "light2", kind: "retain", initial: 0, readonly: true },
  { name: "material", kind: "retain", initial: 0, readonly: true },
  { name: "fog", kind: "retain", initial: 0, readonly: true },
  { name: "texture2d0", kind: "retain", initial: 0, readonly: true },
  { name: "texture2d1", kind: "retain", initial: 0, readonly: true },
];
