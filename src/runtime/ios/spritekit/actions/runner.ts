import type { NodeState } from "../nodes/node-state";
import { startAction } from "./running";
import type { Running } from "./running-base";
import type { ActionSpec } from "./spec";

/** What running actions ask of the app and the rest of SpriteKit. */
export interface ActionEnvironment {
  /** Runs a block that takes no arguments, on a dispatch queue unless `queue` is 0. */
  callBlock(block: number, queue: number): Promise<void>;
  callCustom(block: number, node: NodeState, elapsed: number): Promise<void>;
  perform(target: number, selector: string): Promise<void>;
  removeFromParent(node: NodeState): Promise<void>;
  setTexture(node: NodeState, texture: number, resize: boolean): Promise<void>;
  runOnChild(node: NodeState, name: string, action: ActionSpec, source: number): Promise<void>;
  /** Starts a sound and resolves with its length in seconds. */
  playSound(file: string): Promise<number>;
}
export type Call = (environment: ActionEnvironment) => Promise<void>;

/** One action running on one node. */
export class ActionRunner {
  /** Work for the app that the action waits for before it goes on. */
  pending: Call | undefined;
  /** The SKAction that actionForKey: returned, which shares `spec` so its speed can be changed. */
  handle = 0;
  /** The app has removed the action. */
  cancelled = false;
  /** A call into the app is running, so what it uses must stay alive until it returns. */
  busy = false;
  /** Objects retained until the action is over. */
  readonly held: number[] = [];
  #time = 0;
  #last: number | undefined;
  readonly #root: Running;

  constructor(
    readonly node: NodeState,
    readonly spec: ActionSpec,
    readonly key: string | undefined,
    /** The retained SKAction, which keeps the blocks, targets and textures it uses alive. */
    readonly action: number,
    /** The copied completion block, or nil. */
    readonly completion: number,
    readonly retain: (object: number) => number,
  ) {
    this.#root = startAction(spec, 0);
  }
  /** Lets `seconds` pass. The pass that starts an action takes no time. */
  elapse(seconds: number): void {
    if (this.#last === undefined) this.#last = 0;
    else this.#time += seconds;
  }
  /** Goes on until the action ends (true), or has to wait for time or for `pending`. */
  step(): boolean {
    return this.#root.advance(this.#time, this) < Infinity;
  }
  /** Stops the action; the result undoes what an early end must not leave behind. */
  cancel(): Call | undefined {
    this.cancelled = true;
    this.pending = undefined;
    this.#root.cancel(this);
    return this.pending;
  }
}
