import { CdClass, ROOT_CLASS } from "../constants";
import { address, invalid } from "../host";
import { ExceptionName, GuestRaise } from "../../foundation/exceptions";
import { Argument } from "../../objc/host";
import type { Contexts } from "../context/contexts";
import type { ObjectState } from "./state";
import { newObject } from "./state";
import type { Properties } from "./properties";
import { propertiesOf } from "../model/structure";
import { changedProperties, committedValue, persistent, valueDictionary } from "./snapshots";
import { isToMany } from "../model/state";

const { Object: ManagedObject } = CdClass;
/** What a class overrides to hear about its objects; Core Data's own versions do nothing. */
const CALLBACKS = [
  ...["awakeFromFetch", "awakeFromInsert", "awakeFromSnapshotEvents:", "prepareForDeletion"],
  ...["willSave", "didSave", "willTurnIntoFault", "didTurnIntoFault", "didAccessValueForKey:"],
];

/** NSManagedObject apart from validation. */
export function installObjects(properties: Properties, contexts: Contexts): void {
  const { host, states } = properties.objects;
  host.core.registry.hostClass(ManagedObject, ROOT_CLASS);
  for (const selector of CALLBACKS) host.method(ManagedObject, false, selector, () => undefined);
  installLifetime(properties, contexts);
  installStatus(properties);
  installKeyValues(properties);
  installNotifications(properties);
  installHistory(properties);
  host.method(ManagedObject, false, "description", async (self) => {
    const state = states.of(self);
    const data = state.fault ? "<fault>" : await contents(properties, state);
    const id = `${address(properties.objects.stores.id(state.id.current))} <${properties.objects.stores.uri(state.id.current)}>`;
    return host.string(
      `<${state.entity.className}: ${address(self)}> (entity: ${state.entity.name}; id: ${id} ; data: ${data})`,
    );
  });
}
async function contents({ objects }: Properties, state: ObjectState): Promise<string> {
  const lines: string[] = [];
  for (const property of persistent(state)) {
    const { name } = property;
    if (property.kind === "relationship" && isToMany(property)) {
      lines.push(`    ${name} = ${state.values.has(name) ? "(...)" : "<relationship fault>"};`);
      continue;
    }
    const value = await objects.value(state, name),
      other = objects.states.find(value);
    const text = other ? address(value) : value ? objects.host.ctx.h.description(value) : "nil";
    lines.push(`    ${name} = ${text};`);
  }
  return `{\n${lines.join("\n")}\n}`;
}
function installLifetime(properties: Properties, contexts: Contexts): void {
  const { objects } = properties,
    { host, states, models, stores, classes } = objects;
  host.method(
    ManagedObject,
    false,
    "initWithEntity:insertIntoManagedObjectContext:",
    async (self, args) => {
      const entity = models.entities.of(args(Argument.First)),
        context = args(Argument.Second);
      host.write(self, classes.of(entity));
      const state = states.set(self, newObject(self, entity, stores.temporaryId(entity)));
      for (const property of propertiesOf(entity).values())
        if (property.kind === "attribute" && property.defaultValue)
          state.values.set(property.name, host.retain(property.defaultValue));
      if (context) await contexts.insert(contexts.table.of(context), state);
      return self;
    },
  );
  host.method(ManagedObject, false, "dealloc", async (self) => {
    const state = states.find(self);
    if (state) {
      const { context } = state;
      if (!state.fault) await objects.hook(state, "willTurnIntoFault");
      if (context?.objects.get(state.id.identity) === state)
        context.objects.delete(state.id.identity);
      await objects.empty(state);
      if (!state.fault) await objects.hook(state, "didTurnIntoFault");
      states.delete(self);
    }
    await host.inherited(ROOT_CLASS, "dealloc", self, []);
  });
}
function installStatus({ objects }: Properties): void {
  const { host, states, models, stores } = objects;
  const flags = {
    isInserted: (state: ObjectState) => state.inserted,
    isUpdated: (state: ObjectState) => state.updated,
    isDeleted: (state: ObjectState) => state.deleted,
    isFault: (state: ObjectState) => state.fault,
    hasChanges: (state: ObjectState) => state.inserted || state.updated || state.deleted,
    faultingState: (state: ObjectState) => state.fault,
  };
  for (const [selector, is] of Object.entries(flags))
    host.method(ManagedObject, false, selector, (self) => Number(is(states.of(self))));
  host.method(ManagedObject, false, "entity", (self) => models.entity(states.of(self).entity));
  host.method(ManagedObject, false, "objectID", (self) => stores.id(states.of(self).id.current));
  host.method(ManagedObject, false, "managedObjectContext", (self) => {
    const { context } = states.of(self);
    return context?.pointer ?? 0;
  });
  host.method(ManagedObject, false, "isMemberOfClass:", (self, args) =>
    Number(objects.classes.base(states.of(self).entity) === args(Argument.First)),
  );
  host.method(ManagedObject, false, "hasFaultForRelationshipNamed:", (self, args) => {
    const state = states.of(self);
    return Number(state.fault || !state.values.has(host.text(args(Argument.First))));
  });
}
function installKeyValues(properties: Properties): void {
  const { objects } = properties,
    { host, states } = objects;
  const capitalized = (key: string) => `${key.slice(0, 1).toUpperCase()}${key.slice(1)}`;
  /** Whether the app's class has an accessor of its own, which key-value coding prefers. */
  const custom = (self: number, selector: string) =>
    typeof host.lookup(host.classOf(self), selector) === "number";
  host.method(ManagedObject, false, "valueForKey:", (self, args) => {
    const state = states.of(self),
      key = host.text(args(Argument.First));
    if (objects.property(state, key) && !custom(self, key)) return properties.get(state, key);
    return host.inherited(ROOT_CLASS, "valueForKey:", self, [args(Argument.First)]);
  });
  host.method(ManagedObject, false, "setValue:forKey:", (self, args) => {
    const state = states.of(self),
      [value, name] = [args(Argument.First), args(Argument.Second)],
      key = host.text(name),
      property = objects.property(state, key);
    if (property && !custom(self, `set${capitalized(key)}:`))
      return properties.set(state, property, value);
    return host.inherited(ROOT_CLASS, "setValue:forKey:", self, [value, name]);
  });
  const unknown = (self: number, key: number, selector: string): never => {
    const { entity } = states.of(self);
    throw new GuestRaise(
      ExceptionName.UndefinedKey,
      `[<${entity.className} ${address(self)}> ${selector}]: the entity ${entity.name} is not key value coding-compliant for the key "${host.text(key)}".`,
    );
  };
  host.method(ManagedObject, false, "valueForUndefinedKey:", (self, args) =>
    unknown(self, args(Argument.First), "valueForUndefinedKey:"),
  );
  host.method(ManagedObject, false, "setValue:forUndefinedKey:", (self, args) =>
    unknown(self, args(Argument.Second), "setValue:forUndefinedKey:"),
  );
  host.method(ManagedObject, false, "primitiveValueForKey:", (self, args) =>
    properties.get(states.of(self), host.text(args(Argument.First))),
  );
  host.method(ManagedObject, false, "setPrimitiveValue:forKey:", (self, args) => {
    const state = states.of(self),
      key = host.text(args(Argument.Second)),
      property = objects.property(state, key);
    if (!property) throw invalid(`Entity ${state.entity.name} has no property '${key}'`);
    return properties.setPrimitive(state, property, args(Argument.First));
  });
}
function installNotifications(properties: Properties): void {
  const { objects, changes } = properties,
    { host, states } = objects;
  host.method(ManagedObject, false, "willAccessValueForKey:", (self) =>
    objects.fire(states.of(self)),
  );
  for (const [will, did] of [
    ["willChangeValueForKey:", "didChangeValueForKey:"],
    [
      "willChangeValueForKey:withSetMutation:usingObjects:",
      "didChangeValueForKey:withSetMutation:usingObjects:",
    ],
  ] as const) {
    const pass = (selector: string, self: number, words: number[]) =>
      host.inherited(ROOT_CLASS, selector, self, words);
    host.method(ManagedObject, false, will, async (self, args) => {
      const words = [args(Argument.First), args(Argument.Second), args(Argument.Third)];
      await properties.begin(states.of(self), host.text(args(Argument.First)));
      return pass(will, self, words);
    });
    host.method(ManagedObject, false, did, async (self, args) => {
      const words = [args(Argument.First), args(Argument.Second), args(Argument.Third)];
      await properties.finish(states.of(self), host.text(args(Argument.First)));
      return pass(did, self, words);
    });
  }
  // The accessors of modelled properties send the notifications themselves.
  host.method(ManagedObject, true, "automaticallyNotifiesObserversForKey:", (cls, args) => {
    const key = host.text(args(Argument.First)),
      entity = objects.classes.entityOf(cls);
    if (!entity || !propertiesOf(entity).has(key)) return 1;
    changes.observed.add(key);
    return 0;
  });
  host.method(ManagedObject, true, "contextShouldIgnoreUnmodeledPropertyChanges", () => 1);
}
function installHistory({ objects }: Properties): void {
  const { host, states } = objects;
  host.method(ManagedObject, false, "changedValues", async (self) => {
    const state = states.of(self);
    return valueDictionary(objects, await changedProperties(objects, state), (property) =>
      objects.value(state, property.name),
    );
  });
  host.method(ManagedObject, false, "hasPersistentChangedValues", async (self) => {
    const state = states.of(self);
    return Number((await changedProperties(objects, state)).length > 0);
  });
  host.method(ManagedObject, false, "changedValuesForCurrentEvent", (self) => {
    const state = states.of(self);
    const old = state.announced.size ? state.announced : state.event;
    const changed = persistent(state).filter(({ name }) => old.has(name));
    return valueDictionary(objects, changed, (property) => {
      const value = old.get(property.name) ?? 0;
      return typeof value === "number" ? value : host.set(value);
    });
  });
  host.method(ManagedObject, false, "committedValuesForKeys:", async (self, args) => {
    const state = states.of(self),
      keys = args(Argument.First);
    const wanted = keys && new Set(host.items(keys).map((key) => host.text(key)));
    await objects.fire(state);
    if (!state.row) return host.dictionary([]);
    const chosen = persistent(state).filter(({ name }) => !wanted || wanted.has(name));
    return valueDictionary(objects, chosen, (property) => committedValue(objects, state, property));
  });
}
