import { CoreDataError } from "../errors";
import { invalid, type CdHost } from "../host";
import type { Requests } from "../fetch/executing";
import { ResultType } from "../fetch/request-state";
import { isKindOf } from "../model/structure";
import type { ChangeListener, ContextState, EventSets, ObjectState } from "../object/state";
import { ErrorCode } from "../constants";
import { ChangeType, objectChanges, sectionChanges } from "./differences";
import { grouped, type Place, type Results } from "./sections";
import type { SectionInfos } from "./section-info";

const Delegate = {
  Will: "controllerWillChangeContent:",
  Did: "controllerDidChangeContent:",
  Object: "controller:didChangeObject:atIndexPath:forChangeType:newIndexPath:",
  Section: "controller:didChangeSection:atIndex:forChangeType:",
} as const;

export interface ControllerState {
  readonly pointer: number;
  /** Retained guest objects. */
  readonly request: number;
  readonly context: ContextState;
  readonly keyPath: string | undefined;
  readonly cacheName: string | undefined;
  delegate: number;
  results: Results | undefined;
  /** Retained arrays of the objects and of the section infos. */
  fetched: number;
  sections: number;
  listener: ChangeListener | undefined;
}
/** Keeps the results of NSFetchedResultsControllers and tells their delegates how they change. */
export class Controllers {
  readonly #host: CdHost;
  constructor(
    readonly requests: Requests,
    readonly infos: SectionInfos,
  ) {
    this.#host = requests.contexts.objects.host;
  }
  path(place: Place | undefined): number | Promise<number> {
    if (!place) return 0;
    const cls = this.#host.classNamed("NSIndexPath");
    return this.#host.object(cls, "indexPathForRow:inSection:", [place.row, place.section]);
  }
  async fetch(state: ControllerState): Promise<void> {
    const { contexts } = this.requests,
      request = contexts.objects.models.requests.of(state.request);
    const objects = await this.requests.execute(state.context, request);
    const { results, misplaced } = await grouped(this.#host, objects, state.keyPath);
    if (misplaced)
      throw new CoreDataError(
        ErrorCode.SectionOrder,
        `The fetched object at index ${misplaced.index} has an out of order section name '${misplaced.name}. Objects must be sorted by section name'`,
      );
    await this.#show(state, results);
    if (state.listener || request.resultType !== ResultType.Objects) return;
    state.listener = (event) => this.#changed(state, event);
    state.context.listeners.add(state.listener);
  }
  async #show(state: ControllerState, results: Results): Promise<void> {
    const { fetched, sections } = state;
    state.results = results;
    state.fetched = this.#host.retain(this.#host.array(results.objects));
    state.sections = this.#host.retain(await this.infos.make(state, results));
    if (fetched) await this.#host.release(fetched);
    if (sections) await this.#host.release(sections);
  }
  async #changed(state: ControllerState, event: EventSets): Promise<void> {
    const { delegate, results } = state;
    if (!delegate || !results) return;
    if (!Object.values(Delegate).some((selector) => this.#host.responds(delegate, selector)))
      return;
    const request = this.requests.contexts.objects.models.requests.of(state.request);
    const query = await this.requests.query(state.context, request),
      { entity, subentities, node } = query;
    const belongs = (object: ObjectState): boolean =>
      subentities ? isKindOf(object.entity, entity) : object.entity.name === entity.name;
    const changed = [...event.inserted, ...event.updated, ...event.refreshed].filter(belongs);
    const { fetching, contexts } = this.requests;
    const local = node && (await fetching.predicates.local(node, entity, state.context));
    const touched = new Set(changed.map((object) => object.pointer));
    const objects = results.objects.filter((object) => {
      const known = contexts.objects.states.find(object);
      return known?.context === state.context && !known.deleted && !touched.has(object);
    });
    // Like Core Data, takes no notice of changes to other objects the results depend on.
    if (!changed.length && objects.length === results.objects.length) return;
    for (const object of changed)
      if (object.context === state.context && !object.deleted)
        if (!local || (await fetching.predicates.matches(local, object.pointer)))
          await query.sorter.insert(objects, object.pointer);
    await this.#announce(state, results, objects, touched);
  }
  /** Shows the new results to the delegate between the two messages that frame a change. */
  async #announce(
    state: ControllerState,
    before: Results,
    objects: readonly number[],
    touched: ReadonlySet<number>,
  ): Promise<void> {
    const host = this.#host,
      { pointer } = state;
    const { results: after } = await grouped(host, objects, state.keyPath);
    const sections = sectionChanges(before, after),
      changes = objectChanges(before, after, touched);
    if (!sections.length && !changes.length) return;
    const tell = async (selector: string, args: number[]): Promise<void> => {
      const { delegate } = state;
      if (delegate && host.responds(delegate, selector))
        await host.send(delegate, selector, [pointer, ...args]);
    };
    // The delegate may still ask about the old sections and objects while it is told of them.
    const { fetched, sections: infos } = state;
    for (const held of [fetched, infos]) host.retain(held);
    await tell(Delegate.Will, []);
    await this.#show(state, after);
    for (const { type, index } of sections) {
      const listed = type === ChangeType.Delete ? infos : state.sections;
      await tell(Delegate.Section, [host.items(listed)[index] ?? 0, index, type]);
    }
    for (const { object, type, from, to } of changes)
      await tell(Delegate.Object, [object, await this.path(from), type, await this.path(to)]);
    await tell(Delegate.Did, []);
    for (const held of [fetched, infos]) await host.release(held);
  }
  async object(state: ControllerState, path: number): Promise<number> {
    const [section, row] = [
      await this.#host.object(path, "section"),
      await this.#host.object(path, "row"),
    ];
    const { results } = state,
      members = results?.sections[section]?.objects;
    if (!members) throw invalid(`no section at index ${section} in sections list`);
    const object = members[row];
    if (!object) throw invalid(`no object at index ${row} in section at index ${section}`);
    return object;
  }
}
