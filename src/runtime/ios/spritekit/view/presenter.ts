import { ScaleMode } from "../constants";
import { doubleWords, floatBits } from "../../abi/scalars";
import type { SkHost } from "../host";
import { contentOf, type NodeState } from "../nodes/node-state";
import type { FrameLinks } from "./frame-links";
import type { Extent } from "./scene-space";
import type { Transition } from "./transitions";
import type { ViewState } from "./view-state";

const MILLISECONDS_PER_SECOND = 1000;
const now = () => performance.now() / MILLISECONDS_PER_SECOND;

/** Presents scenes in views and runs their frames. */
export class Presenter {
  constructor(
    private readonly host: SkHost,
    private readonly links: FrameLinks,
    /** Runs the actions, and what else moves by itself, of a scene. */
    private readonly animate: (scene: NodeState, seconds: number) => Promise<void>,
    /** Runs the physics of a scene. */
    private readonly simulate: (scene: NodeState, seconds: number) => Promise<void>,
    /** Draws the view's scenes; the counterpart of the update half of a frame. */
    private readonly render: (view: ViewState) => Promise<void>,
  ) {}

  extent({ pointer }: ViewState): Extent {
    return this.host.core.late.input().drawableGeometry(pointer);
  }
  /** Changes a scene's size and tells the scene about it. */
  async resize(node: NodeState, { width, height }: Extent): Promise<void> {
    const scene = contentOf(node, "scene"),
      previous = [scene.width, scene.height];
    if (scene.width === width && scene.height === height) return;
    scene.width = width;
    scene.height = height;
    await this.#tell(node, "didChangeSize:", previous.map(floatBits));
  }
  /** Calls a scene's callback, which does nothing unless the app's class overrides it. */
  async #tell({ pointer }: NodeState, selector: string, args: number[] = []): Promise<void> {
    if (this.host.overrides(pointer, selector)) await this.host.send(pointer, selector, args);
  }

  async present(
    view: ViewState,
    scene: NodeState | undefined,
    transition: Transition | undefined,
  ): Promise<void> {
    const { host } = this;
    if (scene === view.scene) return;
    await this.#finish(view);
    if (scene) {
      host.retain(scene.pointer);
      const { view: other } = contentOf(scene, "scene");
      if (other) await this.#leave(other, scene);
    }
    // The callbacks before and after this may present scenes themselves, and find the view whole.
    const { scene: outgoing, running } = view;
    if (scene && scene === outgoing) return host.release(scene.pointer);
    view.scene = scene;
    view.running = undefined;
    view.stale = true;
    if (running) await this.#remove(view, running.outgoing);
    if (outgoing) {
      if (scene && view.scene === scene && transition && transition.duration > 0)
        view.running = { transition, outgoing, elapsed: 0 };
      else await this.#remove(view, outgoing);
    }
    if (scene && view.scene === scene) await this.#enter(view, scene);
  }
  async #enter(view: ViewState, scene: NodeState): Promise<void> {
    const content = contentOf(scene, "scene");
    content.view = view;
    if (content.scaleMode === ScaleMode.ResizeFill) await this.resize(scene, this.extent(view));
    if (view.scene !== scene) return;
    await this.links.start(view);
    await this.#tell(scene, "didMoveToView:", [view.pointer]);
  }
  /** A scene that is still shown by another view goes there no longer. */
  async #leave(view: ViewState, scene: NodeState): Promise<void> {
    if (view.running) await this.#finish(view);
    if (view.scene !== scene) return;
    view.scene = undefined;
    await this.#remove(view, scene);
  }
  /** Lets go of a scene that is no longer shown. */
  async #remove(view: ViewState, scene: NodeState): Promise<void> {
    await this.#tell(scene, "willMoveFromView:", [view.pointer]);
    const content = contentOf(scene, "scene");
    if (content.view === view && view.scene !== scene) content.view = undefined;
    await this.host.release(scene.pointer);
  }
  async #finish(view: ViewState): Promise<void> {
    const { running } = view;
    if (!running) return;
    view.running = undefined;
    await this.#remove(view, running.outgoing);
  }
  /** Ends everything a deallocated view was doing. */
  async close(view: ViewState): Promise<void> {
    await this.links.stop(view);
    const { scene, running } = view;
    view.scene = view.running = undefined;
    for (const shown of [running?.outgoing, scene])
      if (shown) {
        contentOf(shown, "scene").view = undefined;
        await this.host.release(shown.pointer);
      }
    view.surface?.close();
    view.surface = undefined;
  }

  async frame(view: ViewState): Promise<void> {
    if (view.busy || !(await this.host.object(view.pointer, "window"))) return;
    view.busy = true;
    try {
      if (!view.paused) await this.#update(view);
      await this.render(view);
    } finally {
      view.busy = false;
    }
  }
  async #update(view: ViewState): Promise<void> {
    const time = now(),
      seconds = view.last === undefined ? 0 : time - view.last;
    view.last = time;
    view.stale = true;
    const { running, scene } = view;
    if (running) {
      const { transition, outgoing } = running;
      running.elapsed += seconds;
      if (!transition.pausesOutgoing) await this.#run(view, outgoing, time, seconds);
      if (!transition.pausesIncoming && scene) await this.#run(view, scene, time, seconds);
      if (running === view.running && running.elapsed >= transition.duration)
        await this.#finish(view);
    } else if (scene) await this.#run(view, scene, time, seconds);
  }
  /** One pass of the documented frame: update, actions, physics, each followed by its callback. */
  async #run(view: ViewState, scene: NodeState, time: number, seconds: number): Promise<void> {
    const { pointer } = scene;
    const shown = () => scene === view.scene || scene === view.running?.outgoing;
    this.host.retain(pointer);
    try {
      const content = contentOf(scene, "scene");
      if (content.scaleMode === ScaleMode.ResizeFill) await this.resize(scene, this.extent(view));
      await this.#tell(scene, "update:", [...doubleWords(time)]);
      if (shown()) await this.animate(scene, seconds);
      if (shown()) await this.#tell(scene, "didEvaluateActions");
      if (shown()) await this.simulate(scene, seconds);
      if (shown()) await this.#tell(scene, "didSimulatePhysics");
    } finally {
      await this.host.release(pointer);
    }
  }
}
