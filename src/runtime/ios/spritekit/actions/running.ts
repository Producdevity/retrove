import type { NodeState } from "../nodes/node-state";
import { startLeaf } from "./leaves";
import type { ActionRunner } from "./runner";
import { Running } from "./running-base";
import type { ActionSpec } from "./spec";

class Sequence extends Running {
  #index = 0;
  #started = 0;
  #current: Running | undefined;
  constructor(
    spec: ActionSpec,
    clock: number,
    private readonly actions: readonly ActionSpec[],
  ) {
    super(spec, clock);
  }
  protected progress(_node: NodeState, runner: ActionRunner): number {
    for (;;) {
      const next = this.actions[this.#index];
      if (!next) return this.#started;
      this.#current ??= startAction(next, this.#started);
      const end = this.#current.advance(this.elapsed, runner);
      if (end === Infinity) return Infinity;
      this.#started = end;
      this.#index++;
      this.#current = undefined;
    }
  }
  override cancel(runner: ActionRunner): void {
    this.#current?.cancel(runner);
  }
}

class Group extends Running {
  readonly #members: readonly Running[];
  constructor(spec: ActionSpec, clock: number, actions: readonly ActionSpec[]) {
    super(spec, clock);
    this.#members = actions.map((action) => startAction(action, 0));
  }
  protected progress(_node: NodeState, runner: ActionRunner): number {
    let last = 0;
    for (const member of this.#members) {
      last = Math.max(last, member.advance(this.elapsed, runner));
      if (runner.pending) return Infinity;
    }
    return last;
  }
  override cancel(runner: ActionRunner): void {
    for (const member of this.#members) member.cancel(runner);
  }
}

class Repeat extends Running {
  #left: number;
  #started = 0;
  #current: Running | undefined;
  constructor(
    spec: ActionSpec,
    clock: number,
    private readonly action: ActionSpec,
    count: number,
  ) {
    super(spec, clock);
    this.#left = count;
  }
  protected progress(_node: NodeState, runner: ActionRunner): number {
    while (this.#left > 0) {
      this.#current ??= startAction(this.action, this.#started);
      const end = this.#current.advance(this.elapsed, runner);
      if (end === Infinity) return Infinity;
      const instant = end <= this.#started;
      this.#started = end;
      this.#left--;
      this.#current = undefined;
      // An endless repeat of an action that takes no time runs once a frame instead of forever.
      if (instant && this.#left === Infinity) {
        this.#started = this.elapsed;
        return Infinity;
      }
    }
    return this.#started;
  }
  override cancel(runner: ActionRunner): void {
    this.#current?.cancel(runner);
  }
}

/** Starts an action at `clock` in its parent's time. */
export function startAction(spec: ActionSpec, clock: number): Running {
  const { body } = spec;
  switch (body.kind) {
    case "sequence":
      return new Sequence(spec, clock, body.actions);
    case "group":
      return new Group(spec, clock, body.actions);
    case "repeat":
      return new Repeat(spec, clock, body.action, body.count);
    default:
      return startLeaf(spec, body, clock);
  }
}
