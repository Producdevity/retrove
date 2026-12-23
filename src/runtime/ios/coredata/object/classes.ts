import { CdClass } from "../constants";
import { invalid, type CdHost } from "../host";
import type { EntityState } from "../model/state";
import { ClassField } from "../../objc/class-registry";

const PropertyList = { Count: 4, First: 8, Entry: 8 } as const;
const PROPERTIES_FIELD = 36;
const DATA_FLAGS = 3;
const WORD = 4;
const ATTRIBUTE_SEPARATOR = ",";

/** How the app declares a property. */
export interface DeclaredProperty {
  /** The first letter of its type encoding. */
  readonly type: string;
  readonly getter: string | undefined;
  readonly setter: string | undefined;
}
export const OBJECT_TYPE = "@";

/** Makes the class of an entity's objects: the app's class with the accessors it leaves @dynamic. */
export class ObjectClasses {
  readonly #classes = new Map<EntityState, number>();
  readonly #entities = new Map<number, EntityState>();
  readonly #declared = new Map<number, ReadonlyMap<string, DeclaredProperty>>();
  /** Adds the accessors of an entity to its class; the accessor code installs it. */
  install: (className: string, base: number, entity: EntityState) => void = () => undefined;
  constructor(private readonly host: CdHost) {}

  /** The entity a generated class, or one that observing made of it, belongs to. */
  entityOf(cls: number): EntityState | undefined {
    for (let at = cls; at; at = this.host.read(at + ClassField.Superclass)) {
      const entity = this.#entities.get(at);
      if (entity) return entity;
    }
    return undefined;
  }
  /** The class the model names for an entity. */
  base(entity: EntityState): number {
    const { registry } = this.host.core;
    const root = this.host.classNamed(CdClass.Object),
      named = registry.names.get(entity.className) ?? root;
    if (!registry.subclass(named, root))
      throw invalid(`Class ${entity.className} of entity ${entity.name} is no NSManagedObject`);
    return named;
  }
  of(entity: EntityState): number {
    const known = this.#classes.get(entity);
    if (known) return known;
    const { registry } = this.host.core,
      base = this.base(entity),
      record = registry.record(base);
    const wanted = `${record.name}_${entity.name}_`;
    let name = wanted;
    for (let copy = 1; registry.names.has(name); copy++) name = `${wanted}${copy}`;
    const cls = registry.hostClass(name, record.name, record.size);
    this.#classes.set(entity, cls);
    this.#entities.set(cls, entity);
    registry.method(name, false, "class", () => base);
    registry.method(name, true, "initialize", () => undefined);
    this.install(name, base, entity);
    return cls;
  }
  /** The property as the app's class or one above it declares it. */
  declared(base: number, name: string): DeclaredProperty | undefined {
    const { read } = this.host,
      { registry } = this.host.core;
    for (let cls = base; cls; cls = read(cls + ClassField.Superclass)) {
      if (!registry.appClasses.has(cls)) return undefined;
      const found = this.#properties(cls).get(name);
      if (found) return found;
    }
    return undefined;
  }
  #properties(cls: number): ReadonlyMap<string, DeclaredProperty> {
    const known = this.#declared.get(cls);
    if (known) return known;
    const { read } = this.host,
      { cString } = this.host.core.memory;
    const list = read((read(cls + ClassField.Data) & ~DATA_FLAGS) + PROPERTIES_FIELD);
    const count = list ? read(list + PropertyList.Count) : 0;
    const properties = new Map(
      Array.from({ length: count }, (_, index) => {
        const entry = list + PropertyList.First + index * PropertyList.Entry;
        return [cString(read(entry)), parseAttributes(cString(read(entry + WORD)))] as const;
      }),
    );
    this.#declared.set(cls, properties);
    return properties;
  }
}
/** Reads what `property_getAttributes` returns, such as `T@"NSString",&,D,N`. */
function parseAttributes(text: string): DeclaredProperty {
  const parts = text.split(ATTRIBUTE_SEPARATOR);
  const after = (letter: string) => parts.find((part) => part.startsWith(letter))?.slice(1);
  return { type: after("T")?.charAt(0) ?? OBJECT_TYPE, getter: after("G"), setter: after("S") };
}
