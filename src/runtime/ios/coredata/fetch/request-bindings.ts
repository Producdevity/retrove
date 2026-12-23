import { Accessors } from "../accessors";
import { CdClass, ROOT_CLASS } from "../constants";
import { Argument } from "../../objc/host";
import type { ModelObjects } from "../model/objects";
import { HELD_FIELDS, NO_REQUEST, type RequestState } from "./request-state";

const FETCH_REQUEST = 1;

/** NSPersistentStoreRequest and NSFetchRequest. */
export function installRequests(objects: ModelObjects): void {
  const { host, requests } = objects;
  host.core.registry.hostClass(CdClass.StoreRequest, ROOT_CLASS);
  host.core.registry.hostClass(CdClass.FetchRequest, CdClass.StoreRequest);
  const own = new Accessors<RequestState>(host, CdClass.FetchRequest, (self) => requests.of(self));
  const configure = (self: number, state: Partial<RequestState>): number => {
    requests.set(self, { ...NO_REQUEST, ...state });
    return self;
  };
  host.method(CdClass.FetchRequest, false, "init", (self) => configure(self, {}));
  host.method(CdClass.FetchRequest, false, "initWithEntityName:", (self, args) =>
    configure(self, { entityName: host.textOrNil(args(Argument.First)) }),
  );
  host.method(CdClass.FetchRequest, true, "fetchRequestWithEntityName:", (cls, args) =>
    host.autorelease(
      configure(host.core.ownership.alloc(cls), {
        entityName: host.textOrNil(args(Argument.First)),
      }),
    ),
  );
  host.method(CdClass.FetchRequest, false, "requestType", () => FETCH_REQUEST);
  installEntity(objects, own);
  installValues(own);
  host.method(CdClass.FetchRequest, false, "copy", (self) => {
    const state = requests.of(self),
      copy = host.alloc(CdClass.FetchRequest);
    for (const field of HELD_FIELDS) host.retain(state[field]);
    return configure(copy, state);
  });
  host.method(CdClass.FetchRequest, false, "dealloc", async (self) => {
    const state = requests.find(self);
    requests.delete(self);
    if (state) for (const field of HELD_FIELDS) if (state[field]) await host.release(state[field]);
    host.core.ownership.destroy(self);
  });
}
function installEntity(objects: ModelObjects, own: Accessors<RequestState>): void {
  own.word(
    "entity",
    (state) => (state.entity ? objects.entity(state.entity) : 0),
    (state, entity) => {
      state.entity = entity ? objects.entities.of(entity) : undefined;
      state.entityName = state.entity?.name;
    },
  );
  own.text("entityName", (state) => state.entity?.name ?? state.entityName);
}
function installValues(own: Accessors<RequestState>): void {
  const words = [
    ["fetchLimit", "limit"],
    ["fetchOffset", "offset"],
    ["fetchBatchSize", "batchSize"],
    ["resultType", "resultType"],
  ] as const;
  for (const [name, field] of words)
    own.word(
      name,
      (state) => state[field],
      (state, value) => {
        state[field] = value;
      },
    );
  const flags = [
    ["includesSubentities", "includesSubentities"],
    ["includesPropertyValues", "includesPropertyValues"],
    ["includesPendingChanges", "includesPendingChanges"],
    ["returnsObjectsAsFaults", "returnsFaults"],
    ["returnsDistinctResults", "distinct"],
    ["shouldRefreshRefetchedObjects", "refreshes"],
  ] as const;
  for (const [name, field] of flags)
    own.flag(
      name,
      (state) => state[field],
      (state, value) => {
        state[field] = value;
      },
      name,
    );
  const objects = [
    ["predicate", "predicate"],
    ["sortDescriptors", "sortDescriptors"],
    ["propertiesToFetch", "properties"],
    ["propertiesToGroupBy", "groupBy"],
    ["havingPredicate", "having"],
    ["relationshipKeyPathsForPrefetching", "prefetch"],
    ["affectedStores", "stores"],
  ] as const;
  for (const [name, field] of objects) own.held(name, field, (state) => state, true);
}
