import { Argument } from "../../objc/host";
import { doubleFromBits, floatBits } from "../../abi/scalars";
import { callImplementation } from "../../objc/registrars";
import { SkClass } from "../../spritekit/constants";
import type { SpriteKitParts } from "../../spritekit/install";
import { Key } from "../effects/inputs";
import { areaOf } from "../image/area";
import { pixelPicture } from "../image/sources";
import type { Filters } from "../objects/filters";
import type { CoreImage } from "../objects/host";
import { EffectFilters } from "./effect-filters";
import { FilterRunner, pictureOf, pixelsOf } from "./filter-runner";
import { textureShot } from "./texture-shot";

function installEffects(
  ci: CoreImage,
  parts: SpriteKitParts,
  runner: FilterRunner,
  settings: Filters,
): void {
  const { host } = ci,
    effects = new EffectFilters(runner, settings, parts),
    { filters } = effects;
  const replace = async (self: number, filter: number) => {
    const old = filters.get(self);
    if (filter) filters.set(self, host.retain(filter));
    else filters.delete(self);
    if (old) await host.release(old);
    effects.drop(parts.store.of(self));
  };
  host.method(SkClass.Effect, false, "filter", (self) => filters.get(self) ?? 0);
  host.method(SkClass.Effect, false, "setFilter:", (self, args) =>
    replace(self, args(Argument.First)),
  );
  const copyNode = host.core.registry.lookup(host.classNamed(SkClass.Node), "copyWithZone:");
  host.method(SkClass.Effect, false, "copyWithZone:", async (self, args) => {
    const copy = Number(await callImplementation(copyNode, self, args)),
      filter = filters.get(self);
    if (filter && copy) {
      const own = await host.object(filter, "copy");
      await replace(copy, own);
      await host.release(own);
    }
    return copy;
  });
  host.method(SkClass.Effect, false, "dealloc", async (self) => {
    if (filters.has(self)) await replace(self, 0);
    await host.deallocAs(SkClass.Node, self);
  });
  host.core.late.bindings.filterNodes = async (roots, surface, extent) => {
    if (filters.size) for (const root of roots) await effects.apply(root, surface, extent);
  };
}

/** What SpriteKit does with Core Image: filtered nodes, textures and transitions. */
export function installSpriteFilters(ci: CoreImage, filters: Filters): void {
  const { host } = ci,
    parts = host.core.late.bindings.spriteKit,
    runner = new FilterRunner(ci);
  if (!parts) return;
  installEffects(ci, parts, runner, filters);
  host.method(SkClass.Texture, false, "textureByApplyingCIFilter:", async (self, args) => {
    const image = await parts.textures.load(parts.textures.of(self)),
      shot = textureShot(image, await image.pixels.load()),
      picture = pixelPicture(shot, image.pixels.premultiplied),
      raster = await runner.run(args(Argument.First), [[Key.Image, picture]]);
    return raster ? parts.maker.of(pixelsOf(raster), shot.width / image.width) : 0;
  });
  const number = (value: number) =>
    host.object(host.classNamed("NSNumber"), "numberWithFloat:", [floatBits(value)]);
  host.method(SkClass.Transition, true, "transitionWithCIFilter:duration:", (_cls, args) => {
    const filter = args(Argument.First);
    return parts.transitions.make({
      kind: "filter",
      duration: doubleFromBits(args(Argument.Second), args(Argument.Third)),
      filter: host.retain(filter),
      async blend(from, to, progress) {
        const [source, target] = [pictureOf(from), pictureOf(to)];
        if (!source || !target) return undefined;
        await runner.set(filter, Key.Time, await number(progress));
        const raster = await runner.run(filter, [
          [Key.Image, source],
          [Key.Target, target],
        ]);
        return raster && pixelsOf({ ...raster, area: areaOf(0, 0, raster.width, raster.height) });
      },
    });
  });
}
