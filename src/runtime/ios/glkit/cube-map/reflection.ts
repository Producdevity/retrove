import { TextureEnvMode } from "../constants";
import type { BaseEffects } from "../effect/base-effect";
import type { Features } from "../effect/features";
import type { EffectExtension } from "../effect/programs";
import { floats, installProperties, scalar } from "../effect/properties";
import { ENVIRONMENT } from "../effect/shader";
import { readState } from "../effect/state";
import { GlEnum } from "../gl-constants";
import { IDENTITY3 } from "../math/matrix";
import { newCubeMap } from "./cube-texture";

const CLASS = "GLKReflectionMapEffect";
const BASE = "GLKBaseEffect";
/** The unit after the two of the base effect's own textures. */
const TEXTURE_UNIT = 2;
const MAIN = "void main() {";
const FOG_START = "  float depth";
const COLOR_WRITE = "  gl_FragColor = color;";

/** Adds to the vertex program the direction in which the eye sees the map reflected. */
export function reflectionVertex(source: readonly string[], { lights, fog }: Features): string[] {
  const lit = lights.length > 0,
    declared = [
      ...(lit ? [] : ["attribute vec3 a_normal;", "uniform mat3 u_normalMatrix;"]),
      ...(lit || fog !== undefined ? [] : ["uniform mat4 u_modelview;"]),
      "uniform mat3 u_reflectionMatrix;",
      "varying vec3 v_reflection;",
    ];
  return [
    ...source.slice(0, -1).flatMap((line) => (line === MAIN ? [...declared, line] : [line])),
    "  vec3 reflectionEye = (u_modelview * a_position).xyz;",
    "  vec3 reflectionNormal = normalize(u_normalMatrix * a_normal);",
    "  v_reflection = u_reflectionMatrix * reflect(reflectionEye, reflectionNormal);",
    "}",
  ];
}
/** Applies the reflected color where the textures end and the fog begins. */
export function reflectionFragment(source: readonly string[], mode: number): string[] {
  const apply = ENVIRONMENT[mode] ?? ENVIRONMENT[TextureEnvMode.Modulate];
  const fog = source.findIndex((line) => line.startsWith(FOG_START)),
    at = fog < 0 ? source.indexOf(COLOR_WRITE) : fog;
  return [
    ...source
      .slice(0, at)
      .flatMap((line) =>
        line === MAIN
          ? ["varying vec3 v_reflection;", "uniform samplerCube u_reflectionMap;", line]
          : [line],
      ),
    "  vec4 reflected = textureCube(u_reflectionMap, v_reflection);",
    apply?.("reflected") ?? "",
    ...source.slice(at),
  ];
}

/** GLKReflectionMapEffect: the base effect with a cube map reflected by the surface. */
export function installReflectionMap({ host, stores, programs }: BaseEffects): void {
  host.hostClass(CLASS, BASE);
  const store = installProperties(host, CLASS, [
    { name: "matrix", kind: "matrix3", initial: IDENTITY3 },
    { name: "textureCubeMap", kind: "retain", initial: 0, readonly: true },
  ]);
  const cubeMap = (self: number): number => {
    let texture = scalar(store.read(self, "textureCubeMap"));
    if (!texture) {
      texture = newCubeMap({ host, stores });
      store.write(self, "textureCubeMap", texture);
    }
    return texture;
  };
  host.method(CLASS, false, "textureCubeMap", cubeMap);
  const extension = (self: number): EffectExtension | undefined => {
    const texture = cubeMap(self),
      name = scalar(stores.texture.read(texture, "name")),
      mode = scalar(stores.texture.read(texture, "envMode"));
    if (!name || !scalar(stores.texture.read(texture, "enabled"))) return undefined;
    return {
      key: `reflection ${mode} `,
      vertex: reflectionVertex,
      fragment: (source) => reflectionFragment(source, mode),
      uniforms: async (put, location) => {
        const { gl } = host;
        await put("u_reflectionMatrix", floats(store.read(self, "matrix")));
        await gl.call("ActiveTexture", GlEnum.Texture0 + TEXTURE_UNIT);
        await gl.call("BindTexture", GlEnum.TextureCubeMap, name);
        const sampler = await location("u_reflectionMap");
        if (sampler >= 0) await gl.call("Uniform1i", sampler, TEXTURE_UNIT);
        await gl.call("ActiveTexture", GlEnum.Texture0);
      },
    };
  };
  host.method(CLASS, false, "prepareToDraw", async (self) => {
    await programs(self).prepare(await readState(host, stores, self), extension(self));
  });
  host.method(CLASS, false, "dealloc", async (self) => {
    for (const held of store.discard(self)) await host.release(held);
    await host.deallocAs(BASE, self);
  });
}
