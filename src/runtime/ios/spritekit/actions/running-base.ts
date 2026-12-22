import type { NodeState } from "../nodes/node-state";
import type { ActionRunner } from "./runner";
import type { ActionSpec } from "./spec";

/**
 * An action in progress. `advance` moves it to an absolute time of its parent and returns when it
 * ended, or Infinity while it runs. Advancing to the same time twice changes nothing, so a whole
 * tree of actions can stop in the middle for a call into the app and then simply advance again.
 */
export abstract class Running {
  protected elapsed = 0;
  #end = Infinity;

  constructor(
    protected readonly spec: ActionSpec,
    /** The parent's time this action has already accounted for. */
    private clock: number,
  ) {}

  advance(time: number, runner: ActionRunner): number {
    if (this.#end < Infinity) return this.#end;
    const speed = Math.max(0, this.spec.speed);
    this.elapsed += (time - this.clock) * speed;
    this.clock = time;
    const ended = this.progress(runner.node, runner);
    if (runner.pending || ended === Infinity) return Infinity;
    const surplus = this.elapsed - ended;
    return (this.#end = time - (speed > 0 ? surplus / speed : 0));
  }
  /** Applies the action up to `elapsed`; returns the elapsed time it ended at, or Infinity. */
  protected abstract progress(node: NodeState, runner: ActionRunner): number;
  cancel(_runner: ActionRunner): void {}
}
