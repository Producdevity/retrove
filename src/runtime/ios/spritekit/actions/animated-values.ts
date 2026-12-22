import type { NodeState } from "../nodes/node-state";
import { Animated, type AnimatedName } from "./spec";

/** Sizes belong to sprites only; on other nodes the resize actions do nothing. */
export function animatedValue(node: NodeState, name: AnimatedName): number {
  if (name === Animated.Width || name === Animated.Height)
    return node.content?.kind === "sprite" ? node.content[name] : 0;
  return node[name];
}
export function setAnimatedValue(node: NodeState, name: AnimatedName, value: number): void {
  if (name === Animated.Width || name === Animated.Height) {
    if (node.content?.kind === "sprite") node.content[name] = value;
  } else node[name] = value;
}
