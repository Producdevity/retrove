import { CdClass, ErrorCode, Key, ROOT_CLASS } from "../constants";
import { CoreDataError, ReportedError } from "../errors";
import { invalid, Table } from "../host";
import { Accessors } from "../accessors";
import { Argument } from "../../objc/host";
import { isToMany } from "../model/state";
import type { Objects } from "../object/objects";
import { persistent, valueDictionary } from "../object/snapshots";
import type { ContextState, ObjectState } from "../object/state";
import { ObjectId, sameCell, type Row } from "../store/cells";
import type { Contexts } from "./contexts";
import { storeOf } from "./source";

const WORD_BYTES = 4;
const RESOLVE = "resolveConflicts:error:";
/** NSMergePolicyType. */
export const MergeType = {
  Error: 0,
  StoreTrump: 1,
  ObjectTrump: 2,
  Overwrite: 3,
  RollBack: 4,
} as const;
const POLICIES: Readonly<Record<string, number>> = {
  _NSErrorMergePolicy: MergeType.Error,
  _NSMergeByPropertyStoreTrumpMergePolicy: MergeType.StoreTrump,
  _NSMergeByPropertyObjectTrumpMergePolicy: MergeType.ObjectTrump,
  _NSOverwriteMergePolicy: MergeType.Overwrite,
  _NSRollbackMergePolicy: MergeType.RollBack,
};
interface Conflict {
  source: number;
  readonly newVersion: number;
  readonly oldVersion: number;
  objectSnapshot: number;
  cachedSnapshot: number;
  persistedSnapshot: number;
}

/** Finds records that changed since a context read them, and lets its merge policy decide. */
export class Conflicts {
  readonly #conflicts = new Table<Conflict>(CdClass.MergeConflict);
  readonly #types = new Table<number>(CdClass.MergePolicy);
  readonly #shared = new Map<number, number>();
  readonly #objects: Objects;
  constructor(private readonly contexts: Contexts) {
    this.#objects = contexts.objects;
  }
  /** The objects behind the exported merge policy constants. */
  symbols(): [string, () => number][] {
    return Object.entries(POLICIES).map(([name, type]) => [name, () => this.policy(type)]);
  }
  policy(type: number): number {
    let pointer = this.#shared.get(type);
    if (!pointer) {
      pointer = this.#objects.host.alloc(CdClass.MergePolicy);
      this.#types.set(pointer, type);
      this.#shared.set(type, pointer);
    }
    return pointer;
  }
  install(): void {
    const { host } = this.#objects,
      { MergePolicy, MergeConflict } = CdClass;
    host.core.registry.hostClass(MergePolicy, ROOT_CLASS);
    host.method(MergePolicy, false, "initWithMergeType:", (self, args) => {
      this.#types.set(self, args(Argument.First));
      return self;
    });
    host.method(MergePolicy, false, "mergeType", (self) => this.#types.of(self));
    host.method(MergePolicy, false, RESOLVE, async (self, args) => {
      const list = args(Argument.First);
      const type = this.#types.of(self);
      if (type === MergeType.Error) {
        const info = [[Key.Conflicts, list]] as const;
        host.report(args(Argument.Second), await host.error(ErrorCode.Merge, info));
        return Number(!host.items(list).length);
      }
      for (const conflict of host.items(list)) {
        const { source } = this.#conflicts.of(conflict);
        await this.#settle(this.#objects.states.of(source), type);
      }
      return 1;
    });
    host.core.registry.hostClass(MergeConflict, ROOT_CLASS);
    host.method(
      MergeConflict,
      false,
      "initWithSource:newVersion:oldVersion:cachedSnapshot:persistedSnapshot:",
      (self, args) => {
        const [source, cached, persisted] = [
          args(Argument.First),
          args(Argument.Fourth),
          args(Argument.Fifth),
        ];
        for (const object of [source, cached, persisted]) if (object) host.retain(object);
        this.#conflicts.set(self, {
          ...{ source, newVersion: args(Argument.Second), oldVersion: args(Argument.Third) },
          ...{ objectSnapshot: 0, cachedSnapshot: cached, persistedSnapshot: persisted },
        });
        return self;
      },
    );
    const own = new Accessors<Conflict>(host, MergeConflict, (self) => this.#conflicts.of(self));
    own.word("sourceObject", (conflict) => conflict.source);
    own.word("newVersionNumber", (conflict) => conflict.newVersion);
    own.word("oldVersionNumber", (conflict) => conflict.oldVersion);
    own.word("objectSnapshot", (conflict) => conflict.objectSnapshot);
    own.word("cachedSnapshot", (conflict) => conflict.cachedSnapshot);
    own.word("persistedSnapshot", (conflict) => conflict.persistedSnapshot);
    host.method(MergeConflict, false, "dealloc", async (self) => {
      const conflict = this.#conflicts.find(self);
      this.#conflicts.delete(self);
      if (conflict)
        for (const object of [
          conflict.source,
          conflict.objectSnapshot,
          conflict.cachedSnapshot,
          conflict.persistedSnapshot,
        ])
          if (object) await host.release(object);
      host.core.ownership.destroy(self);
    });
  }
  /** The store's present version of a record another context has saved since, or none. */
  #newer(context: ContextState, state: ObjectState): { row: Row | undefined } | undefined {
    const { row } = state;
    if (!row) return undefined;
    const now = storeOf(context, state.id.current)?.records.row(state.id.current);
    return now?.version === row.version ? undefined : { row: now };
  }
  has(context: ContextState, state: ObjectState): boolean {
    return this.#newer(context, state) !== undefined;
  }
  /** Settles every conflict of a save, or throws the policy's error. */
  async resolve(context: ContextState): Promise<void> {
    const { host } = this.#objects,
      conflicts: number[] = [];
    for (const state of new Set([...context.updated, ...context.deleted, ...context.watched])) {
      const newer = this.#newer(context, state);
      if (newer) conflicts.push(await this.#conflict(state, newer.row));
    }
    if (!conflicts.length) return;
    const policy = context.mergePolicy || this.policy(MergeType.Error),
      { heap } = host.core.guest,
      slot = heap.zero(WORD_BYTES);
    try {
      if (await host.truth(policy, RESOLVE, [host.array(conflicts), slot])) {
        for (const state of [...context.updated, ...context.deleted])
          if (this.has(context, state)) await this.#settle(state, MergeType.ObjectTrump);
        return;
      }
      const error = host.read(slot);
      throw error
        ? new ReportedError(error)
        : new CoreDataError(ErrorCode.Merge, "", [[Key.Conflicts, host.array(conflicts)]]);
    } finally {
      heap.free(slot);
    }
  }
  async #conflict(state: ObjectState, now: Row | undefined): Promise<number> {
    const { host } = this.#objects;
    const pointer = host.make(CdClass.MergeConflict);
    const mine = await valueDictionary(this.#objects, persistent(state), (property) =>
      this.#objects.value(state, property.name),
    );
    const [cached, stored] = [
      await this.#snapshot(state, state.row),
      await this.#snapshot(state, now),
    ];
    for (const object of [state.pointer, mine, cached, stored]) if (object) host.retain(object);
    this.#conflicts.set(pointer, {
      ...{ source: state.pointer, newVersion: now?.version ?? 0 },
      ...{ oldVersion: state.row?.version ?? 0, objectSnapshot: mine },
      ...{ cachedSnapshot: cached, persistedSnapshot: stored },
    });
    return pointer;
  }
  async #snapshot(state: ObjectState, row: Row | undefined): Promise<number> {
    if (!row) return 0;
    const single = persistent(state).filter(
      (property) => property.kind !== "relationship" || !isToMany(property),
    );
    return valueDictionary(this.#objects, single, (property) => {
      const cell = row.cells.get(property.name) ?? null;
      if (cell instanceof ObjectId) return this.#objects.stores.id(cell.current);
      return property.kind === "attribute" ? this.#objects.codec.guest(property, cell) : 0;
    });
  }
  /** Brings an object up to the store's version, keeping what the policy lets it keep. */
  async #settle(state: ObjectState, type: number): Promise<void> {
    const { context } = state;
    if (!context) throw invalid("The object of a merge conflict has no context");
    const newer = this.#newer(context, state);
    if (!newer) return;
    if (!newer.row) return this.#vanished(context, state, type);
    const { changes } = this.contexts.properties;
    if (state.deleted && type === MergeType.RollBack) {
      state.deleted = false;
      await changes.letGo(context.deleted, state);
    }
    const old = state.row;
    for (const property of persistent(state)) {
      const { name } = property;
      if (property.kind === "relationship" && isToMany(property)) continue;
      const before = old?.cells.get(name) ?? null,
        after = newer.row.cells.get(name) ?? null;
      const mine = state.changed.has(name),
        theirs = !sameCell(before, after);
      if (type === MergeType.Overwrite) {
        await this.#objects.value(state, name);
        if (theirs) state.changed.add(name);
      } else if (
        type === MergeType.RollBack ||
        (theirs && !(mine && type === MergeType.ObjectTrump))
      )
        await this.#objects.forget(state, name);
    }
    if (type === MergeType.RollBack) {
      for (const name of [...state.members.keys()]) await this.#objects.forget(state, name);
      state.changed.clear();
      state.updated = false;
      await changes.letGo(context.updated, state);
    }
    state.row = newer.row;
  }
  /** Somebody else deleted the record. */
  async #vanished(context: ContextState, state: ObjectState, type: number): Promise<void> {
    const { changes } = this.contexts.properties;
    if (state.deleted) return changes.letGo(context.deleted, state);
    if (type === MergeType.ObjectTrump || type === MergeType.Overwrite) {
      for (const property of persistent(state)) await this.#objects.value(state, property.name);
      state.updated = false;
      state.row = undefined;
      state.stored.clear();
      changes.hold(context.inserted, state);
      state.inserted = true;
      return changes.letGo(context.updated, state);
    }
    state.updated = false;
    state.deleted = true;
    changes.hold(context.event.deleted, state);
    await changes.letGo(context.updated, state);
    await this.#objects.detach(state);
  }
}
