import type { HostMethod } from "../../objc/host";
import type { ActionScheduler } from "../actions/scheduler";
import { SkClass } from "../constants";
import { float, floatsMethod, pointArgument, Properties, type SkHost } from "../host";
import { convertPoint, type NodeGeometry } from "./geometry";
import type { NodeState } from "./node-state";
import { findNodes, parseSearch, type Search } from "./search";
import type { NodeStore } from "./store";
import { detach, insertChild, removeAllChildren } from "./tree";

const CLASS = SkClass.Node;
const POINT_WORDS = 2;
const ISA_SUPERCLASS_OFFSET = 4;
const SEARCH_CACHE_LIMIT = 256;

function installProperties(host: SkHost, store: NodeStore, geometry: NodeGeometry): void {
  const properties = new Properties<NodeState>(host, CLASS, (self) => store.of(self));
  properties.floats(
    "position",
    POINT_WORDS,
    (node) => [node.x, node.y],
    (node, [x = 0, y = 0]) => {
      node.x = x;
      node.y = y;
    },
  );
  for (const [name, field] of [
    ["zPosition", "z"],
    ["zRotation", "rotation"],
    ["xScale", "xScale"],
    ["yScale", "yScale"],
    ["alpha", "alpha"],
    ["speed", "speed"],
  ] as const)
    properties.float(
      name,
      (node) => node[field],
      (node, value) => {
        node[field] = value;
      },
    );
  for (const [name, getter, field] of [
    ["hidden", "isHidden", "hidden"],
    ["paused", "isPaused", "paused"],
    ["userInteractionEnabled", "isUserInteractionEnabled", "interactive"],
  ] as const)
    properties.flag(
      name,
      (node) => node[field],
      (node, value) => {
        node[field] = value;
      },
      getter,
    );
  properties.method("setScale:", (self, args) => {
    const node = store.of(self);
    node.xScale = node.yScale = float(args, 0);
  });
  properties.method("name", (self) => {
    const { name } = store.of(self);
    return name === undefined ? 0 : host.string(name);
  });
  properties.method("setName:", (self, args) => {
    store.of(self).name = args(0) ? host.text(args(0)) : undefined;
  });
  properties.method("userData", (self) => store.of(self).userData);
  properties.method("setUserData:", async (self, args) => {
    const node = store.of(self),
      previous = node.userData;
    node.userData = args(0) && host.retain(args(0));
    if (previous) await host.release(previous);
  });
  floatsMethod(host, CLASS, false, "frame", (self) => geometry.frame(store.of(self)));
}

function installTree(host: SkHost, store: NodeStore): void {
  const method = (selector: string, implementation: HostMethod) =>
    host.method(CLASS, false, selector, implementation);
  method("addChild:", (self, args) => insertChild(host, store.of(self), store.optional(args(0))));
  method("insertChild:atIndex:", (self, args) =>
    insertChild(host, store.of(self), store.optional(args(0)), args(1)),
  );
  method("removeFromParent", (self) => detach(host, store.of(self)));
  method("removeAllChildren", (self) => removeAllChildren(host, store.of(self)));
  method("removeChildrenInArray:", async (self, args) => {
    const node = store.of(self);
    for (const pointer of [...host.items(args(0))]) {
      const child = store.of(pointer);
      if (child.parent !== node) host.invalid("The node is not a child of the receiver");
      await detach(host, child);
    }
  });
  method("children", (self) => host.array(store.of(self).children.map((child) => child.pointer)));
  method("parent", (self) => store.of(self).parent?.pointer ?? 0);
  method("scene", (self) => {
    const { root } = store.of(self);
    return root.content?.kind === "scene" ? root.pointer : 0;
  });
  method("inParentHierarchy:", (self, args) => {
    const parent = store.optional(args(0));
    return Number(Boolean(parent && store.of(self).parent?.within(parent)));
  });
}

/** Finds nodes with parsed searches kept, since games look the same names up every frame. */
export class NodeFinder {
  readonly #searches = new Map<string, Search>();
  constructor(private readonly host: Pick<SkHost, "read" | "core">) {}
  find(node: NodeState, name: string): Generator<NodeState> {
    let search = this.#searches.get(name);
    if (!search) {
      if (this.#searches.size >= SEARCH_CACHE_LIMIT) this.#searches.clear();
      search = parseSearch(name, (found) => this.#classNames(found));
      this.#searches.set(name, search);
    }
    return findNodes(node, search);
  }
  #classNames({ pointer }: NodeState): string[] {
    const { registry } = this.host.core;
    const names: string[] = [];
    for (let at = this.host.read(pointer); at; at = this.host.read(at + ISA_SUPERCLASS_OFFSET)) {
      const name = registry.record(at).name;
      names.push(name);
      if (name === CLASS) break;
    }
    return names;
  }
}

function installSearches(host: SkHost, store: NodeStore, finder: NodeFinder): void {
  host.method(CLASS, false, "childNodeWithName:", (self, args) => {
    const [found] = finder.find(store.of(self), host.text(args(0)));
    return found?.pointer ?? 0;
  });
  host.method(CLASS, false, "enumerateChildNodesWithName:usingBlock:", async (self, args) => {
    const found = [...finder.find(store.of(self), host.text(args(0)))];
    const block = args(1),
      stop = host.core.memory.zero(1);
    // The block may remove nodes from the tree, and with them their last references.
    for (const { pointer } of found) host.retain(pointer);
    try {
      for (const { pointer } of found) {
        await host.callBlock(block, [pointer, stop]);
        if (host.core.memory.bytes(stop, 1)[0]) break;
      }
    } finally {
      host.core.guest.heap.free(stop);
      for (const { pointer } of found) await host.release(pointer);
    }
  });
}

function installGeometry(host: SkHost, store: NodeStore, geometry: NodeGeometry): void {
  floatsMethod(host, CLASS, false, "calculateAccumulatedFrame", (self) =>
    geometry.accumulatedFrame(store.of(self)),
  );
  host.method(CLASS, false, "containsPoint:", (self, args) =>
    Number(geometry.contains(store.of(self), pointArgument(args))),
  );
  host.method(CLASS, false, "nodeAtPoint:", (self, args) => {
    const [front] = geometry.hits(store.of(self), pointArgument(args));
    return front?.pointer ?? self;
  });
  host.method(CLASS, false, "nodesAtPoint:", (self, args) =>
    host.array(geometry.hits(store.of(self), pointArgument(args)).map(({ pointer }) => pointer)),
  );
  host.method(CLASS, false, "intersectsNode:", (self, args) =>
    Number(geometry.intersects(store.of(self), store.of(args(0)))),
  );
  for (const [selector, outward] of [
    ["convertPoint:toNode:", true],
    ["convertPoint:fromNode:", false],
  ] as const)
    floatsMethod(host, CLASS, false, selector, (self, args) => {
      const node = store.of(self),
        other = store.of(args(POINT_WORDS));
      return outward
        ? convertPoint(pointArgument(args), node, other)
        : convertPoint(pointArgument(args), other, node);
    });
}

/** SKNode, apart from its actions. `release` drops what a node's content retains. */
export function installNode(
  host: SkHost,
  store: NodeStore,
  finder: NodeFinder,
  geometry: NodeGeometry,
  scheduler: ActionScheduler,
  release: (node: NodeState) => Promise<void>,
): void {
  host.method(CLASS, true, "node", async (self) =>
    host.autorelease(await host.object(host.alloc(self), "init")),
  );
  installProperties(host, store, geometry);
  installTree(host, store);
  installSearches(host, store, finder);
  installGeometry(host, store, geometry);
  host.method(CLASS, false, "dealloc", async (self) => {
    const node = store.peek(self);
    if (node) {
      await scheduler.drop(node);
      await removeAllChildren(host, node);
      await release(node);
      if (node.userData) await host.release(node.userData);
      store.forget(self);
    }
    await host.deallocAs("UIResponder", self);
  });
}
