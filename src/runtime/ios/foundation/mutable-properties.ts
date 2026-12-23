import { Argument, type HostMethod } from "../objc/host";
import { returnsStructure } from "../objc/runtime-types";
import type { FoundationContext } from "./host/types";

type Kind = "array" | "set" | "orderedSet";
interface Collection {
  readonly className: string;
  /** Turns a plain collection into the class a setter expects. */
  readonly factory: readonly [string, string];
  readonly ordered: boolean;
  readonly mutators: string;
}
const ORDERED_MUTATORS = `addObject: addObjectsFromArray: exchangeObjectAtIndex:withObjectAtIndex:
  filterUsingPredicate: insertObject:atIndex: insertObjects:atIndexes: removeAllObjects
  removeObject: removeObjectAtIndex: removeObjectsAtIndexes: removeObjectsInArray:
  removeObjectsInRange: replaceObjectAtIndex:withObject: replaceObjectsAtIndexes:withObjects:
  setObject:atIndex: setObject:atIndexedSubscript: sortUsingComparator: sortUsingDescriptors:
  sortWithOptions:usingComparator:`;
const COLLECTIONS: Readonly<Record<Kind, Collection>> = {
  array: {
    className: "NSMutableArray",
    factory: ["NSMutableArray", "arrayWithArray:"],
    ordered: true,
    mutators: `${ORDERED_MUTATORS} insertObject:atIndex: removeLastObject removeObject:inRange:
      removeObjectIdenticalTo: removeObjectIdenticalTo:inRange: setArray:
      replaceObjectsInRange:withObjectsFromArray: replaceObjectsInRange:withObjectsFromArray:range:
      sortUsingFunction:context: sortUsingSelector: removeObjectsFromIndices:numIndices:`,
  },
  orderedSet: {
    className: "NSMutableOrderedSet",
    factory: ["NSMutableOrderedSet", "orderedSetWithArray:"],
    ordered: true,
    mutators: `${ORDERED_MUTATORS} addObjects:count: intersectOrderedSet: intersectSet:
      minusOrderedSet: minusSet: moveObjectsAtIndexes:toIndex: unionOrderedSet: unionSet:
      replaceObjectsInRange:withObjects:count: sortRange:options:usingComparator:`,
  },
  set: {
    className: "NSMutableSet",
    factory: ["NSMutableSet", "setWithArray:"],
    ordered: false,
    mutators: `addObject: addObjectsFromArray: filterUsingPredicate: intersectSet: minusSet:
      removeAllObjects removeObject: setSet: unionSet:`,
  },
};
interface Binding {
  readonly owner: number;
  readonly key: string;
  readonly collection: Collection;
}
const capitalized = (key: string): string => key.charAt(0).toUpperCase() + key.slice(1);

/** The collections mutableArrayValueForKey: and its relatives return: changes reach the owner. */
class MutableProperties {
  private readonly bindings = new Map<number, Binding>();
  constructor(private readonly ctx: FoundationContext) {}

  async create(owner: number, key: string, kind: Kind): Promise<number> {
    const { ctx } = this,
      collection = COLLECTIONS[kind];
    const current = await ctx.send(owner, "valueForKey:", [ctx.string(key)]);
    const members = typeof current === "number" && current ? ctx.items(current) : [];
    const cls = ctx.h.classPointer(this.className(collection));
    const allocated = await ctx.send(cls, "alloc");
    const self = Number(
      await ctx.send(Number(allocated), "initWithArray:", [ctx.autorelease(ctx.array(members))]),
    );
    this.bindings.set(self, { owner: ctx.retain(owner), key, collection });
    return ctx.autorelease(self);
  }
  private className({ className }: Collection): string {
    return `NSKeyValue${className.slice("NS".length)}`;
  }
  private responds(owner: number, selector: string): boolean {
    return Boolean(this.ctx.lookup(this.ctx.read(owner), selector));
  }
  /** Tells the owner what changed, by its own accessors where it has them. */
  private async publish(self: number, before: readonly number[]): Promise<void> {
    const binding = this.bindings.get(self);
    if (!binding) return;
    const { owner, key, collection } = binding;
    const name = capitalized(key),
      after = [...this.ctx.items(self)];
    const [insert, remove] = collection.ordered
      ? [`insertObject:in${name}AtIndex:`, `removeObjectFrom${name}AtIndex:`]
      : [`add${name}Object:`, `remove${name}Object:`];
    if (!this.responds(owner, insert) || !this.responds(owner, remove))
      return this.replace(binding, after);
    if (!collection.ordered) {
      for (const member of before)
        if (!after.includes(member)) await this.ctx.send(owner, remove, [member]);
      for (const member of after)
        if (!before.includes(member)) await this.ctx.send(owner, insert, [member]);
      return;
    }
    let start = 0;
    while (start < before.length && start < after.length && before[start] === after[start]) start++;
    let tail = 0;
    while (
      tail < Math.min(before.length, after.length) - start &&
      before[before.length - 1 - tail] === after[after.length - 1 - tail]
    )
      tail++;
    for (let index = before.length - tail - 1; index >= start; index--)
      await this.ctx.send(owner, remove, [index]);
    for (let index = start; index < after.length - tail; index++)
      await this.ctx.send(owner, insert, [after[index] ?? 0, index]);
  }
  private async replace({ owner, key, collection }: Binding, members: number[]): Promise<void> {
    const { ctx } = this;
    const [className, factory] = collection.factory;
    const contents = ctx.autorelease(ctx.array(members));
    const value = await ctx.send(ctx.h.classPointer(className), factory, [contents]);
    await ctx.send(owner, "setValue:forKey:", [Number(value), ctx.string(key)]);
  }
  private hostMethod(cls: number, selector: string): HostMethod | undefined {
    const found = this.ctx.lookup(cls, selector);
    return typeof found === "function" && !returnsStructure(found) ? found : undefined;
  }
  /** Each mutator runs on the proxy's own members first and then reports the difference. */
  private mutator(superclass: number, selector: string): HostMethod | undefined {
    const implementation = this.hostMethod(superclass, selector);
    if (!implementation) return undefined;
    return async (self, args) => {
      // The owner may drop members that the comparison still needs.
      const before = [...this.ctx.items(self)].map((member) => this.ctx.retain(member));
      try {
        const result = await implementation(self, args);
        await this.publish(self, before);
        return typeof result === "object" ? undefined : result;
      } finally {
        for (const member of before) await this.ctx.release(member);
      }
    };
  }
  install(kind: Kind): void {
    const { ctx } = this,
      collection = COLLECTIONS[kind];
    const name = this.className(collection),
      superclass = ctx.h.classPointer(collection.className);
    ctx.hostClass(name, collection.className);
    for (const selector of new Set(collection.mutators.split(/\s+/u))) {
      const body = this.mutator(superclass, selector);
      if (body) ctx.method(name, false, selector, body);
    }
    const dealloc = this.hostMethod(superclass, "dealloc");
    ctx.method(name, false, "dealloc", async (self, args) => {
      const owner = this.bindings.get(self)?.owner ?? 0;
      this.bindings.delete(self);
      if (dealloc) await dealloc(self, args);
      await ctx.release(owner);
    });
  }
}

export function installMutableProperties(ctx: FoundationContext): void {
  const properties = new MutableProperties(ctx);
  for (const [kind, selector] of [
    ["array", "mutableArrayValueForKey"],
    ["set", "mutableSetValueForKey"],
    ["orderedSet", "mutableOrderedSetValueForKey"],
  ] as const) {
    properties.install(kind);
    ctx.method("NSObject", false, `${selector}:`, (self, args) =>
      properties.create(self, ctx.text(args(Argument.First)), kind),
    );
    ctx.method("NSObject", false, `${selector}Path:`, async (self, args) => {
      const path = ctx.text(args(Argument.First));
      const split = path.lastIndexOf(".");
      if (split < 0) return properties.create(self, path, kind);
      const owner = await ctx.send(self, "valueForKeyPath:", [ctx.string(path.slice(0, split))]);
      return typeof owner === "number" && owner
        ? properties.create(owner, path.slice(split + 1), kind)
        : 0;
    });
  }
}
