import { classPointer } from "../../foundation/core-foundation/types";
import type { MediaHost } from "./media-host";

interface Lifetime<State> {
  /** Runs when the last reference is gone, before the object's memory is freed. */
  readonly dispose: (state: State, pointer: number) => Promise<void>;
  readonly describe: (state: State) => string;
}

/** CoreFoundation objects of one class whose state the host keeps for as long as they live. */
export class MediaObjects<State> {
  private readonly states = new Map<number, State>();
  constructor(
    private readonly host: MediaHost,
    private readonly className: string,
    { dispose, describe }: Lifetime<State>,
  ) {
    host.hostClass(className, "NSObject");
    host.method(className, false, "dealloc", async (self) => {
      const state = this.states.get(self);
      if (state) await dispose(state, self);
      this.states.delete(self);
      host.destroy(self);
    });
    host.method(className, false, "description", (self) => {
      const state = this.states.get(self);
      return host.autorelease(host.makeString(state ? describe(state) : className));
    });
  }
  /** A new object that the caller owns. */
  create(state: State): number {
    const pointer = this.host.alloc(classPointer(this.host, this.className));
    this.states.set(pointer, state);
    return pointer;
  }
  get(pointer: number): State | undefined {
    return this.states.get(pointer);
  }
}
