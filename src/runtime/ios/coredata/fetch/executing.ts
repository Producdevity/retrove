import { invalid } from "../host";
import type { Contexts } from "../context/contexts";
import type { Refreshing } from "../context/refreshing";
import type { FetchedState } from "../model/state";
import { entityNamed } from "../object/insertion";
import type { ContextState, ObjectState } from "../object/state";
import { DictionaryFetch } from "./dictionaries";
import { Fetching, type Query } from "./fetching";
import { ResultType, type RequestState } from "./request-state";
import { Sorter } from "./sorting";

/** Runs NSFetchRequests in a context. */
export class Requests {
  readonly fetching: Fetching;
  readonly #dictionaries: DictionaryFetch;
  constructor(
    readonly contexts: Contexts,
    private readonly refreshing: Refreshing,
  ) {
    this.fetching = new Fetching(contexts);
    this.#dictionaries = new DictionaryFetch(contexts, this.fetching);
    contexts.objects.fetchedValue = (state, property) => this.#fetched(state, property);
  }
  async query(context: ContextState, request: RequestState): Promise<Query> {
    const { host } = this.contexts.objects;
    const name = request.entity?.name ?? request.entityName;
    if (name === undefined)
      throw invalid("executeFetchRequest:error: A fetch request must have an entity.");
    const entity = entityNamed(context, name);
    request.entity ??= entity;
    return {
      ...{ entity, subentities: request.includesSubentities },
      node: await this.fetching.predicates.parsed(request.predicate),
      sorter: await Sorter.read(host, request.sortDescriptors),
      ...{ limit: request.limit, offset: request.offset },
      ...{ pending: request.includesPendingChanges, values: request.includesPropertyValues },
      stores: request.stores ? [...host.items(request.stores)] : [],
    };
  }
  async count(context: ContextState, request: RequestState): Promise<number> {
    return this.fetching.count(context, await this.query(context, request));
  }
  /** The managed objects, ids, dictionaries or the count a request asks for. */
  async execute(context: ContextState, request: RequestState): Promise<number[]> {
    const { objects } = this.contexts,
      query = await this.query(context, request);
    switch (request.resultType) {
      case ResultType.Dictionaries:
        return this.#dictionaries.execute(context, query, request);
      case ResultType.Count:
        return [objects.host.number(await this.fetching.count(context, query))];
      case ResultType.ObjectIds: {
        const ids = await this.fetching.find(context, { ...query, values: false });
        return ids.map((id) => objects.stores.id(id));
      }
      default:
        return this.#objects(context, query, request);
    }
  }
  async #objects(context: ContextState, query: Query, request: RequestState): Promise<number[]> {
    const { objects } = this.contexts,
      found = await this.fetching.find(context, query);
    const states = found.map((id) => objects.object(context, id));
    for (const state of states)
      if (request.refreshes && !state.fault) await this.refreshing.refresh(context, state, true);
    if (!request.returnsFaults) for (const state of states) await objects.fire(state);
    return states.map((state) => state.pointer);
  }
  /** The value of a fetched property, whose predicate may refer to the object that has it. */
  async #fetched(state: ObjectState, property: FetchedState): Promise<number> {
    const { host, models } = this.contexts.objects;
    const { context } = state;
    if (!context || !property.request) return host.array([]);
    const request = models.requests.of(property.request);
    const node = await this.fetching.predicates.parsed(request.predicate);
    const bindings = new Map([
      ["FETCH_SOURCE", state.pointer],
      ["FETCHED_PROPERTY", property.pointer],
    ]);
    const predicate = node
      ? host.predicates.predicate(host.predicates.substituted(node, bindings))
      : 0;
    return host.array(await this.execute(context, { ...request, predicate }));
  }
}
