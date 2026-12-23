import type { CdHost } from "../host";
import type { Maybe, Objects } from "./objects";
import { whenReady } from "./objects";
import type { ContextState, ObjectState, OldValue } from "./state";

const OBJECT = "NSObject";
/** NSKeyValueSetMutationKind. */
export const SetMutation = { Union: 1, Minus: 2, Intersect: 3, Set: 4 } as const;
export interface Mutation {
  readonly kind: number;
  readonly objects: readonly number[];
}

/** Records what changes in managed objects and tells their observers. */
export class Changes {
  readonly host: CdHost;
  /** The keys anyone has ever observed on a managed object. */
  readonly observed = new Set<string>();
  /** Has the context process its changes at the end of the event. */
  schedule: (context: ContextState) => void = () => undefined;
  constructor(readonly objects: Objects) {
    this.host = objects.host;
  }
  #notify(selector: string, state: ObjectState, key: string, mutation?: Mutation): Maybe<void> {
    if (!this.observed.has(key)) return undefined;
    const { host } = this,
      args = [host.string(key)];
    if (!mutation)
      return host.inherited(OBJECT, `${selector}:`, state.pointer, args).then(() => undefined);
    args.push(mutation.kind, host.set(mutation.objects));
    return host
      .inherited(OBJECT, `${selector}:withSetMutation:usingObjects:`, state.pointer, args)
      .then(() => undefined);
  }
  will(state: ObjectState, key: string, mutation?: Mutation): Maybe<void> {
    return this.#notify("willChangeValueForKey", state, key, mutation);
  }
  did(state: ObjectState, key: string, mutation?: Mutation): Maybe<void> {
    return this.#notify("didChangeValueForKey", state, key, mutation);
  }
  /** What a property holds now, retained; read before it changes. */
  held(state: ObjectState, key: string): OldValue {
    const { host } = this,
      members = state.members.get(key);
    if (members) return host.items(state.values.get(key) ?? 0).map(host.retain);
    const value = state.values.get(key) ?? 0;
    return value ? host.retain(value) : 0;
  }
  async drop(value: OldValue): Promise<void> {
    for (const pointer of [value].flat()) if (pointer) await this.host.release(pointer);
  }
  /** Keeps the value from before the first change of an event. */
  capture(state: ObjectState, key: string): void {
    if (state.context && !state.event.has(key)) state.event.set(key, this.held(state, key));
  }
  /** Notes that a property changed. */
  mark(state: ObjectState, key: string): void {
    state.changed.add(key);
    const { context } = state;
    if (!context) return;
    if (state.inserted) this.hold(context.event.updated, state);
    else if (!state.deleted) this.update(context, state);
    this.schedule(context);
  }
  update(context: ContextState, state: ObjectState): void {
    this.hold(context.event.updated, state);
    state.updated = true;
    this.hold(context.updated, state);
  }
  /** Adds an object to a set that keeps its members alive. */
  hold(set: Set<ObjectState>, state: ObjectState): void {
    if (set.has(state)) return;
    set.add(state);
    this.host.retain(state.pointer);
  }
  async letGo(set: Set<ObjectState>, state: ObjectState): Promise<void> {
    if (set.delete(state)) await this.host.release(state.pointer);
  }
  async letAllGo(set: Set<ObjectState>): Promise<void> {
    for (const state of [...set]) await this.letGo(set, state);
  }
  /** Puts a value in place without telling anyone. */
  async store(state: ObjectState, key: string, value: number): Promise<void> {
    const old = state.values.get(key) ?? 0;
    state.values.set(key, value ? this.host.retain(value) : 0);
    if (old) await this.host.release(old);
  }
  /** Replaces a value whose old one has been read. */
  replace(state: ObjectState, key: string, value: number): Maybe<void> {
    return whenReady(this.will(state, key), async () => {
      this.capture(state, key);
      await this.store(state, key, value);
      this.mark(state, key);
      await this.did(state, key);
    });
  }
}
