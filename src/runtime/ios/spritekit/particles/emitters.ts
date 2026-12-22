import type { ActionObjects } from "../actions/action-objects";
import type { ActionScheduler } from "../actions/scheduler";
import { copySpec } from "../actions/spec";
import type { SkHost } from "../host";
import { contentOf, type NodeState } from "../nodes/node-state";
import type { NodeStore } from "../nodes/store";
import type { EmitterContent } from "./emitter";
import { moveParticle, newLifetime, newParticle, startParticle, type Particle } from "./simulation";

/** How finely particles that run actions are moved when much time passes at once. */
const ACTION_STEP = 0.03;
/** Dead particles kept for new ones. */
const POOL_LIMIT = 1024;

const paused = (node: NodeState | undefined): boolean =>
  node !== undefined && (node.paused || paused(node.parent));

/** Makes, moves and removes the particles of every SKEmitterNode. */
export class Emitters {
  readonly #emitters = new Set<NodeState>();
  readonly #pool: Particle[] = [];
  constructor(
    private readonly host: SkHost,
    private readonly store: NodeStore,
    private readonly actions: ActionObjects,
    private readonly scheduler: ActionScheduler,
  ) {}

  add(node: NodeState): void {
    this.#emitters.add(node);
  }
  /** Ends an emitter that is going away. */
  async remove(node: NodeState): Promise<void> {
    this.#emitters.delete(node);
    await this.reset(contentOf(node, "emitter"));
  }
  async reset(content: EmitterContent): Promise<void> {
    content.made = content.due = 0;
    for (const particle of content.particles.splice(0)) await this.#recycle(particle);
  }
  /** Lets time pass for the emitters below a scene. */
  async advanceAll(root: NodeState, seconds: number): Promise<void> {
    for (const node of this.#emitters) if (node.root === root) await this.advance(node, seconds);
  }
  async advance(node: NodeState, seconds: number): Promise<void> {
    if (paused(node) || seconds <= 0) return;
    const content = contentOf(node, "emitter");
    if (content.target && this.store.peek(content.target.pointer) !== content.target)
      content.target = undefined;
    if (!content.action) return this.#step(node, content, seconds);
    for (let left = seconds; left > 0; left -= ACTION_STEP)
      await this.#step(node, content, Math.min(left, ACTION_STEP));
  }

  async #step(node: NodeState, content: EmitterContent, seconds: number): Promise<void> {
    const { particles } = content;
    let kept = 0;
    for (const [index, particle] of particles.entries()) {
      moveParticle(content, particle, seconds);
      if (content.action) await this.scheduler.evaluate(particle.node, seconds);
      // A block of the action may have reset the emitter.
      if (particles[index] !== particle) return;
      if (particle.age < particle.life && !particle.node.hidden) particles[kept++] = particle;
      else await this.#recycle(particle);
    }
    particles.length = kept;
    await this.#emit(node, content, seconds);
  }
  /** Makes the particles that were due during the last `seconds`, each at its own time. */
  async #emit(node: NodeState, content: EmitterContent, seconds: number): Promise<void> {
    const { limit } = content,
      rate = content.settings.particleBirthRate;
    if (rate <= 0) return;
    content.due += rate * seconds;
    for (; content.due >= 1; content.due--) {
      if (limit > 0 && content.made >= limit) {
        content.due = 0;
        return;
      }
      content.made++;
      const age = Math.min(seconds, (content.due - 1) / rate),
        life = newLifetime(content);
      if (age >= life) continue;
      const particle = this.#pool.pop() ?? newParticle();
      particle.life = life;
      startParticle(node, content, particle);
      content.particles.push(particle);
      if (age > 0) moveParticle(content, particle, age);
      if (content.action) await this.#run(particle, content.action, age);
    }
  }
  async #run({ node }: Particle, action: number, age: number): Promise<void> {
    await this.scheduler.run(node, copySpec(this.actions.spec(action)), { action });
    // The first pass starts an action without taking time.
    await this.scheduler.evaluate(node, 0);
    if (age > 0) await this.scheduler.evaluate(node, age);
  }
  async #recycle(particle: Particle): Promise<void> {
    const { node, sprite } = particle;
    if (node.actions.length) await this.scheduler.drop(node);
    if (sprite.texture) await this.host.release(sprite.texture);
    sprite.texture = 0;
    if (this.#pool.length < POOL_LIMIT) this.#pool.push(particle);
  }
}
