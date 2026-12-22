import type { Point } from "../../uikit/touch/view-data";
import { SkClass } from "../constants";
import { floatsMethod, type SkHost } from "../host";
import { convertPoint, type NodeGeometry } from "../nodes/geometry";
import { Matrix } from "../nodes/matrix";
import { contentOf, type NodeState } from "../nodes/node-state";
import type { NodeStore } from "../nodes/store";
import type { Presenter } from "./presenter";
import { mapPoint, sceneToView, type Extent } from "./scene-space";
import type { ViewState } from "./view-state";
import type { Views } from "./views";

const BEGAN = "touchesBegan:withEvent:";
const MOVED = "touchesMoved:withEvent:";
const PHASES = [BEGAN, MOVED, "touchesEnded:withEvent:", "touchesCancelled:withEvent:"];
const POINT_WORDS = 2;

/** Hands an SKView's touches to the nodes under them. */
export class NodeTouches {
  /** The node each touch began in, retained until the touch ends. */
  readonly #targets = new Map<number, number>();
  /** Views whose nodes are handling touches right now. */
  readonly #busy = new Set<number>();
  constructor(
    private readonly host: SkHost,
    private readonly store: NodeStore,
    private readonly views: Views,
    private readonly presenter: Presenter,
    private readonly geometry: NodeGeometry,
  ) {}

  install(): void {
    const { host, store, views } = this;
    host.method(SkClass.Node, false, "nextResponder", (self) => {
      const { parent, content } = store.of(self);
      return parent?.pointer ?? (content?.kind === "scene" ? (content.view?.pointer ?? 0) : 0);
    });
    for (const selector of PHASES)
      host.method(SkClass.View, false, selector, (self, args) =>
        this.#deliver(views.of(self), selector, args(0), args(1)),
      );
    for (const [selector, inView] of [
      ["locationInNode:", "locationInView:"],
      ["previousLocationInNode:", "previousLocationInView:"],
    ] as const)
      floatsMethod(host, "UITouch", false, selector, (touch, args) =>
        this.#location(touch, store.of(args(0)), inView),
      );
  }

  async #deliver(view: ViewState, selector: string, touches: number, event: number): Promise<void> {
    const { host } = this;
    if (this.#busy.has(view.pointer)) {
      // No node handled the touch, so it came back up the responder chain through the scene.
      const next = await host.object(view.pointer, "nextResponder");
      if (next) await host.send(next, selector, [touches, event]);
      return;
    }
    this.#busy.add(view.pointer);
    try {
      const groups = new Map<number, number[]>();
      for (const touch of [...host.items(touches)]) {
        const target =
          selector === BEGAN ? await this.#begin(view, touch) : this.#targets.get(touch);
        if (target) groups.set(target, [...(groups.get(target) ?? []), touch]);
      }
      for (const [target, group] of groups)
        await host.send(target, selector, [await this.#set(touches, group), event]);
    } finally {
      this.#busy.delete(view.pointer);
      if (selector !== BEGAN && selector !== MOVED) await this.#end(touches);
    }
  }
  async #set(touches: number, group: readonly number[]): Promise<number> {
    const { host } = this;
    if (group.length === host.items(touches).length) return touches;
    return host.object(host.classNamed("NSSet"), "setWithArray:", [host.array(group)]);
  }
  async #end(touches: number): Promise<void> {
    for (const touch of [...this.host.items(touches)]) {
      const target = this.#targets.get(touch);
      this.#targets.delete(touch);
      if (target) await this.host.release(target);
    }
  }
  /** Finds the front node under a new touch that takes touches, or else the scene. */
  async #begin(view: ViewState, touch: number): Promise<number> {
    const { scene } = view;
    if (!scene) return 0;
    const point = await this.#location(touch, scene, "locationInView:");
    const node =
      this.geometry.hits(scene, point).find(({ interactive }) => interactive) ??
      (scene.interactive ? scene : undefined);
    if (!node) return 0;
    this.#targets.set(touch, this.host.retain(node.pointer));
    return node.pointer;
  }
  async #location(touch: number, node: NodeState, selector: string): Promise<Point> {
    const { host } = this,
      { root } = node;
    const pointer = await host.object(touch, "view"),
      view = this.views.peek(pointer);
    const [x = 0, y = 0] = await host.floats(touch, selector, [pointer], POINT_WORDS);
    if (root.content?.kind !== "scene") return [x, y];
    const scene = contentOf(root, "scene"),
      extent: Extent = view ? this.presenter.extent(view) : scene;
    const inScene = new Matrix().invert(sceneToView(root, scene, extent));
    return convertPoint(mapPoint(inScene, [x, y]), root, node);
  }
}
