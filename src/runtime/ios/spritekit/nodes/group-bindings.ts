import { SkClass } from "../constants";
import { Properties, type SkHost } from "../host";
import { contentOf, isContent, type EffectContent, type SceneContent } from "./node-state";
import type { NodeStore } from "./store";

/** SKCropNode. */
function installCrops(host: SkHost, store: NodeStore): void {
  host.method(
    SkClass.Crop,
    false,
    "maskNode",
    (self) => contentOf(store.of(self), "crop").mask?.pointer ?? 0,
  );
  host.method(SkClass.Crop, false, "setMaskNode:", async (self, args) => {
    const content = contentOf(store.of(self), "crop"),
      mask = store.optional(args(0)),
      previous = content.mask;
    if (mask?.parent) host.invalid("The mask node must not have a parent");
    if (mask) host.retain(mask.pointer);
    content.mask = mask;
    if (previous) await host.release(previous.pointer);
  });
}

/** SKEffectNode; Core Image brings the filters with it. */
function installEffects(host: SkHost, store: NodeStore): void {
  const properties = new Properties<EffectContent | SceneContent>(host, SkClass.Effect, (self) => {
    const { content } = store.of(self);
    if (isContent(content, "effect") || isContent(content, "scene")) return content;
    return host.invalid("The node is not an SKEffectNode");
  });
  for (const [name, field] of [
    ["shouldEnableEffects", "enabled"],
    ["shouldRasterize", "rasterize"],
    ["shouldCenterFilter", "centerFilter"],
  ] as const)
    properties.flag(
      name,
      (effect) => effect[field],
      (effect, value) => {
        effect[field] = value;
      },
    );
  properties.method("filter", () => 0);
  // Without Core Image there is no filter to set, only nil.
  properties.method("setFilter:", () => undefined);
  properties.integer(
    "blendMode",
    (effect) => effect.blendMode,
    (effect, mode) => {
      effect.blendMode = mode;
    },
  );
}

export function installGroups(host: SkHost, store: NodeStore): void {
  installCrops(host, store);
  installEffects(host, store);
}
