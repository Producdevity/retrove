import type { SkHost } from "../host";
import type { NodeState } from "./node-state";

type TreeHost = Pick<SkHost, "invalid" | "retain" | "release" | "overrides" | "send">;

/** Adds a child, which its parent retains. A node has one parent at a time. */
export function insertChild(
  host: TreeHost,
  parent: NodeState,
  child: NodeState | undefined,
  index = parent.children.length,
): void {
  if (!child) return host.invalid("Attempted to add nil node to parent");
  if (child.parent) return host.invalid("Attempted to add a SKNode which already has a parent");
  if (parent.within(child)) return host.invalid("Attempted to add a node to its own descendant");
  if (index > parent.children.length)
    return host.invalid(`Attempted to insert a child at ${index} beyond the last child`);
  host.retain(child.pointer);
  child.parent = parent;
  parent.children.splice(index, 0, child);
}

/** Takes a node out of its parent and drops the parent's reference. */
export async function detach(host: TreeHost, node: NodeState): Promise<void> {
  const { parent } = node;
  if (!parent) return;
  const index = parent.children.indexOf(node);
  if (index >= 0) parent.children.splice(index, 1);
  node.parent = undefined;
  await host.release(node.pointer);
}

export async function removeAllChildren(host: TreeHost, node: NodeState): Promise<void> {
  const children = node.children.splice(0);
  for (const child of children) child.parent = undefined;
  for (const child of children) await host.release(child.pointer);
}

/** Removes a node as the app would, through its own removeFromParent when it has one. */
export async function removeFromParent(host: TreeHost, node: NodeState): Promise<void> {
  if (host.overrides(node.pointer, "removeFromParent"))
    await host.send(node.pointer, "removeFromParent");
  else await detach(host, node);
}
