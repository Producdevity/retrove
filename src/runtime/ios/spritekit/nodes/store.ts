import { SkClass } from "../constants";
import type { SkHost } from "../host";
import { newContent, NodeState, type ContentKind, type NodeContent } from "./node-state";

/** The classes with content of their own, subclasses before their superclasses. */
const CONTENT_CLASSES: readonly (readonly [string, ContentKind])[] = [
  [SkClass.Scene, "scene"],
  [SkClass.Effect, "effect"],
  [SkClass.Crop, "crop"],
  [SkClass.Sprite, "sprite"],
  // A video is a sprite whose picture moves.
  [SkClass.Video, "sprite"],
  [SkClass.Label, "label"],
  [SkClass.Shape, "shape"],
  [SkClass.Emitter, "emitter"],
];

/** The state behind every SKNode the app has made, created when a node is first used. */
export class NodeStore {
  readonly #nodes = new Map<number, NodeState>();
  /** Told about every new node. */
  created: ((node: NodeState) => void) | undefined;
  constructor(private readonly host: Pick<SkHost, "isKind" | "invalid">) {}

  of(pointer: number): NodeState {
    let node = this.#nodes.get(pointer);
    if (!node) {
      if (!this.host.isKind(pointer, SkClass.Node))
        this.host.invalid("The object is not an SKNode");
      node = new NodeState(pointer, this.#content(pointer));
      this.#nodes.set(pointer, node);
      this.created?.(node);
    }
    return node;
  }
  optional(pointer: number): NodeState | undefined {
    return pointer ? this.of(pointer) : undefined;
  }
  peek(pointer: number): NodeState | undefined {
    return this.#nodes.get(pointer);
  }
  forget(pointer: number): void {
    this.#nodes.delete(pointer);
  }
  #content(pointer: number): NodeContent | undefined {
    const entry = CONTENT_CLASSES.find(([name]) => this.host.isKind(pointer, name));
    return entry && newContent(entry[1]);
  }
}
