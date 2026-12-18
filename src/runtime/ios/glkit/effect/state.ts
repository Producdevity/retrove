import { GlEnum } from "../gl-constants";
import type { GlkHost } from "../host";
import {
  IDENTITY3,
  IDENTITY4,
  invertAndTranspose,
  MatrixOrder,
  transformPoint,
  upperLeft3,
} from "../math/matrix";
import { floats, scalar, type PropertyStore } from "./properties";

export interface EffectStores {
  readonly effect: PropertyStore;
  readonly transform: PropertyStore;
  readonly light: PropertyStore;
  readonly material: PropertyStore;
  readonly texture: PropertyStore;
  readonly fog: PropertyStore;
}
export interface LightState {
  readonly index: number;
  readonly position: readonly number[];
  readonly ambient: readonly number[];
  readonly diffuse: readonly number[];
  readonly specular: readonly number[];
  readonly spotDirection: readonly number[];
  readonly spotExponent: number;
  readonly spotCutoff: number;
  readonly attenuation: readonly number[];
}
export interface TextureState {
  /** 0 or 1: the texture-coordinate attribute and sampler it uses. */
  readonly unit: number;
  readonly name: number;
  readonly envMode: number;
}
export interface FogState {
  readonly mode: number;
  readonly color: readonly number[];
  readonly density: number;
  readonly start: number;
  readonly end: number;
}
export interface EffectState {
  readonly modelview: readonly number[];
  readonly projection: readonly number[];
  readonly normalMatrix: readonly number[];
  readonly lights: readonly LightState[];
  readonly material: Readonly<
    Record<"ambient" | "diffuse" | "specular" | "emissive", readonly number[]>
  > & {
    readonly shininess: number;
  };
  readonly fog: FogState | undefined;
  /** Enabled 2D textures in the order they are applied. */
  readonly textures: readonly TextureState[];
  readonly perPixel: boolean;
  readonly twoSided: boolean;
  readonly colorMaterial: boolean;
  readonly modelAmbient: readonly number[];
  readonly constantColor: readonly number[];
  readonly useConstantColor: boolean;
}
const TEXTURE_UNITS = 2;
const LIGHT_PROPERTIES = ["light0", "light1", "light2"] as const;
const TEXTURE_PROPERTIES = ["texture2d0", "texture2d1"] as const;
const DIRECTION_W = 0;

const matrixOf = (store: PropertyStore, object: number, name: string): readonly number[] => {
  const value = floats(store.read(object, name));
  return value.length ? value : IDENTITY4;
};
const readLights = (stores: EffectStores, effectObject: number): LightState[] => {
  const { effect, transform, light } = stores;
  const lights: LightState[] = [];
  LIGHT_PROPERTIES.forEach((name, index) => {
    const object = scalar(effect.read(effectObject, name));
    if (!scalar(light.read(object, "enabled"))) return;
    const moved = scalar(light.read(object, "transform"));
    const eye = moved ? matrixOf(transform, moved, "modelviewMatrix") : IDENTITY4;
    lights.push({
      index,
      position: transformPoint(eye, floats(light.read(object, "position"))),
      ambient: floats(light.read(object, "ambientColor")),
      diffuse: floats(light.read(object, "diffuseColor")),
      specular: floats(light.read(object, "specularColor")),
      spotDirection: transformPoint(eye, [
        ...floats(light.read(object, "spotDirection")),
        DIRECTION_W,
      ]).slice(0, MatrixOrder.Three),
      spotExponent: scalar(light.read(object, "spotExponent")),
      spotCutoff: scalar(light.read(object, "spotCutoff")),
      attenuation: [
        scalar(light.read(object, "constantAttenuation")),
        scalar(light.read(object, "linearAttenuation")),
        scalar(light.read(object, "quadraticAttenuation")),
      ],
    });
  });
  return lights;
};
const readMaterial = (store: PropertyStore, object: number): EffectState["material"] => ({
  ambient: floats(store.read(object, "ambientColor")),
  diffuse: floats(store.read(object, "diffuseColor")),
  specular: floats(store.read(object, "specularColor")),
  emissive: floats(store.read(object, "emissiveColor")),
  shininess: scalar(store.read(object, "shininess")),
});
const readFog = (store: PropertyStore, object: number): FogState | undefined =>
  scalar(store.read(object, "enabled"))
    ? {
        mode: scalar(store.read(object, "mode")),
        color: floats(store.read(object, "color")),
        density: scalar(store.read(object, "density")),
        start: scalar(store.read(object, "start")),
        end: scalar(store.read(object, "end")),
      }
    : undefined;
async function readTextures(
  host: GlkHost,
  stores: EffectStores,
  self: number,
): Promise<TextureState[]> {
  const { effect, texture } = stores;
  const objects = TEXTURE_PROPERTIES.map((name) => scalar(effect.read(self, name)));
  const order = await textureOrder(host, scalar(effect.read(self, "textureOrder")), objects);
  return order.flatMap((unit) => {
    const object = objects[unit] ?? 0;
    const enabled =
      scalar(texture.read(object, "enabled")) &&
      scalar(texture.read(object, "target")) === GlEnum.Texture2D;
    return enabled
      ? [
          {
            unit,
            name: scalar(texture.read(object, "name")),
            envMode: scalar(texture.read(object, "envMode")),
          },
        ]
      : [];
  });
}
/** What the effect draws with right now, read from its property objects. */
export async function readState(
  host: GlkHost,
  stores: EffectStores,
  self: number,
): Promise<EffectState> {
  const { effect, transform, material, fog } = stores;
  const property = (name: string) => scalar(effect.read(self, name));
  const modelview = matrixOf(transform, property("transform"), "modelviewMatrix");
  return {
    modelview,
    projection: matrixOf(transform, property("transform"), "projectionMatrix"),
    normalMatrix: normalMatrix(modelview),
    lights: readLights(stores, self),
    material: readMaterial(material, property("material")),
    fog: readFog(fog, property("fog")),
    textures: await readTextures(host, stores, self),
    perPixel: property("lightingType") === 1,
    twoSided: Boolean(property("lightModelTwoSided")),
    colorMaterial: Boolean(property("colorMaterialEnabled")),
    modelAmbient: floats(effect.read(self, "lightModelAmbientColor")),
    constantColor: floats(effect.read(self, "constantColor")),
    useConstantColor: Boolean(property("useConstantColor")),
  };
}
/** The units named by `textureOrder`, or both in order when it is nil. */
async function textureOrder(
  host: GlkHost,
  array: number,
  objects: readonly number[],
): Promise<number[]> {
  if (!array) return Array.from({ length: TEXTURE_UNITS }, (_, unit) => unit);
  const count = await host.object(array, "count");
  const order: number[] = [];
  for (let index = 0; index < count; index++) {
    const unit = objects.indexOf(await host.object(array, "objectAtIndex:", [index]));
    if (unit >= 0) order.push(unit);
  }
  return order;
}
const normalMatrix = (modelview: readonly number[]): number[] => {
  const { matrix, invertible } = invertAndTranspose(upperLeft3(modelview), MatrixOrder.Three);
  return invertible ? matrix : [...IDENTITY3];
};
