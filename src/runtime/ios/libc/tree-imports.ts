import { read32, write32, type GuestMemory } from "../../memory/guest-memory";
import type { GuestHeap } from "./guest-imports";
import type { CallGuest, SystemImport } from "./system/types";

/** A node is {key, left, right}; callers only read the key through the returned pointer. */
const Node = { Key: 0, Left: 4, Right: 8, Bytes: 12 } as const;
const Visit = { Preorder: 0, Postorder: 1, Endorder: 2, Leaf: 3 } as const;
const Arg = { Key: 0, Root: 1, Compare: 2 } as const;

interface Position {
  /** The guest address holding the pointer to the node, or to the empty slot. */
  readonly link: number;
  readonly parent: number;
}

/** tsearch, tfind, tdelete and twalk over an unbalanced search tree kept in the guest heap. */
export function treeImports(
  cpu: GuestMemory,
  heap: GuestHeap,
  callGuest: CallGuest,
): Record<string, SystemImport> {
  const field = (node: number, offset: number): number => read32(cpu, node + offset);
  const locate = async (a: (n: number) => number): Promise<Position> => {
    let link = a(Arg.Root),
      parent = 0;
    for (let node = read32(cpu, link); node; node = read32(cpu, link)) {
      const result = (await callGuest(a(Arg.Compare), [a(Arg.Key), field(node, Node.Key)])) | 0;
      if (!result) break;
      parent = node;
      link = node + (result < 0 ? Node.Left : Node.Right);
    }
    return { link, parent };
  };
  /** Unlinks the node at `link`; a node with two children is replaced by its in-order successor. */
  const unlink = (link: number, node: number): void => {
    const left = field(node, Node.Left),
      right = field(node, Node.Right);
    if (!left || !right) {
      write32(cpu, link, left || right);
      return;
    }
    let parent = node,
      successor = right;
    while (field(successor, Node.Left)) {
      parent = successor;
      successor = field(successor, Node.Left);
    }
    if (parent !== node) {
      write32(cpu, parent + Node.Left, field(successor, Node.Right));
      write32(cpu, successor + Node.Right, right);
    }
    write32(cpu, successor + Node.Left, left);
    write32(cpu, link, successor);
  };
  const walk = async (node: number, action: number, level: number): Promise<void> => {
    const left = field(node, Node.Left),
      right = field(node, Node.Right);
    if (!left && !right) {
      await callGuest(action, [node, Visit.Leaf, level]);
      return;
    }
    await callGuest(action, [node, Visit.Preorder, level]);
    if (left) await walk(left, action, level + 1);
    await callGuest(action, [node, Visit.Postorder, level]);
    if (right) await walk(right, action, level + 1);
    await callGuest(action, [node, Visit.Endorder, level]);
  };
  let rootMarker = 0;
  return {
    _tsearch: async (a) => {
      if (!a(Arg.Root)) return 0;
      const { link } = await locate(a),
        existing = read32(cpu, link);
      if (existing) return existing;
      const node = heap.zero(Node.Bytes);
      if (!node) return 0;
      write32(cpu, node + Node.Key, a(Arg.Key));
      write32(cpu, link, node);
      return node;
    },
    _tfind: async (a) => (a(Arg.Root) ? read32(cpu, (await locate(a)).link) : 0),
    _tdelete: async (a) => {
      if (!a(Arg.Root)) return 0;
      const { link, parent } = await locate(a),
        node = read32(cpu, link);
      if (!node) return 0;
      unlink(link, node);
      heap.free(node);
      return parent || (rootMarker ||= heap.zero(Node.Bytes));
    },
    _twalk: async (a) => {
      if (a(0) && a(1)) await walk(a(0), a(1), 0);
    },
  };
}
