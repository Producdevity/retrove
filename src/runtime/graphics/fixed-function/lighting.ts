import { floatFromBits, WORD_BYTES } from "../../ios/abi/scalars";
import { Component, FIXED_SCALE, GL, type GraphicsBridge } from "./host";
import { transform, type Vector4 } from "./matrix";

export const LIGHT_COUNT = 8;
const FRONT_AND_BACK = 0x0408;
export const LightParameter = {
  Ambient: 0x1200,
  Diffuse: 0x1201,
  Specular: 0x1202,
  Position: 0x1203,
  SpotDirection: 0x1204,
  SpotExponent: 0x1205,
  SpotCutoff: 0x1206,
  ConstantAttenuation: 0x1207,
  LinearAttenuation: 0x1208,
  QuadraticAttenuation: 0x1209,
} as const;
export const MaterialParameter = {
  Emission: 0x1600,
  Shininess: 0x1601,
  AmbientAndDiffuse: 0x1602,
} as const;
const ModelParameter = { TwoSide: 0x0b52, Ambient: 0x0b53 } as const;
const VECTOR_COMPONENTS = 4;
const DIRECTION_COMPONENTS = 3;
const MAX_EXPONENT = 128;
const MAX_CUTOFF_DEGREES = 90;
const NO_SPOT_DEGREES = 180;
const BLACK: Vector4 = [0, 0, 0, 1];
const WHITE: Vector4 = [1, 1, 1, 1];
const NO_LIGHT: Vector4 = [0, 0, 0, 0];
const DARK_GRAY = 0.2;
const LIGHT_GRAY = 0.8;
const AMBIENT_MATERIAL: Vector4 = [DARK_GRAY, DARK_GRAY, DARK_GRAY, 1];
const DIFFUSE_MATERIAL: Vector4 = [LIGHT_GRAY, LIGHT_GRAY, LIGHT_GRAY, 1];
const FROM_VIEWER: Vector4 = [0, 0, 1, 0];
const AWAY_FROM_VIEWER: Vector4 = [0, 0, -1, 0];

/** One light. Its position and spot direction are in eye coordinates. */
export class Light {
  ambient = BLACK;
  diffuse: Vector4;
  specular: Vector4;
  position = FROM_VIEWER;
  spotDirection = AWAY_FROM_VIEWER;
  spotExponent = 0;
  spotCutoff: number = NO_SPOT_DEGREES;
  attenuation: [number, number, number] = [1, 0, 0];
  constructor(readonly index: number) {
    this.diffuse = this.specular = index ? NO_LIGHT : WHITE;
  }
}
let created = 0;
/** ES 1.1 light, material and light model state with its specified initial values. */
export class Lighting {
  readonly lights = Array.from({ length: LIGHT_COUNT }, (_, index) => new Light(index));
  readonly material = {
    ambient: AMBIENT_MATERIAL,
    diffuse: DIFFUSE_MATERIAL,
    specular: BLACK,
    emission: BLACK,
    shininess: 0,
  };
  ambient = AMBIENT_MATERIAL;
  twoSided = false;
  /** Tells contexts apart; `revision` counts the calls that may have changed this state. */
  readonly id = created++;
  revision = 0;
}

interface LightingTarget {
  readonly lighting: Lighting;
  readonly matrices: { readonly modelView: { readonly value: Float32Array } };
}
type Values = (index: number) => number;

const vector = (values: Values): Vector4 => [
  values(Component.X),
  values(Component.Y),
  values(Component.Z),
  values(Component.W),
];

/** Sets a light vector. Returns false for a name that is not a vector. */
function setLightVector(
  light: Light,
  name: number,
  values: Values,
  modelView: Float32Array,
): boolean {
  switch (name) {
    case LightParameter.Ambient:
      light.ambient = vector(values);
      return true;
    case LightParameter.Diffuse:
      light.diffuse = vector(values);
      return true;
    case LightParameter.Specular:
      light.specular = vector(values);
      return true;
    case LightParameter.Position:
      light.position = transform(modelView, vector(values));
      return true;
    case LightParameter.SpotDirection: {
      const direction: Vector4 = [values(Component.X), values(Component.Y), values(Component.Z), 0];
      light.spotDirection = transform(modelView, direction);
      return true;
    }
  }
  return false;
}

/** Sets a light number and returns the GL error it raises, or 0. */
function setLightNumber(light: Light, name: number, value: number): number {
  switch (name) {
    case LightParameter.SpotExponent:
      if (value < 0 || value > MAX_EXPONENT) return GL.InvalidValue;
      light.spotExponent = value;
      return 0;
    case LightParameter.SpotCutoff:
      if (value !== NO_SPOT_DEGREES && (value < 0 || value > MAX_CUTOFF_DEGREES))
        return GL.InvalidValue;
      light.spotCutoff = value;
      return 0;
    case LightParameter.ConstantAttenuation:
    case LightParameter.LinearAttenuation:
    case LightParameter.QuadraticAttenuation:
      if (value < 0) return GL.InvalidValue;
      light.attenuation[name - LightParameter.ConstantAttenuation] = value;
      return 0;
  }
  return GL.InvalidEnum;
}

function setMaterialVector(material: Lighting["material"], name: number, values: Values): boolean {
  switch (name) {
    case LightParameter.Ambient:
      material.ambient = vector(values);
      return true;
    case LightParameter.Diffuse:
      material.diffuse = vector(values);
      return true;
    case MaterialParameter.AmbientAndDiffuse:
      material.ambient = material.diffuse = vector(values);
      return true;
    case LightParameter.Specular:
      material.specular = vector(values);
      return true;
    case MaterialParameter.Emission:
      material.emission = vector(values);
      return true;
  }
  return false;
}

function setShininess(material: Lighting["material"], name: number, value: number): number {
  if (name !== MaterialParameter.Shininess) return GL.InvalidEnum;
  if (value < 0 || value > MAX_EXPONENT) return GL.InvalidValue;
  material.shininess = value;
  return 0;
}

const Call = { Target: 0, Name: 1, Value: 2 } as const;
const ModelCall = { Name: 0, Value: 1 } as const;

/** glLight, glMaterial and glLightModel in their {f,x}[v] variants. */
export function installLighting(bridge: GraphicsBridge, current: () => LightingTarget): void {
  const report = (error: number) => {
    if (error) bridge.host.error(error);
  };
  for (const [suffix, number] of [
    ["f", floatFromBits],
    ["x", (bits: number) => (bits | 0) / FIXED_SCALE],
  ] as const) {
    const read = (pointer: number, count: number): Values => {
      const bytes = bridge.host.read(pointer, count * WORD_BYTES);
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      return (index) => number(view.getUint32(index * WORD_BYTES, true));
    };
    const changed = () => {
      const { lighting } = current();
      lighting.revision++;
      return lighting;
    };
    const lightOf = (target: number) => changed().lights[target - GL.Light0];
    bridge.register("Light" + suffix, (args) => {
      const light = lightOf(args(Call.Target));
      report(
        light ? setLightNumber(light, args(Call.Name), number(args(Call.Value))) : GL.InvalidEnum,
      );
    });
    bridge.register(`Light${suffix}v`, (args) => {
      const light = lightOf(args(Call.Target)),
        name = args(Call.Name),
        pointer = args(Call.Value);
      if (!light) return report(GL.InvalidEnum);
      const single = name >= LightParameter.SpotExponent;
      const components =
        name === LightParameter.SpotDirection ? DIRECTION_COMPONENTS : VECTOR_COMPONENTS;
      const values = read(pointer, single ? 1 : components);
      if (single) report(setLightNumber(light, name, values(0)));
      else if (!setLightVector(light, name, values, current().matrices.modelView.value))
        report(GL.InvalidEnum);
    });
    bridge.register("Material" + suffix, (args) => {
      if (args(Call.Target) !== FRONT_AND_BACK) return report(GL.InvalidEnum);
      const { material } = changed();
      report(setShininess(material, args(Call.Name), number(args(Call.Value))));
    });
    bridge.register(`Material${suffix}v`, (args) => {
      const name = args(Call.Name),
        { material } = changed();
      if (args(Call.Target) !== FRONT_AND_BACK) return report(GL.InvalidEnum);
      const single = name === MaterialParameter.Shininess,
        values = read(args(Call.Value), single ? 1 : VECTOR_COMPONENTS);
      if (single) report(setShininess(material, name, values(0)));
      else if (!setMaterialVector(material, name, values)) report(GL.InvalidEnum);
    });
    bridge.register("LightModel" + suffix, (args) => {
      if (args(ModelCall.Name) !== ModelParameter.TwoSide) return report(GL.InvalidEnum);
      current().lighting.twoSided = number(args(ModelCall.Value)) !== 0;
    });
    bridge.register(`LightModel${suffix}v`, (args) => {
      const name = args(ModelCall.Name),
        pointer = args(ModelCall.Value);
      if (name === ModelParameter.Ambient)
        changed().ambient = vector(read(pointer, VECTOR_COMPONENTS));
      else if (name === ModelParameter.TwoSide)
        current().lighting.twoSided = read(pointer, 1)(0) !== 0;
      else report(GL.InvalidEnum);
    });
  }
}
