import { CdClass } from "../constants";
import { invalid, Table } from "../host";
import type { RelationshipState } from "../model/state";
import { Argument } from "../../objc/host";
import { callImplementation } from "../../objc/registrars";
import { FaultingClass } from "./objects";
import type { Properties } from "./properties";
import type { ObjectState } from "./state";

const Base = { Set: "NSMutableSet", OrderedSet: "NSMutableOrderedSet" } as const;
/** What mutableSetValueForKey: and mutableOrderedSetValueForKey: return. */
const ProxyClass = {
  Set: "_NSNotifyingWrapperMutableSet",
  OrderedSet: "_NSNotifyingWrapperMutableOrderedSet",
} as const;
const ARGUMENT_WORDS = 5;
const SET_EDITS = [
  ...["addObjectsFromArray:", "unionSet:", "minusSet:", "intersectSet:", "setSet:"],
  ...["removeAllObjects", "filterUsingPredicate:"],
];
const ORDERED_EDITS = [
  ...["addObjects:count:", "addObjectsFromArray:", "removeAllObjects", "removeObjectsInArray:"],
  ...["insertObject:atIndex:", "insertObjects:atIndexes:", "removeObjectAtIndex:"],
  ...["removeObjectsAtIndexes:", "removeObjectsInRange:", "replaceObjectAtIndex:withObject:"],
  ...["replaceObjectsAtIndexes:withObjects:", "replaceObjectsInRange:withObjects:count:"],
  ...["setObject:atIndex:", "setObject:atIndexedSubscript:", "moveObjectsAtIndexes:toIndex:"],
  ...["exchangeObjectAtIndex:withObjectAtIndex:", "unionSet:", "minusSet:", "intersectSet:"],
  ...["unionOrderedSet:", "minusOrderedSet:", "intersectOrderedSet:", "filterUsingPredicate:"],
  ...["sortUsingComparator:", "sortWithOptions:usingComparator:", "sortUsingDescriptors:"],
  "sortRange:options:usingComparator:",
];
interface Proxy {
  readonly state: ObjectState;
  readonly relationship: RelationshipState;
}

/** The collections to-many relationships hold, and the ones that change them with notifications. */
export function installRelationshipCollections(properties: Properties): void {
  installFaulting(properties);
  const proxies = new Table<Proxy>(ProxyClass.Set);
  installProxy(properties, proxies, ProxyClass.Set, Base.Set, SET_EDITS);
  installProxy(properties, proxies, ProxyClass.OrderedSet, Base.OrderedSet, ORDERED_EDITS);
  const { host, states } = properties.objects;
  for (const [selector, name, ordered] of [
    ["mutableSetValueForKey:", ProxyClass.Set, false],
    ["mutableOrderedSetValueForKey:", ProxyClass.OrderedSet, true],
  ] as const)
    host.method(CdClass.Object, false, selector, async (self, args) => {
      const state = states.of(self),
        relationship = properties.relationship(state, host.text(args(Argument.First)));
      if (relationship.ordered !== ordered)
        throw invalid(`${selector} does not suit relationship '${relationship.name}'`);
      const collection = await properties.objects.value(state, relationship.name);
      const proxy = host.make(name);
      proxies.set(proxy, { state, relationship });
      host.retain(self);
      host.share(proxy, host.items(collection));
      return proxy;
    });
}
/** Managed objects are equal only to themselves, which spares comparing every member. */
function installFaulting({ objects }: Properties): void {
  const { host } = objects,
    { registry } = host.core;
  for (const [name, base] of [
    [FaultingClass.Set, Base.Set],
    [FaultingClass.OrderedSet, Base.OrderedSet],
  ] as const) {
    registry.hostClass(name, base, registry.record(host.classNamed(base)).size);
    host.method(name, false, "containsObject:", (self, args) =>
      Number(host.items(self).includes(args(Argument.First))),
    );
    host.method(name, false, "addObject:", (self, args) => {
      const object = args(Argument.First),
        list = host.items(self);
      if (!object) throw invalid("Attempt to insert nil into a relationship");
      if (!list.includes(object)) list.push(host.retain(object));
    });
    host.method(name, false, "removeObject:", (self, args) => {
      const list = host.items(self),
        at = list.indexOf(args(Argument.First));
      if (at < 0) return undefined;
      const [removed = 0] = list.splice(at, 1);
      return host.release(removed);
    });
  }
  host.method(FaultingClass.Set, false, "member:", (self, args) => {
    const object = args(Argument.First);
    return host.items(self).includes(object) ? object : 0;
  });
}
function installProxy(
  properties: Properties,
  proxies: Table<Proxy>,
  name: string,
  base: string,
  edits: readonly string[],
): void {
  const { objects, relationships } = properties,
    { host } = objects,
    { registry } = host.core;
  const parent = host.classNamed(base);
  registry.hostClass(name, base, registry.record(parent).size);
  const follow = async (self: number, { state, relationship }: Proxy) =>
    host.share(self, host.items(await objects.value(state, relationship.name)));
  host.method(name, false, "containsObject:", (self, args) =>
    Number(host.items(self).includes(args(Argument.First))),
  );
  host.method(name, false, "addObject:", async (self, args) => {
    const proxy = proxies.of(self);
    await relationships.add(proxy.state, proxy.relationship, [args(Argument.First)]);
    await follow(self, proxy);
  });
  host.method(name, false, "removeObject:", async (self, args) => {
    const proxy = proxies.of(self);
    await relationships.remove(proxy.state, proxy.relationship, [args(Argument.First)]);
    await follow(self, proxy);
  });
  // Every other change happens on a plain copy, whose result the relationship then takes.
  for (const selector of edits)
    if (host.lookup(parent, selector))
      host.method(name, false, selector, async (self, args) => {
        const proxy = proxies.of(self),
          words = Array.from({ length: ARGUMENT_WORDS }, (_, index) => args(index)),
          copy = host.alloc(base);
        host.items(copy).push(...host.items(self).map(host.retain));
        await host.send(copy, selector, words);
        await relationships.replace(proxy.state, proxy.relationship, [...host.items(copy)]);
        await host.release(copy);
        await follow(self, proxy);
      });
  host.method(name, false, "dealloc", async (self) => {
    const proxy = proxies.find(self);
    proxies.delete(self);
    host.share(self, []);
    await callImplementation(host.lookup(parent, "dealloc"), self, () => 0);
    if (proxy) await host.release(proxy.state.pointer);
  });
}
