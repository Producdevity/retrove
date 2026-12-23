import type { CdHost } from "../host";
import { propertiesOf } from "../model/structure";
import { isToMany } from "../model/state";
import type { AttributeState, PropertyState, RelationshipState } from "../model/state";
import { Argument, type HostMethod } from "../../objc/host";
import { indexesOf } from "./indexes";
import { OBJECT_TYPE, type ObjectClasses } from "./classes";
import { whenReady } from "./objects";
import type { Properties } from "./properties";
import { scalarArgument, scalarResult } from "./scalars";
import type { ObjectState } from "./state";

const capitalized = (name: string): string => `${name.slice(0, 1).toUpperCase()}${name.slice(1)}`;
const isObject = (type: string): boolean => type === OBJECT_TYPE;

/** The accessors Core Data makes for @dynamic properties. */
export class AccessorMethods {
  readonly #host: CdHost;
  constructor(
    private readonly properties: Properties,
    private readonly classes: ObjectClasses,
  ) {
    this.#host = properties.objects.host;
  }
  /** Has every class of managed objects get them as it is made. */
  install(): void {
    this.classes.install = (className, base, entity) => {
      for (const property of propertiesOf(entity).values())
        this.#property(className, base, property);
    };
  }
  /** Adds a method unless the app's class has its own. */
  #add(className: string, base: number, selector: string, body: HostMethod): void {
    if (!this.#host.lookup(base, selector)) this.#host.method(className, false, selector, body);
  }
  #state(self: number): ObjectState {
    return this.properties.objects.states.of(self);
  }
  #property(className: string, base: number, property: PropertyState): void {
    const declared = this.classes.declared(base, property.name),
      type = declared?.type ?? OBJECT_TYPE,
      name = capitalized(property.name);
    const add = (selector: string, body: HostMethod) => this.#add(className, base, selector, body);
    const attribute = property.kind === "attribute" && !isObject(type) ? property : undefined;
    const names = {
      getter: declared?.getter ?? property.name,
      setter: declared?.setter ?? `set${name}:`,
    };
    add(names.getter, this.#getter(property.name, attribute, type));
    if (property.kind === "fetched" || property.kind === "expression") return;
    add(names.setter, (self, args) =>
      this.properties.set(this.#state(self), property, this.#argument(attribute, type, args)),
    );
    add(`primitive${name}`, this.#getter(property.name, attribute, type));
    add(`setPrimitive${name}:`, (self, args) =>
      this.properties.setPrimitive(
        this.#state(self),
        property,
        this.#argument(attribute, type, args),
      ),
    );
    if (property.kind === "relationship" && isToMany(property)) {
      this.#members(add, property, name);
      if (property.ordered) this.#ordered(add, property, name);
    }
  }
  #argument(
    attribute: AttributeState | undefined,
    type: string,
    args: (index: number) => number,
  ): number {
    return attribute ? scalarArgument(this.#host, attribute, type, args) : args(Argument.First);
  }
  #getter(key: string, attribute: AttributeState | undefined, type: string): HostMethod {
    const { objects } = this.properties;
    if (!attribute) return (self) => this.properties.get(objects.states.of(self), key);
    return (self) =>
      whenReady(objects.value(objects.states.of(self), key), (value) =>
        scalarResult(this.#host, attribute, type, value),
      );
  }
  #members(
    add: (selector: string, body: HostMethod) => void,
    property: RelationshipState,
    name: string,
  ): void {
    const { relationships } = this.properties;
    const all = (collection: number) => (collection ? [...this.#host.items(collection)] : []);
    add(`add${name}Object:`, (self, args) =>
      relationships.add(this.#state(self), property, [args(Argument.First)]),
    );
    add(`remove${name}Object:`, (self, args) =>
      relationships.remove(this.#state(self), property, [args(Argument.First)]),
    );
    add(`add${name}:`, (self, args) =>
      relationships.add(this.#state(self), property, all(args(Argument.First))),
    );
    add(`remove${name}:`, (self, args) =>
      relationships.remove(this.#state(self), property, all(args(Argument.First))),
    );
  }
  #ordered(
    add: (selector: string, body: HostMethod) => void,
    property: RelationshipState,
    name: string,
  ): void {
    const { objects } = this.properties,
      edits = indexesOf(this.properties);
    const list = async (state: ObjectState) =>
      this.#host.items(await objects.value(state, property.name));
    add(`insertObject:in${name}AtIndex:`, (self, args) =>
      edits.insert(this.#state(self), property, [args(Argument.First)], [args(Argument.Second)]),
    );
    add(`removeObjectFrom${name}AtIndex:`, (self, args) =>
      edits.removeAt(this.#state(self), property, [args(Argument.First)]),
    );
    add(`insert${name}:atIndexes:`, async (self, args) => {
      const members = [...this.#host.items(args(Argument.First))];
      const at = await edits.read(args(Argument.Second));
      await edits.insert(this.#state(self), property, members, at);
    });
    add(`remove${name}AtIndexes:`, async (self, args) =>
      edits.removeAt(this.#state(self), property, await edits.read(args(Argument.First))),
    );
    add(`replaceObjectIn${name}AtIndex:withObject:`, (self, args) =>
      edits.replaceAt(this.#state(self), property, [args(Argument.First)], [args(Argument.Second)]),
    );
    add(`replace${name}AtIndexes:with${name}:`, async (self, args) => {
      const members = [...this.#host.items(args(Argument.Second))];
      const at = await edits.read(args(Argument.First));
      await edits.replaceAt(this.#state(self), property, at, members);
    });
    add(`countOf${name}`, async (self) => (await list(this.#state(self))).length);
    add(`objectIn${name}AtIndex:`, async (self, args) => {
      const found = (await list(this.#state(self)))[args(Argument.First)];
      return found ?? 0;
    });
  }
}
