import { Component, GL, type GraphicsBridge } from "./host";
import { LightParameter, MaterialParameter, type Light, type Lighting } from "./lighting";
import { encodeValues, type ValueKind } from "./value-encoding";

const Face = { Front: 0x0404, Back: 0x0405 } as const;
const DIRECTION_COMPONENTS = 3;
type Values = readonly number[] | undefined;

function lightValues(light: Light, name: number): Values {
  switch (name) {
    case LightParameter.Ambient:
      return light.ambient;
    case LightParameter.Diffuse:
      return light.diffuse;
    case LightParameter.Specular:
      return light.specular;
    case LightParameter.Position:
      return light.position;
    case LightParameter.SpotDirection:
      return light.spotDirection.slice(0, DIRECTION_COMPONENTS);
    case LightParameter.SpotExponent:
      return [light.spotExponent];
    case LightParameter.SpotCutoff:
      return [light.spotCutoff];
    case LightParameter.ConstantAttenuation:
    case LightParameter.LinearAttenuation:
    case LightParameter.QuadraticAttenuation: {
      const term = light.attenuation[name - LightParameter.ConstantAttenuation];
      return term === undefined ? undefined : [term];
    }
  }
  return undefined;
}

function materialValues(material: Lighting["material"], name: number): Values {
  switch (name) {
    case LightParameter.Ambient:
      return material.ambient;
    case LightParameter.Diffuse:
      return material.diffuse;
    case LightParameter.Specular:
      return material.specular;
    case MaterialParameter.Emission:
      return material.emission;
    case MaterialParameter.Shininess:
      return [material.shininess];
  }
  return undefined;
}

/** glGetLight{f,x}v and glGetMaterial{f,x}v return the stored state unchanged. */
export function installLightQueries(
  bridge: GraphicsBridge,
  current: () => { readonly lighting: Lighting },
): void {
  for (const [suffix, kind] of [
    ["f", "float"],
    ["x", "fixed"],
  ] as const satisfies readonly (readonly [string, ValueKind])[]) {
    bridge.register(`GetLight${suffix}v`, (args) => {
      const light = current().lighting.lights[args(0) - GL.Light0],
        values = light && lightValues(light, args(1));
      if (values) bridge.host.write(args(Component.Z), encodeValues(values, kind));
      else bridge.host.error(GL.InvalidEnum);
    });
    bridge.register(`GetMaterial${suffix}v`, (args) => {
      const face = args(0),
        values =
          face === Face.Front || face === Face.Back
            ? materialValues(current().lighting.material, args(1))
            : undefined;
      if (values) bridge.host.write(args(Component.Z), encodeValues(values, kind));
      else bridge.host.error(GL.InvalidEnum);
    });
  }
}
