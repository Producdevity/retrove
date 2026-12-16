import type { FoundationHost } from "../../objc/host";
interface HierarchyHost extends Pick<FoundationHost, "method"> {
  children(pointer: number): number[];
  /** Adds the child and runs `arrange` before its controller hears that it appeared. */
  attach(parent: number, child: number, arrange: () => void): Promise<void>;
}
const VIEW_CLASS = "UIView";

function installInsertion(host: HierarchyHost): void {
  const insert = (parent: number, child: number, position: (siblings: number[]) => number) =>
    host.attach(parent, child, () => {
      const children = host.children(parent);
      children.splice(children.indexOf(child), 1);
      children.splice(position(children), 0, child);
    });
  host.method(VIEW_CLASS, false, "insertSubview:atIndex:", (self, args) => {
    const index = Math.max(args(1) | 0, 0);
    return insert(self, args(0), (siblings) => Math.min(index, siblings.length));
  });
  for (const [selector, offset] of [
    ["insertSubview:belowSubview:", 0],
    ["insertSubview:aboveSubview:", 1],
  ] as const)
    host.method(VIEW_CLASS, false, selector, async (self, args) => {
      const [child, sibling] = [args(0), args(1)];
      if (child === sibling) return;
      await insert(self, child, (siblings) => {
        const index = siblings.indexOf(sibling);
        return index < 0 ? siblings.length : index + offset;
      });
    });
}
export function installViewOrdering(host: HierarchyHost): void {
  installInsertion(host);
  for (const [selector, front] of [
    ["bringSubviewToFront:", true],
    ["sendSubviewToBack:", false],
  ] as const)
    host.method(VIEW_CLASS, false, selector, (self, args) => {
      const children = host.children(self),
        child = args(0),
        index = children.indexOf(child);
      if (index < 0) return;
      children.splice(index, 1);
      if (front) children.push(child);
      else children.unshift(child);
    });
  host.method(VIEW_CLASS, false, "exchangeSubviewAtIndex:withSubviewAtIndex:", (self, args) => {
    const children = host.children(self),
      first = children[args(0)],
      second = children[args(1)];
    if (first === undefined || second === undefined) return;
    children[args(0)] = second;
    children[args(1)] = first;
  });
}
