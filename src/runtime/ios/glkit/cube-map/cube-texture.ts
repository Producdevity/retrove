import { GlkClass } from "../constants";
import type { BaseEffects } from "../effect/base-effect";
import { GlEnum } from "../gl-constants";

/** A texture property that takes a cube map; enabled, as GLKit makes it. */
export function newCubeMap({ host, stores }: Pick<BaseEffects, "host" | "stores">): number {
  const texture = host.alloc(host.classNamed(GlkClass.Texture));
  stores.texture.write(texture, "target", GlEnum.TextureCubeMap);
  stores.texture.write(texture, "enabled", 1);
  return texture;
}
