import { Accessors } from "../accessors";
import { CdClass, ROOT_CLASS, VALUE_CLASSES } from "../constants";
import { inconsistent, invalid } from "../host";
import { Argument } from "../../objc/host";
import { copyProperty, heldBy, replaceHeld } from "./copies";
import { propertyHash } from "./hashes";
import type { ModelObjects } from "./objects";
import { propertiesChanged } from "./structure";
import {
  isToMany,
  newAttribute,
  newExpression,
  newFetched,
  newRelationship,
  type AttributeState,
  type EntityState,
  type ExpressionState,
  type FetchedState,
  type PropertyState,
  type RelationshipState,
} from "./state";

export function requireMutable(entity: EntityState | undefined): void {
  if (entity?.model?.frozen) throw inconsistent("Can't modify an immutable model.");
}
type Kind = PropertyState["kind"];
type StateOf<Name extends Kind> = Extract<PropertyState, { kind: Name }>;

const CLASSES: readonly (readonly [string, () => PropertyState])[] = [
  [CdClass.Attribute, newAttribute],
  [CdClass.Relationship, newRelationship],
  [CdClass.FetchedProperty, newFetched],
  [CdClass.ExpressionProperty, newExpression],
];

/** NSPropertyDescription and its four subclasses. */
export function installProperties(objects: ModelObjects): void {
  const { host } = objects;
  host.core.registry.hostClass(CdClass.Property, ROOT_CLASS);
  for (const [name, create] of CLASSES) {
    host.core.registry.hostClass(name, CdClass.Property);
    host.method(name, false, "init", (self) => {
      objects.properties.set(self, { ...create(), pointer: self });
      return self;
    });
  }
  installShared(objects);
  installAttributes(objects);
  installRelationships(objects);
  installFetchedProperties(objects);
  installExpressionProperties(objects);
}
function accessorsFor<Name extends Kind>(
  objects: ModelObjects,
  className: string,
  is: (state: PropertyState) => state is StateOf<Name>,
): Accessors<StateOf<Name>> {
  return new Accessors(
    objects.host,
    className,
    (self) => {
      const state = objects.properties.of(self);
      if (!is(state)) throw invalid(`Not an initialized ${className}`);
      return state;
    },
    (state) => requireMutable(state.entity),
  );
}
function installShared(objects: ModelObjects): void {
  const { host, properties } = objects;
  const shared = new Accessors<PropertyState>(
    host,
    CdClass.Property,
    (self) => properties.of(self),
    (state) => requireMutable(state.entity),
  );
  shared.text(
    "name",
    (state) => state.name || undefined,
    (state, name) => {
      if (!name) throw invalid("A property needs a name");
      state.name = name;
      if (state.entity) propertiesChanged(state.entity);
    },
  );
  shared.word("entity", (state) => (state.entity ? objects.entity(state.entity) : 0));
  const flags = [
    ["optional", "optional"],
    ["transient", "transient"],
    ["indexed", "indexed"],
    ["indexedBySpotlight", "spotlight"],
    ["storedInExternalRecord", "externalRecord"],
  ] as const;
  for (const [name, field] of flags)
    shared.flag(
      name,
      (state) => state[field],
      (state, value) => {
        state[field] = value;
      },
    );
  shared.held("userInfo", "userInfo", (state) => state);
  shared.text(
    "versionHashModifier",
    (state) => state.modifier,
    (state, value) => {
      state.modifier = value;
    },
  );
  shared.text(
    "renamingIdentifier",
    (state) => state.renaming ?? state.name,
    (state, value) => {
      state.renaming = value;
    },
  );
  shared.word("versionHash", (state) => host.data(propertyHash(state)));
  const listOr = (list: number): number => list || host.array([]);
  shared.word("validationPredicates", (state) => listOr(state.predicates));
  shared.word("validationWarnings", (state) => listOr(state.warnings));
  host.method(
    CdClass.Property,
    false,
    "setValidationPredicates:withValidationWarnings:",
    async (self, args) => {
      const state = properties.of(self),
        [predicates, warnings] = [args(Argument.First), args(Argument.Second)];
      requireMutable(state.entity);
      if (host.items(predicates).length !== host.items(warnings).length)
        throw invalid("Validation predicates and warnings must have the same count");
      await replaceHeld(host, state, "predicates", predicates);
      await replaceHeld(host, state, "warnings", warnings);
    },
  );
  host.method(CdClass.Property, false, "copy", (self) => {
    const copy = copyProperty(host, properties.of(self));
    return objects.property(copy);
  });
  host.method(CdClass.Property, false, "dealloc", async (self) => {
    const state = properties.find(self);
    properties.delete(self);
    if (state) {
      state.pointer = 0;
      if (!state.entity) for (const held of heldBy(state)) await host.release(held);
    }
    host.core.ownership.destroy(self);
  });
}
function installAttributes(objects: ModelObjects): void {
  const { host } = objects;
  const own = accessorsFor(
    objects,
    CdClass.Attribute,
    (state): state is AttributeState => state.kind === "attribute",
  );
  own.word(
    "attributeType",
    (state) => state.type,
    (state, type) => {
      state.type = type;
    },
  );
  own.text(
    "attributeValueClassName",
    (state) => state.valueClass ?? VALUE_CLASSES.get(state.type),
    (state, name) => {
      state.valueClass = name;
    },
  );
  own.held("defaultValue", "defaultValue", (state) => state);
  own.text(
    "valueTransformerName",
    (state) => state.transformer,
    (state, name) => {
      state.transformer = name;
    },
  );
  own.flag(
    "allowsExternalBinaryDataStorage",
    (state) => state.externalStorage,
    (state, value) => {
      state.externalStorage = value;
    },
    "allowsExternalBinaryDataStorage",
  );
  host.method(CdClass.Attribute, false, "versionHash", (self) =>
    host.data(propertyHash(objects.properties.of(self))),
  );
}
function installRelationships(objects: ModelObjects): void {
  const { host } = objects;
  const own = accessorsFor(
    objects,
    CdClass.Relationship,
    (state): state is RelationshipState => state.kind === "relationship",
  );
  own.word(
    "destinationEntity",
    (state) => (state.destination ? objects.entity(state.destination) : 0),
    (state, entity) => {
      state.destination = entity ? objects.entities.of(entity) : undefined;
    },
  );
  own.word(
    "inverseRelationship",
    (state) => (state.inverse ? objects.property(state.inverse) : 0),
    (state, inverse) => {
      const other = inverse ? objects.properties.of(inverse) : undefined;
      if (other && other.kind !== "relationship")
        throw invalid("An inverse relationship must be a relationship");
      state.inverse = other;
    },
  );
  const numbers = ["maxCount", "minCount", "deleteRule"] as const;
  for (const name of numbers)
    own.word(
      name,
      (state) => state[name],
      (state, value) => {
        state[name] = value;
      },
    );
  own.flag("toMany", isToMany);
  own.flag(
    "ordered",
    (state) => state.ordered,
    (state, value) => {
      state.ordered = value;
    },
  );
  host.method(CdClass.Relationship, false, "versionHash", (self) =>
    host.data(propertyHash(objects.properties.of(self))),
  );
}
function installFetchedProperties(objects: ModelObjects): void {
  accessorsFor(
    objects,
    CdClass.FetchedProperty,
    (state): state is FetchedState => state.kind === "fetched",
  ).held("fetchRequest", "request", (state) => state);
}
function installExpressionProperties(objects: ModelObjects): void {
  const own = accessorsFor(
    objects,
    CdClass.ExpressionProperty,
    (state): state is ExpressionState => state.kind === "expression",
  );
  own.held("expression", "expression", (state) => state);
  own.word(
    "expressionResultType",
    (state) => state.resultType,
    (state, type) => {
      state.resultType = type;
    },
  );
}
