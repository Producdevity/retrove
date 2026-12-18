import { comparisonOrder, mergeSorted } from "../host/sorting";
import { allocatorDenied } from "./allocator";
import { Argument, type CoreFoundationFunction, type CoreFoundationHost } from "./types";

const TREE = "CFTree";
const WORD = Uint32Array.BYTES_PER_ELEMENT;
const HEX = 16;
/** Word offsets in CFTreeContext. */
const Context = { Version: 0, Info: 1, Retain: 2, Release: 3, Description: 4 } as const;

interface TreeNode {
  version: number;
  info: number;
  retain: number;
  release: number;
  description: number;
  parent: number;
  children: number[];
}

/** CFTree: nodes that own their children, each carrying a CFTreeContext of caller data. */
export function treeFunctions(host: CoreFoundationHost): Record<string, CoreFoundationFunction> {
  host.hostClass(TREE, "NSObject");
  const nodes = new Map<number, TreeNode>();
  const node = (pointer: number): TreeNode => {
    const found = nodes.get(pointer);
    if (!found) throw new Error("Invalid CFTree.");
    return found;
  };
  const readContext = async (target: TreeNode, context: number): Promise<void> => {
    const word = (slot: number): number => (context ? host.read(context + slot * WORD) : 0);
    Object.assign(target, {
      version: word(Context.Version),
      retain: word(Context.Retain),
      release: word(Context.Release),
      description: word(Context.Description),
    });
    const info = word(Context.Info);
    target.info = target.retain ? await host.callGuest(target.retain, [info]) : info;
  };
  const dropInfo = async (target: TreeNode): Promise<void> => {
    if (target.release) await host.callGuest(target.release, [target.info]);
  };
  const adopt = (parent: number, child: number): void => {
    const target = node(child);
    if (target.parent) throw new Error("CFTree child already has a parent.");
    if (child === parent || ancestors(nodes, parent).includes(child))
      throw new Error("CFTree child would create a cycle.");
    target.parent = parent;
    host.retain(child);
  };
  const detach = async (child: number): Promise<void> => {
    node(child).parent = 0;
    await host.release(child);
  };
  installTreeMethods(host, nodes, node, dropInfo, detach);
  const ops: TreeOperations = { host, nodes, node, readContext, dropInfo, adopt, detach };
  return {
    ...treeCreation(ops),
    ...treeNavigation(ops),
    ...treeContext(ops),
    ...treeEditing(ops),
  };
}

interface TreeOperations {
  readonly host: CoreFoundationHost;
  readonly nodes: Map<number, TreeNode>;
  readonly node: (pointer: number) => TreeNode;
  readonly readContext: (target: TreeNode, context: number) => Promise<void>;
  readonly dropInfo: (target: TreeNode) => Promise<void>;
  readonly adopt: (parent: number, child: number) => void;
  readonly detach: (child: number) => Promise<void>;
}

function treeCreation({
  host,
  nodes,
  readContext,
}: TreeOperations): Record<string, CoreFoundationFunction> {
  return {
    _CFTreeCreate: async (a) => {
      if (allocatorDenied(host, a(0))) return 0;
      const pointer = host.alloc(host.names.get(TREE) ?? 0);
      const target: TreeNode = {
        version: 0,
        info: 0,
        retain: 0,
        release: 0,
        description: 0,
        parent: 0,
        children: [],
      };
      nodes.set(pointer, target);
      await readContext(target, a(1));
      return pointer;
    },
  };
}

function treeNavigation({
  host,
  nodes,
  node,
}: TreeOperations): Record<string, CoreFoundationFunction> {
  return {
    _CFTreeGetParent: (a) => node(a(0)).parent,
    _CFTreeGetNextSibling: (a) => {
      const { parent } = node(a(0));
      const siblings = parent ? node(parent).children : [];
      return siblings[siblings.indexOf(a(0)) + 1] ?? 0;
    },
    _CFTreeGetFirstChild: (a) => node(a(0)).children[0] ?? 0,
    _CFTreeGetChildCount: (a) => node(a(0)).children.length,
    _CFTreeGetChildAtIndex: (a) => node(a(0)).children[a(1)] ?? 0,
    _CFTreeGetChildren: (a) => {
      node(a(0)).children.forEach((child, i) => host.write(a(1) + i * WORD, child));
    },
    _CFTreeApplyFunctionToChildren: async (a) => {
      for (const child of [...node(a(0)).children])
        await host.callGuest(a(1), [child, a(Argument.Third)]);
    },
    _CFTreeFindRoot: (a) => ancestors(nodes, a(0)).at(-1) ?? a(0),
  };
}

function treeContext({
  host,
  node,
  readContext,
  dropInfo,
}: TreeOperations): Record<string, CoreFoundationFunction> {
  return {
    _CFTreeGetContext: (a) => {
      const target = node(a(0));
      [target.version, target.info, target.retain, target.release, target.description].forEach(
        (value, i) => host.write(a(1) + i * WORD, value),
      );
    },
    _CFTreeSetContext: async (a) => {
      const target = node(a(0));
      await dropInfo(target);
      await readContext(target, a(1));
    },
  };
}

function treeEditing({
  host,
  node,
  adopt,
  detach,
}: TreeOperations): Record<string, CoreFoundationFunction> {
  return {
    _CFTreePrependChild: (a) => {
      adopt(a(0), a(1));
      node(a(0)).children.unshift(a(1));
    },
    _CFTreeAppendChild: (a) => {
      adopt(a(0), a(1));
      node(a(0)).children.push(a(1));
    },
    _CFTreeInsertSibling: (a) => {
      const { parent } = node(a(0));
      if (!parent) throw new Error("CFTree has no parent to insert a sibling into.");
      adopt(parent, a(1));
      const siblings = node(parent).children;
      siblings.splice(siblings.indexOf(a(0)) + 1, 0, a(1));
    },
    _CFTreeRemoveAllChildren: async (a) => {
      for (const child of node(a(0)).children.splice(0)) await detach(child);
    },
    _CFTreeRemove: async (a) => {
      const { parent } = node(a(0));
      if (!parent) return;
      const siblings = node(parent).children;
      siblings.splice(siblings.indexOf(a(0)), 1);
      await detach(a(0));
    },
    _CFTreeSortChildren: async (a) => {
      const target = node(a(0));
      target.children = await mergeSorted(target.children, async (left, right) =>
        comparisonOrder(await host.callGuest(a(1), [left, right, a(Argument.Third)])),
      );
    },
  };
}

function ancestors(nodes: ReadonlyMap<number, TreeNode>, pointer: number): number[] {
  const chain: number[] = [];
  for (let parent = nodes.get(pointer)?.parent; parent; parent = nodes.get(parent)?.parent)
    chain.push(parent);
  return chain;
}

function installTreeMethods(
  host: CoreFoundationHost,
  nodes: Map<number, TreeNode>,
  node: (pointer: number) => TreeNode,
  dropInfo: (target: TreeNode) => Promise<void>,
  detach: (child: number) => Promise<void>,
): void {
  host.method(TREE, false, "dealloc", async (self) => {
    const target = node(self);
    for (const child of target.children.splice(0)) await detach(child);
    await dropInfo(target);
    nodes.delete(self);
    host.destroy(self);
  });
  host.method(TREE, false, "description", async (self) => {
    const target = node(self);
    let info = `0x${target.info.toString(HEX)}`;
    if (target.description) {
      const text = await host.callGuest(target.description, [target.info]);
      info = host.text(text);
      await host.release(text);
    }
    return host.autorelease(
      host.makeString(
        `<CFTree 0x${self.toString(HEX)}>{children = ${target.children.length}, info = ${info}}`,
      ),
    );
  });
}
