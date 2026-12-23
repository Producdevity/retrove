import { GuestRaise } from "../../objc/guest-raise";
import type { AvHost } from "../host";

export const INVALID_ARGUMENT = "NSInvalidArgumentException";
export const INTERNAL_INCONSISTENCY = "NSInternalInconsistencyException";

/** What the host keeps for the objects of one class. */
export class Instances<State> {
  readonly #states = new Map<number, State>();
  constructor(private readonly className: string) {}
  add(self: number, state: State): number {
    this.#states.set(self, state);
    return self;
  }
  find(self: number): State | undefined {
    return this.#states.get(self);
  }
  get(self: number): State {
    const state = this.#states.get(self);
    if (!state)
      throw new GuestRaise(INTERNAL_INCONSISTENCY, `The ${this.className} was not initialized.`);
    return state;
  }
  take(self: number): State | undefined {
    const state = this.#states.get(self);
    this.#states.delete(self);
    return state;
  }
}

/** Puts a retained object in place of another and lets that one go. */
export async function replace(
  host: Pick<AvHost, "retain" | "release">,
  previous: number,
  value: number,
  store: (kept: number) => void,
): Promise<void> {
  store(value ? host.retain(value) : 0);
  if (previous) await host.release(previous);
}
export async function releaseAll(
  host: Pick<AvHost, "release">,
  objects: readonly number[],
): Promise<void> {
  for (const object of objects) if (object) await host.release(object);
}
