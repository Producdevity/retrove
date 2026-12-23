import { StoreType } from "../constants";
import type { EntityState } from "../model/state";
import { isKindOf } from "../model/structure";
import type { Contexts } from "../context/contexts";
import type { Objects } from "../object/objects";
import type { ContextState, ObjectState } from "../object/state";
import type { Expression } from "../../foundation/predicates/nodes";
import type { ObjectId, Row } from "../store/cells";
import { ALIAS, type RowQuery } from "../store/records";
import type { StoreState } from "../store/state";
import { SqlComparisons } from "./comparisons";
import { RequestPredicates } from "./predicates";
import type { Sorter } from "./sorting";
import { SqlPaths } from "./sql";
import { ColumnValues } from "./values";

/** What to look for, and how much of it. */
export interface Query {
  readonly entity: EntityState;
  readonly subentities: boolean;
  readonly node: Expression | undefined;
  readonly sorter: Sorter;
  readonly limit: number;
  readonly offset: number;
  /** Whether unsaved changes count. */
  readonly pending: boolean;
  /** Whether the values of the records found should be read along. */
  readonly values: boolean;
  /** The stores to look in; all of them when there is none. */
  readonly stores: readonly number[];
}
interface StoreQuery {
  readonly store: StoreState;
  readonly query: RowQuery;
  readonly filtered: boolean;
  readonly sorted: boolean;
}
const page = <Item>(items: readonly Item[], { limit, offset }: Query): Item[] =>
  items.slice(offset, limit ? offset + limit : undefined);

/** Finds the records a request asks for: in SQL where that is exact, else among the objects. */
export class Fetching {
  readonly predicates: RequestPredicates;
  readonly #objects: Objects;
  constructor(contexts: Contexts) {
    this.#objects = contexts.objects;
    this.predicates = new RequestPredicates(contexts.objects);
  }
  async find(context: ContextState, query: Query): Promise<ObjectId[]> {
    const { added, gone } = this.#pending(context, query),
      busy = added.length > 0 || gone.size > 0;
    const whole = busy ? { ...query, limit: 0, offset: 0 } : query;
    const ids = context.parent
      ? await this.find(context.parent, { ...whole, pending: true })
      : await this.#stored(context, whole);
    if (!busy) return ids;
    const local = await this.#local(context, query);
    const found = ids
      .filter((id) => !gone.has(id.identity))
      .map((id) => this.#objects.object(context, id).pointer);
    for (const state of added)
      if (!local || (await this.predicates.matches(local, state.pointer)))
        await query.sorter.insert(found, state.pointer);
    return page(found, query).map((pointer) => this.#objects.states.of(pointer).id.current);
  }
  async count(context: ContextState, query: Query): Promise<number> {
    const { added, gone } = this.#pending(context, query);
    if (!context.parent && !added.length && !gone.size) {
      const plans = this.#plans(context, query);
      const [plan] = plans;
      if (!plan) return 0;
      if (plans.length === 1 && plan.filtered)
        return plan.store.records.count({ ...plan.query, order: "" });
    }
    return (await this.find(context, { ...query, values: false })).length;
  }
  /** The records of the stores that match, as they were last saved. */
  async rows(context: ContextState, query: Query): Promise<Row[]> {
    let top = context;
    while (top.parent) top = top.parent;
    const ids = await this.#stored(top, { ...query, values: true });
    return ids.flatMap((id) => this.#row(top, id) ?? []);
  }
  #row(context: ContextState, id: ObjectId): Row | undefined {
    return context.coordinator?.stores.find((store) => store === id.store)?.records.row(id);
  }
  /** Changed objects, which only their context can judge, and the ids the store's word is void for. */
  #pending(context: ContextState, { entity, subentities, pending }: Query) {
    const belongs = (state: ObjectState): boolean =>
      subentities ? isKindOf(state.entity, entity) : state.entity.name === entity.name;
    const deleted = [...context.deleted, ...context.doomed].filter(belongs);
    const added = pending
      ? [...context.inserted, ...context.updated].filter(
          (state) => belongs(state) && !state.deleted,
        )
      : [];
    const gone = pending ? [...deleted, ...added] : [];
    return { added, gone: new Set(gone.map((state) => state.id.identity)) };
  }
  #local(context: ContextState, { node, entity }: Query): Promise<Expression | undefined> {
    return node ? this.predicates.local(node, entity, context) : Promise.resolve(undefined);
  }
  #plans(context: ContextState, query: Query): StoreQuery[] {
    const wanted = context.coordinator?.stores.filter(
      (store) =>
        store.has(query.entity) && (!query.stores.length || query.stores.includes(store.pointer)),
    );
    return (wanted ?? []).map((store) => this.#plan(store, query, wanted?.length === 1));
  }
  #plan(store: StoreState, query: Query, single: boolean): StoreQuery {
    const { schema } = store,
      entity = schema.of(query.entity).entity;
    const paths = new SqlPaths(schema, store.settings.type === StoreType.SQLite),
      scope = paths.root(entity);
    const values = new ColumnValues(this.#objects, store),
      comparisons = new SqlComparisons(this.#objects.host, paths, values);
    const where = query.node && comparisons.where(query.node, scope),
      order = query.sorter.sql(paths, scope);
    const filtered = !query.node || Boolean(where?.exact),
      sorted = order !== undefined && single,
      paged = filtered && sorted;
    return {
      store,
      filtered,
      sorted,
      query: {
        ...{ entity, subentities: query.subentities, joins: scope.self.joins.join(" ") },
        ...{ where: where?.sql ?? "", values: where?.values ?? [] },
        order: sorted ? [order, `${ALIAS}.Z_PK`].filter(Boolean).join(", ") : "",
        ...{ limit: paged ? query.limit : 0, offset: paged ? query.offset : 0 },
      },
    };
  }
  async #stored(context: ContextState, query: Query): Promise<ObjectId[]> {
    const plans = this.#plans(context, query),
      found: ObjectId[] = [];
    let local: Expression | undefined;
    for (const { store, query: records, filtered } of plans) {
      const ids = query.values
        ? store.records.rows(records).map((row) => row.id)
        : store.records.matching(records);
      if (filtered) {
        for (const id of ids) found.push(id);
        continue;
      }
      local ??= await this.#local(context, query);
      for (const id of ids)
        if (local && (await this.predicates.matches(local, this.#pointer(context, id))))
          found.push(id);
    }
    if (plans.every(({ filtered, sorted }) => filtered && sorted)) return found;
    if (plans.every(({ sorted }) => sorted)) return page(found, query);
    const sorted = await query.sorter.sort(found.map((id) => this.#pointer(context, id)));
    return page(sorted, query).map((pointer) => this.#objects.states.of(pointer).id.current);
  }
  #pointer(context: ContextState, id: ObjectId): number {
    return this.#objects.object(context, id).pointer;
  }
}
