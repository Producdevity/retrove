import { SkClass } from "../constants";
import type { SkHost } from "../host";
import { copySpec, type ActionSpec } from "./spec";

interface ActionObject {
  readonly spec: ActionSpec;
  /** Retained textures, targets and inner actions. */
  readonly objects: readonly number[];
  /** Copied blocks. */
  readonly blocks: readonly number[];
  /** The retained dispatch queue a block runs on, or nil. */
  readonly queue: number;
}
export interface ActionUses {
  readonly objects?: readonly number[];
  readonly blocks?: readonly number[];
  readonly queue?: number;
}

/** The specs behind the app's SKAction objects. */
export class ActionObjects {
  readonly #actions = new Map<number, ActionObject>();
  constructor(
    private readonly host: Pick<
      SkHost,
      | "alloc"
      | "retain"
      | "release"
      | "releaseBlock"
      | "copyBlock"
      | "classNamed"
      | "invalid"
      | "core"
    >,
  ) {}

  /** The objects and blocks an action uses. */
  uses(pointer: number): Required<ActionUses> {
    return this.#get(pointer);
  }
  spec(pointer: number): ActionSpec {
    return this.#get(pointer).spec;
  }
  #get(pointer: number): ActionObject {
    const action = this.#actions.get(pointer);
    if (!action) return this.host.invalid("The object is not an SKAction");
    return action;
  }
  /** Gives an SKAction its spec; `blocks` have already been copied. */
  attach(
    pointer: number,
    spec: ActionSpec,
    { objects = [], blocks = [], queue = 0 }: ActionUses = {},
  ): void {
    for (const object of objects) if (object) this.host.retain(object);
    if (queue) this.host.core.late.dispatch().retainQueue(queue);
    this.#actions.set(pointer, { spec, objects, blocks, queue });
  }
  /** A new SKAction, owned by the caller. */
  create(spec: ActionSpec, uses?: ActionUses): number {
    const pointer = this.host.alloc(this.host.classNamed(SkClass.Action));
    this.attach(pointer, spec, uses);
    return pointer;
  }
  /** A new SKAction that uses the same objects as `source`, owned by the caller. */
  async derive(source: number, make: (spec: ActionSpec) => ActionSpec): Promise<number> {
    const { spec, objects, blocks, queue } = this.#get(source);
    const copies: number[] = [];
    for (const block of blocks) copies.push(await this.host.copyBlock(block));
    return this.create(make(spec), { objects, blocks: copies, queue });
  }
  copy(source: number): Promise<number> {
    return this.derive(source, copySpec);
  }
  async forget(pointer: number): Promise<void> {
    const action = this.#actions.get(pointer);
    this.#actions.delete(pointer);
    for (const object of action?.objects ?? []) if (object) await this.host.release(object);
    for (const block of action?.blocks ?? []) await this.host.releaseBlock(block);
    if (action?.queue) await this.host.core.late.dispatch().releaseQueue(action.queue);
  }
}
