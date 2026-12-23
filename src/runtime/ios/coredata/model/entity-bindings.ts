import { Accessors } from "../accessors";
import { CdClass, OBJECT_CLASS_NAME, ROOT_CLASS } from "../constants";
import { address, invalid } from "../host";
import { Argument } from "../../objc/host";
import { copyEntities, linkRelationships } from "./copies";
import { entityHash } from "./hashes";
import type { ModelObjects } from "./objects";
import { requireMutable } from "./property-bindings";
import {
  compareNames,
  familyOf,
  isAttribute,
  isKindOf,
  isRelationship,
  propertiesChanged,
  propertiesOf,
} from "./structure";
import { newEntity, type EntityState, type PropertyState } from "./state";

/** NSEntityDescription apart from the class methods that need a context. */
export function installEntities(objects: ModelObjects): void {
  const { host, entities } = objects;
  host.core.registry.hostClass(CdClass.Entity, ROOT_CLASS);
  host.method(CdClass.Entity, false, "init", (self) => {
    entities.set(self, { ...newEntity("", OBJECT_CLASS_NAME), pointer: self });
    return self;
  });
  installNames(objects);
  installHierarchy(objects);
  installPropertyLists(objects);
  installLifetime(objects);
}
function accessors(objects: ModelObjects): Accessors<EntityState> {
  return new Accessors<EntityState>(
    objects.host,
    CdClass.Entity,
    (self) => objects.entities.of(self),
    requireMutable,
  );
}
function installNames(objects: ModelObjects): void {
  const { host } = objects,
    own = accessors(objects);
  own.text(
    "name",
    (state) => state.name || undefined,
    (state, name) => {
      state.name = name ?? "";
    },
  );
  own.text(
    "managedObjectClassName",
    (state) => state.className,
    (state, name) => {
      state.className = name ?? OBJECT_CLASS_NAME;
    },
  );
  own.text(
    "versionHashModifier",
    (state) => state.modifier,
    (state, value) => {
      state.modifier = value;
    },
  );
  own.text(
    "renamingIdentifier",
    (state) => state.renaming ?? state.name,
    (state, value) => {
      state.renaming = value;
    },
  );
  own.flag(
    "abstract",
    (state) => state.abstract,
    (state, value) => {
      state.abstract = value;
    },
  );
  own.held("userInfo", "userInfo", (state) => state);
  own.held("compoundIndexes", "compoundIndexes", (state) => state);
  own.word("versionHash", (state) => host.data(entityHash(state)));
  own.word("managedObjectModel", (state) => (state.model ? objects.model(state.model) : 0));
}
function installHierarchy(objects: ModelObjects): void {
  const { host, entities } = objects,
    own = accessors(objects);
  own.word("superentity", (state) => (state.superentity ? objects.entity(state.superentity) : 0));
  own.word(
    "subentities",
    (state) => host.array(state.subentities.map((child) => objects.entity(child))),
    (state, list) => {
      const children = host.items(list).map((child) => entities.of(child));
      for (const child of children)
        if (child.superentity && child.superentity !== state)
          throw invalid(`Entity ${child.name} already has a superentity`);
      for (const child of state.subentities) child.superentity = undefined;
      state.subentities = children;
      for (const child of children) child.superentity = state;
      propertiesChanged(state);
    },
  );
  own.word("subentitiesByName", (state) =>
    host.dictionary(state.subentities.map((child) => [child.name, objects.entity(child)] as const)),
  );
  host.method(CdClass.Entity, false, "isKindOfEntity:", (self, args) => {
    const other = args(Argument.First);
    return other ? Number(isKindOf(entities.of(self), entities.of(other))) : 0;
  });
}
function installPropertyLists(objects: ModelObjects): void {
  const { host, properties } = objects,
    own = accessors(objects);
  const listed = (state: EntityState) => [...propertiesOf(state).values()];
  own.word(
    "properties",
    (state) => host.array(listed(state).map((property) => objects.property(property))),
    async (state, list) => {
      const next = host.items(list).map((pointer) => properties.of(pointer));
      for (const property of next) {
        if (!property.name) throw invalid("A property needs a name");
        if (property.entity && property.entity !== state)
          throw invalid(`Property '${property.name}' already belongs to an entity`);
        host.retain(property.pointer);
      }
      const old = state.own;
      for (const property of old) property.entity = undefined;
      for (const property of next) property.entity = state;
      state.own = next;
      propertiesChanged(state);
      for (const property of old) await host.release(property.pointer);
    },
  );
  const byName = (selector: string, accepts: (property: PropertyState) => boolean) =>
    own.word(selector, (state) =>
      host.dictionary(
        listed(state)
          .filter(accepts)
          .map((property) => [property.name, objects.property(property)] as const),
      ),
    );
  byName("propertiesByName", () => true);
  byName("attributesByName", isAttribute);
  byName("relationshipsByName", isRelationship);
  host.method(CdClass.Entity, false, "relationshipsWithDestinationEntity:", (self, args) => {
    const destination = objects.entities.of(args(Argument.First));
    return host.array(
      listed(objects.entities.of(self))
        .filter(isRelationship)
        .filter((relationship) => relationship.destination === destination)
        .map((relationship) => objects.property(relationship)),
    );
  });
}
function installLifetime(objects: ModelObjects): void {
  const { host, entities } = objects;
  host.method(CdClass.Entity, false, "copy", (self) => {
    const state = entities.of(self),
      copy = copyEntities(host, [state]).get(state);
    if (!copy) throw new Error("An entity was not copied");
    return objects.entity(copy);
  });
  host.method(CdClass.Entity, false, "description", (self) => {
    const state = entities.of(self);
    return host.string(
      `(<${CdClass.Entity}: ${address(self)}>) name ${state.name}, managedObjectClassName ${state.className}, isAbstract ${Number(state.abstract)}, superentity name ${state.superentity?.name ?? "(null)"}`,
    );
  });
  host.method(CdClass.Entity, false, "dealloc", async (self) => {
    const state = entities.find(self);
    entities.delete(self);
    if (state) {
      state.pointer = 0;
      if (!state.model)
        for (const property of state.own) {
          property.entity = undefined;
          await host.release(property.pointer);
        }
    }
    host.core.ownership.destroy(self);
  });
}
/** Makes `list` the entities of a model, with everything below them. */
export function adoptEntities(objects: ModelObjects, list: readonly number[]): EntityState[] {
  const chosen = new Set(list.flatMap((pointer) => [...familyOf(objects.entities.of(pointer))]));
  const names = new Set<string>();
  for (const { name } of chosen) {
    if (!name) throw invalid("An entity needs a name");
    if (names.has(name)) throw invalid(`A model can't have two entities named '${name}'`);
    names.add(name);
  }
  linkRelationships(chosen);
  return [...chosen].sort(compareNames);
}
