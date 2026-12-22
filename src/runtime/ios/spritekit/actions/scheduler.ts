import type { SkHost } from "../host";
import type { NodeState } from "../nodes/node-state";
import { ActionRunner, type ActionEnvironment, type Call } from "./runner";
import type { ActionSpec } from "./spec";

export interface RunOptions {
  readonly key?: string | undefined;
  /** The SKAction the spec came from. */
  readonly action?: number;
  readonly completion?: number;
}

/** Starts, stops and advances the actions of every node. */
export class ActionScheduler {
  /** Reused every frame. */
  readonly #running: ActionRunner[] = [];
  constructor(
    private readonly host: Pick<
      SkHost,
      "retain" | "release" | "copyBlock" | "callBlock" | "releaseBlock"
    >,
    private readonly environment: ActionEnvironment,
  ) {}

  /** Runs `spec`, which must not change later except through the runner's own handle. */
  async run(
    node: NodeState,
    spec: ActionSpec,
    { key, action = 0, completion = 0 }: RunOptions = {},
  ): Promise<void> {
    const { host } = this;
    const held = action && host.retain(action);
    const block = completion && (await host.copyBlock(completion));
    if (key !== undefined) await this.removeKey(node, key);
    node.actions.push(
      new ActionRunner(node, spec, key, held, block, (object) => host.retain(object)),
    );
  }
  find(node: NodeState, key: string): ActionRunner | undefined {
    return node.actions.find((runner) => runner.key === key);
  }
  async removeKey(node: NodeState, key: string): Promise<void> {
    const runner = this.find(node, key);
    if (runner) await this.#cancel(runner);
  }
  async removeAll(node: NodeState): Promise<void> {
    for (const runner of [...node.actions]) await this.#cancel(runner);
  }
  async #cancel(runner: ActionRunner): Promise<void> {
    if (runner.cancelled) return;
    this.#forget(runner);
    await runner.cancel()?.(this.environment);
    if (!runner.busy) await this.#dispose(runner);
  }
  /** Ends every action of a node that is going away. */
  async drop(node: NodeState): Promise<void> {
    for (const runner of node.actions.splice(0)) {
      runner.cancelled = true;
      if (!runner.busy) await this.#dispose(runner);
    }
  }
  #forget(runner: ActionRunner): void {
    const { actions } = runner.node,
      index = actions.indexOf(runner);
    if (index >= 0) actions.splice(index, 1);
  }
  async #dispose({ action, handle, completion, held }: ActionRunner): Promise<void> {
    for (const object of [action, handle, ...held]) if (object) await this.host.release(object);
    if (completion) await this.host.releaseBlock(completion);
  }

  /** Lets `seconds` pass for the actions of `root` and everything below it. */
  async evaluate(root: NodeState, seconds: number): Promise<void> {
    const runners = this.#running;
    this.#elapse(root, seconds);
    // Blocks may change the tree and start or stop actions; those started now wait for next frame.
    try {
      for (const runner of runners) if (!runner.cancelled) await this.#advance(root, runner);
    } finally {
      runners.length = 0;
    }
  }
  #elapse(node: NodeState, seconds: number): void {
    if (node.paused) return;
    const local = seconds * Math.max(0, node.speed);
    for (const runner of node.actions) {
      runner.elapse(local);
      this.#running.push(runner);
    }
    for (const child of node.children) this.#elapse(child, local);
  }
  async #advance(root: NodeState, runner: ActionRunner): Promise<void> {
    for (;;) {
      const { pending } = runner;
      if (pending) {
        // A node that left the tree keeps its actions and goes on when it is added again.
        if (!runner.node.within(root)) return;
        runner.pending = undefined;
        await this.#call(runner, pending);
        if (runner.cancelled) return;
      }
      const ended = runner.step();
      if (runner.pending) continue;
      if (ended) await this.#finish(runner);
      return;
    }
  }
  async #call(runner: ActionRunner, call: Call): Promise<void> {
    const { host } = this,
      { pointer } = runner.node;
    if (pointer) host.retain(pointer);
    runner.busy = true;
    try {
      await call(this.environment);
    } finally {
      runner.busy = false;
      if (runner.cancelled) await this.#dispose(runner);
      if (pointer) await host.release(pointer);
    }
  }
  async #finish(runner: ActionRunner): Promise<void> {
    this.#forget(runner);
    runner.cancelled = true;
    if (runner.completion) await this.host.callBlock(runner.completion, []);
    await this.#dispose(runner);
  }
}
