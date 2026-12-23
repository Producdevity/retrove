import { structureMethod } from "../../uikit/host";
import { GlkClass } from "../constants";
import type { GlkHost } from "../host";
import { returnStructure } from "../math/floats";
import { IDENTITY4, invertAndTranspose, MatrixOrder, upperLeft3 } from "../math/matrix";
import { EffectPrograms } from "./programs";
import { floats, installProperties, type PropertySpec, type PropertyStore } from "./properties";
import {
  EFFECT_SPECS,
  FOG_SPECS,
  LIGHT_SPECS,
  MATERIAL_SPECS,
  TEXTURE_SPECS,
  TRANSFORM_SPECS,
} from "./specs";
import { readState, type EffectStores } from "./state";

const CLASS = GlkClass.BaseEffect;
/** The property objects an effect creates for itself, with their classes. */
const CHILDREN: readonly (readonly [string, string])[] = [
  ["transform", GlkClass.Transform],
  ["light0", GlkClass.Light],
  ["light1", GlkClass.Light],
  ["light2", GlkClass.Light],
  ["material", GlkClass.Material],
  ["fog", GlkClass.Fog],
  ["texture2d0", GlkClass.Texture],
  ["texture2d1", GlkClass.Texture],
];

/** GLKTransform's normal matrix follows from its modelview matrix. */
function installNormalMatrix(host: GlkHost, transform: PropertyStore): void {
  host.structure(
    GlkClass.Transform,
    false,
    "normalMatrix",
    structureMethod((self, _, out) => {
      const modelview = floats(transform.read(self, "modelviewMatrix"));
      const { matrix, invertible } = invertAndTranspose(
        upperLeft3(modelview.length ? modelview : IDENTITY4),
        MatrixOrder.Three,
      );
      returnStructure(host.core.memory, out, invertible ? matrix : upperLeft3(IDENTITY4));
    }),
  );
}
/** Registers a property class whose instances release what they hold when they go. */
function propertyClass(
  host: GlkHost,
  name: string,
  parent: string,
  specs: readonly PropertySpec[],
  cleanup?: (self: number) => Promise<void>,
): PropertyStore {
  host.hostClass(name, parent);
  const store = installProperties(host, name, specs);
  host.method(name, false, "dealloc", async (self) => {
    await cleanup?.(self);
    for (const held of store.discard(self)) await host.release(held);
    host.destroy(self);
  });
  return store;
}
/** What other effects build on. */
export interface BaseEffects {
  readonly host: GlkHost;
  readonly stores: EffectStores;
  readonly programs: (effect: number) => EffectPrograms;
}
/** GLKBaseEffect and the property objects it hands out. */
export function installBaseEffect(host: GlkHost): BaseEffects {
  host.hostClass(GlkClass.EffectProperty, "NSObject");
  const property = (name: string, specs: readonly PropertySpec[]) =>
    propertyClass(host, name, GlkClass.EffectProperty, specs);
  const programs = new Map<number, EffectPrograms>();
  const stores: EffectStores = {
    transform: property(GlkClass.Transform, TRANSFORM_SPECS),
    light: property(GlkClass.Light, LIGHT_SPECS),
    material: property(GlkClass.Material, MATERIAL_SPECS),
    texture: property(GlkClass.Texture, TEXTURE_SPECS),
    fog: property(GlkClass.Fog, FOG_SPECS),
    effect: propertyClass(host, CLASS, "NSObject", EFFECT_SPECS, async (self) => {
      await programs.get(self)?.dispose();
      programs.delete(self);
    }),
  };
  installNormalMatrix(host, stores.transform);
  host.method(CLASS, false, "init", (self) => {
    for (const [name, className] of CHILDREN)
      stores.effect.write(self, name, host.alloc(host.classNamed(className)));
    return self;
  });
  const programsOf = (self: number): EffectPrograms => {
    let own = programs.get(self);
    if (!own) programs.set(self, (own = new EffectPrograms(host)));
    return own;
  };
  host.method(CLASS, false, "prepareToDraw", async (self) => {
    await programsOf(self).prepare(await readState(host, stores, self));
  });
  return { host, stores, programs: programsOf };
}
