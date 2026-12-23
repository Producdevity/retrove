import { Accessors } from "../accessors";
import { CdClass, Key, ROOT_CLASS } from "../constants";
import { inconsistent, invalid, type CdHost } from "../host";
import { Argument } from "../../objc/host";
import { mergeModels } from "./copies";
import { adoptEntities } from "./entity-bindings";
import { entityHash, fitsHash, modelFit } from "./hashes";
import type { ModelFiles } from "./loading";
import type { ModelObjects } from "./objects";
import { entitiesOf, propertiesChanged } from "./structure";
import { newModel, type EntityState, type ModelState } from "./state";

const { Model } = CdClass;

/** The entity hashes in a store's metadata dictionary. */
export function storedHashes(host: CdHost, metadata: number): Map<string, Uint8Array> | undefined {
  const pair = metadata
    ? host.entries(metadata).find(([key]) => host.text(key) === Key.VersionHashes)
    : undefined;
  return (
    pair &&
    new Map(host.entries(pair[1]).map(([name, hash]) => [host.text(name), host.bytes(hash)]))
  );
}
export function installModels(objects: ModelObjects, files: ModelFiles): void {
  const { host, models } = objects;
  host.core.registry.hostClass(Model, ROOT_CLASS);
  host.method(Model, false, "init", (self) => {
    models.set(self, { ...newModel(), pointer: self });
    return self;
  });
  host.method(Model, false, "initWithContentsOfURL:", async (self, args) => {
    const url = args(Argument.First),
      path = url ? await host.object(url, "path") : 0,
      state = path ? await files.load(host.text(path)) : undefined;
    if (!state) {
      host.core.ownership.destroy(self);
      return 0;
    }
    state.pointer = self;
    models.set(self, state);
    return self;
  });
  installContents(objects);
  installTemplates(objects);
  installCompatibility(objects);
  installMerging(objects, files);
  installLifetime(objects);
}
const requireMutable = (state: ModelState): void => {
  if (state.frozen) throw inconsistent("Can't modify an immutable model.");
};
function installContents(objects: ModelObjects): void {
  const { host, models } = objects;
  const own = new Accessors<ModelState>(host, Model, (self) => models.of(self), requireMutable);
  const listed = (entities: readonly EntityState[]) =>
    host.array(entities.map((entity) => objects.entity(entity)));
  own.word(
    "entities",
    (state) => listed(entitiesOf(state)),
    async (state, list) => {
      const next = adoptEntities(objects, host.items(list)),
        old = [...state.entities.values()];
      for (const entity of next) {
        if (entity.model && entity.model !== state)
          throw invalid(`Entity '${entity.name}' already belongs to a model`);
        host.retain(objects.entity(entity));
      }
      for (const entity of old) entity.model = undefined;
      state.entities.clear();
      for (const entity of next) {
        entity.model = state;
        state.entities.set(entity.name, entity);
        propertiesChanged(entity);
      }
      for (const entity of old) if (entity.pointer) await host.release(entity.pointer);
    },
  );
  own.word("entitiesByName", (state) =>
    host.dictionary([...state.entities].map(([name, entity]) => [name, objects.entity(entity)])),
  );
  own.word("configurations", (state) => host.property([...state.configurations.keys()]));
  host.method(Model, false, "entitiesForConfiguration:", (self, args) => {
    const state = models.of(self),
      name = host.textOrNil(args(Argument.First));
    if (name !== undefined && !state.configurations.has(name)) return 0;
    return listed(entitiesOf(state, name));
  });
  host.method(Model, false, "setEntities:forConfiguration:", (self, args) => {
    const state = models.of(self);
    requireMutable(state);
    state.configurations.set(
      host.text(args(Argument.Second)),
      host.items(args(Argument.First)).map((pointer) => {
        const entity = objects.entities.of(pointer);
        if (entity.model !== state)
          throw invalid(`Entity '${entity.name}' is not part of the model`);
        return entity;
      }),
    );
  });
  own.held("versionIdentifiers", "identifiers", (state) => state, true);
  host.method(
    Model,
    false,
    "versionIdentifiers",
    (self) => models.of(self).identifiers || host.set([]),
  );
  const names = new Accessors<ModelState>(host, Model, (self) => models.of(self));
  names.held("localizationDictionary", "localization", (state) => state, true);
}
function installTemplates(objects: ModelObjects): void {
  const { host, models, requests } = objects;
  const template = (self: number, name: number): number =>
    models.of(self).templates.get(host.text(name)) ?? 0;
  host.method(Model, false, "fetchRequestTemplateForName:", (self, args) =>
    template(self, args(Argument.First)),
  );
  host.method(Model, false, "fetchRequestTemplatesByName", (self) =>
    host.dictionary(models.of(self).templates),
  );
  host.method(Model, false, "setFetchRequestTemplate:forName:", async (self, args) => {
    const state = models.of(self),
      name = host.text(args(Argument.Second));
    requireMutable(state);
    const old = state.templates.get(name) ?? 0;
    if (args(Argument.First))
      state.templates.set(name, await host.object(args(Argument.First), "copy"));
    else state.templates.delete(name);
    if (old) await host.release(old);
  });
  host.method(
    Model,
    false,
    "fetchRequestFromTemplateWithName:substitutionVariables:",
    async (self, args) => {
      const found = template(self, args(Argument.First));
      if (!found) return 0;
      const copy = host.autorelease(await host.object(found, "copy")),
        state = requests.of(copy);
      if (state.predicate) {
        const bound = await host.object(state.predicate, "predicateWithSubstitutionVariables:", [
          args(Argument.Second) || host.dictionary([]),
        ]);
        const old = state.predicate;
        state.predicate = host.retain(bound);
        await host.release(old);
      }
      return copy;
    },
  );
}
function installCompatibility(objects: ModelObjects): void {
  const { host, models } = objects;
  host.method(Model, false, "entityVersionHashesByName", (self) =>
    host.dictionary(
      entitiesOf(models.of(self)).map(
        (entity) => [entity.name, host.data(entityHash(entity))] as const,
      ),
    ),
  );
  host.method(Model, false, "isConfiguration:compatibleWithStoreMetadata:", (self, args) => {
    const hashes = storedHashes(host, args(Argument.Second)),
      state = models.of(self),
      name = host.textOrNil(args(Argument.First));
    if (!hashes || (name !== undefined && !state.configurations.has(name))) return 0;
    return Number(modelFit(entitiesOf(state, name), hashes) !== "different");
  });
}
/** A model with the entities whose hashes the metadata lists, when they are all there. */
export function modelMatching(
  objects: ModelObjects,
  candidates: readonly ModelState[],
  hashes: ReadonlyMap<string, Uint8Array>,
): ModelState | undefined {
  const { host } = objects;
  const whole = candidates.find((model) => modelFit(entitiesOf(model), hashes) !== "different");
  if (whole) return mergeModels(host, [whole]);
  const used = new Set<ModelState>();
  for (const [name, hash] of hashes) {
    const model = candidates.find((candidate) => {
      const entity = candidate.entities.get(name);
      return entity && fitsHash(entity, hash) !== false;
    });
    if (!model) return undefined;
    used.add(model);
  }
  return mergeModels(host, [...used]);
}
function installMerging(objects: ModelObjects, files: ModelFiles): void {
  const { host, models } = objects;
  const paths = async (bundle: number, type: string): Promise<string[]> => {
    const list = await host.object(bundle, "pathsForResourcesOfType:inDirectory:", [
      host.string(type),
      0,
    ]);
    return host.items(list).map((path) => host.text(path));
  };
  const bundled = async (bundles: number, allVersions: boolean): Promise<ModelState[]> => {
    const list = bundles
      ? [...host.items(bundles)]
      : [await host.object(host.classNamed("NSBundle"), "mainBundle")];
    const found: (ModelState | undefined)[] = [];
    for (const bundle of list) {
      for (const path of await paths(bundle, "mom")) found.push(await files.load(path));
      for (const path of await paths(bundle, "momd"))
        found.push(...(allVersions ? await files.versions(path) : [await files.load(path)]));
    }
    return found.filter((model) => model !== undefined);
  };
  const listed = (list: number) => host.items(list).map((pointer) => models.of(pointer));
  const result = (state: ModelState | undefined): number =>
    state ? host.autorelease(objects.model(state)) : 0;
  const matching = (candidates: readonly ModelState[], metadata: number): number => {
    const hashes = storedHashes(host, metadata);
    return hashes ? result(modelMatching(objects, candidates, hashes)) : 0;
  };
  host.method(Model, true, "mergedModelFromBundles:", async (_, args) =>
    result(mergeModels(host, await bundled(args(Argument.First), false))),
  );
  host.method(Model, true, "mergedModelFromBundles:forStoreMetadata:", async (_, args) =>
    matching(await bundled(args(Argument.First), true), args(Argument.Second)),
  );
  host.method(Model, true, "modelByMergingModels:", (_, args) =>
    result(mergeModels(host, listed(args(Argument.First)))),
  );
  host.method(Model, true, "modelByMergingModels:forStoreMetadata:", (_, args) =>
    matching(listed(args(Argument.First)), args(Argument.Second)),
  );
}
function installLifetime(objects: ModelObjects): void {
  const { host, models } = objects;
  host.method(Model, false, "copy", (self) => objects.model(mergeModels(host, [models.of(self)])));
  host.method(Model, false, "isEqual:", (self, args) => {
    const other = args(Argument.First);
    if (self === other) return 1;
    if (!host.isKind(other, Model)) return 0;
    const hashes = new Map(
      entitiesOf(models.of(other)).map((entity) => [entity.name, entityHash(entity)]),
    );
    return Number(modelFit(entitiesOf(models.of(self)), hashes) === "same");
  });
  host.method(Model, false, "hash", (self) => models.of(self).entities.size);
  host.method(Model, false, "dealloc", async (self) => {
    const state = models.find(self);
    models.delete(self);
    if (state) {
      state.pointer = 0;
      for (const entity of state.entities.values()) {
        entity.model = undefined;
        if (entity.pointer) await host.release(entity.pointer);
      }
      for (const held of [...state.templates.values(), state.identifiers, state.localization])
        if (held) await host.release(held);
    }
    host.core.ownership.destroy(self);
  });
}
