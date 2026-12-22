import { SkClass } from "../constants";
import type { SkHost } from "../host";
import { contentOf, type NodeState } from "../nodes/node-state";
import type { BodyState } from "./body";
import { PhysicsWorld } from "./physics-world";
import { BodyStore, ContactStore, JointStore } from "./stores";

/** The physics of every scene. */
export class Physics {
  readonly bodies: BodyStore;
  readonly joints: JointStore;
  readonly contacts: ContactStore;
  readonly #worlds = new Map<number, PhysicsWorld>();
  constructor(readonly host: SkHost) {
    this.bodies = new BodyStore(host);
    this.joints = new JointStore(host);
    this.contacts = new ContactStore(host);
  }

  /** The world of an SKPhysicsWorld object. */
  world(pointer: number): PhysicsWorld {
    let world = this.#worlds.get(pointer);
    if (!world) {
      if (!this.host.isKind(pointer, SkClass.World))
        this.host.invalid("The object is not an SKPhysicsWorld");
      world = new PhysicsWorld(pointer, this.host, this.bodies, this.contacts);
      this.#worlds.set(pointer, world);
    }
    return world;
  }
  forgetWorld(pointer: number): void {
    this.#worlds.delete(pointer);
  }
  /** The world of a scene, which has one from the start. */
  of(scene: NodeState): PhysicsWorld {
    const content = contentOf(scene, "scene");
    if (!content.physics) {
      content.physics = this.world(this.host.alloc(this.host.classNamed(SkClass.World)));
      content.physics.scene = scene;
    }
    return content.physics;
  }
  /** A new world with the settings of another, but without its joints, owned by the caller. */
  copyWorld(pointer: number): number {
    const { gravityX, gravityY, speed, delegate } = this.world(pointer),
      copy = this.world(this.host.alloc(this.host.classNamed(SkClass.World)));
    Object.assign(copy, { gravityX, gravityY, speed, delegate });
    return copy.pointer;
  }
  /** Gives a scene the world it was archived with. */
  async adopt(scene: NodeState, pointer: number): Promise<void> {
    const content = contentOf(scene, "scene"),
      world = this.world(pointer);
    if (content.physics === world) return;
    this.host.retain(pointer);
    await this.#leave(scene);
    world.scene = scene;
    content.physics = world;
  }
  async #leave(scene: NodeState): Promise<void> {
    const content = contentOf(scene, "scene"),
      { physics } = content;
    content.physics = undefined;
    if (!physics) return;
    await physics.close();
    await this.host.release(physics.pointer);
  }
  /** The world a body takes part in. */
  around({ node }: BodyState): PhysicsWorld | undefined {
    const root = node?.root;
    return root?.content?.kind === "scene" ? root.content.physics : undefined;
  }

  /** The physics part of a scene's frame. */
  async simulate(scene: NodeState, seconds: number): Promise<void> {
    if (scene.paused) return;
    // Without bodies there is nothing to do, and the engine is not loaded.
    if (!this.bodies.placed.size && !contentOf(scene, "scene").physics) return;
    await this.of(scene).advance(seconds);
  }
  /** Lets go of what a deallocated node had. */
  async release(node: NodeState): Promise<void> {
    if (node.body) await this.bodies.attach(node, 0);
    if (node.content?.kind === "scene") await this.#leave(node);
  }
}
