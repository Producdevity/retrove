import { Accessors } from "../accessors";
import { CdClass } from "../constants";
import { guestError, reporting } from "../errors";
import { flag, Table } from "../host";
import { replaceHeld } from "../model/copies";
import type { Operand } from "../../foundation/predicates/nodes";
import { NOT_FOUND } from "../../foundation/index-paths";
import { Argument } from "../../objc/host";
import type { Requests } from "./executing";
import { ResultType } from "./request-state";

const SAVE_REQUEST = 2;
/** NSFetchRequestExpressionType. */
const EXPRESSION_TYPE = 50;
/** The message an NSFetchRequestExpression stands for wherever an expression is evaluated. */
const RUN = "_resultOfRequest:inContext:countOnly:";

export function installFetching(requests: Requests): void {
  const { contexts } = requests,
    { host, models, stores } = contexts.objects;
  host.method(CdClass.Context, false, "executeFetchRequest:error:", (self, args) =>
    reporting(host, args(Argument.Second), async () =>
      host.array(
        await requests.execute(contexts.table.of(self), models.requests.of(args(Argument.First))),
      ),
    ),
  );
  host.method(CdClass.Context, false, "countForFetchRequest:error:", async (self, args) => {
    try {
      return await requests.count(
        contexts.table.of(self),
        models.requests.of(args(Argument.First)),
      );
    } catch (failure) {
      host.report(args(Argument.Second), await guestError(host, failure));
      return NOT_FOUND;
    }
  });
  host.method(CdClass.Coordinator, false, "executeRequest:withContext:error:", (self, args) =>
    reporting(host, args(Argument.Third), async () => {
      const request = models.requests.find(args(Argument.First)),
        context = contexts.table.of(args(Argument.Second));
      if (!request) throw new Error("Only fetch requests can be sent to a coordinator directly");
      stores.coordinators.of(self);
      return host.array(
        await requests.execute(context, { ...request, includesPendingChanges: false }),
      );
    }),
  );
  installExpression(requests);
  installSaveRequest(requests);
}
function installExpression(requests: Requests): void {
  const { contexts } = requests,
    { host, models } = contexts.objects,
    { predicates } = host,
    { FetchExpression } = CdClass;
  const cls = host.core.registry.hostClass(FetchExpression, "NSExpression");
  host.method(FetchExpression, true, "expressionForFetch:context:countOnly:", (self, args) => {
    const target: Operand = { kind: "object", pointer: cls },
      counts: Operand = { kind: "literal", value: flag(args, Argument.Third) };
    const items = [Argument.First, Argument.Second].map((at) => predicates.operandOf(args(at)));
    return predicates.expression(
      { kind: "function", name: RUN, target, items: [...items, counts] },
      self,
    );
  });
  const item = (self: number, index: number): Operand => {
    const node = predicates.operandOf(self);
    return (node.kind === "function" && node.items[index]) || { kind: "literal", value: null };
  };
  host.method(FetchExpression, false, "requestExpression", (self) =>
    predicates.expression(item(self, Argument.First)),
  );
  host.method(FetchExpression, false, "contextExpression", (self) =>
    predicates.expression(item(self, Argument.Second)),
  );
  host.method(FetchExpression, false, "isCountOnlyRequest", (self) => {
    const counts = item(self, Argument.Third);
    return Number(counts.kind === "literal" && counts.value === true);
  });
  host.method(FetchExpression, false, "expressionType", () => EXPRESSION_TYPE);
  host.method(FetchExpression, true, RUN, async (_, args) => {
    const context = contexts.table.of(args(Argument.Second)),
      request = models.requests.of(args(Argument.First));
    const counts = (await host.object(args(Argument.Third), "boolValue")) !== 0;
    if (counts || request.resultType === ResultType.Count)
      return host.number(await requests.count(context, request));
    return host.array(await requests.execute(context, request));
  });
}
interface SaveRequest {
  inserted: number;
  updated: number;
  deleted: number;
  locked: number;
  stores: number;
}
/** NSSaveChangesRequest, which only carries what a save is about. */
function installSaveRequest({ contexts }: Requests): void {
  const { host } = contexts.objects,
    { SaveRequest } = CdClass;
  const table = new Table<SaveRequest>(SaveRequest),
    own = new Accessors<SaveRequest>(host, SaveRequest, (self) => table.of(self));
  host.core.registry.hostClass(SaveRequest, CdClass.StoreRequest);
  host.method(
    SaveRequest,
    false,
    "initWithInsertedObjects:updatedObjects:deletedObjects:lockedObjects:",
    (self, args) => {
      const [inserted = 0, updated = 0, deleted = 0, locked = 0] = [
        ...[Argument.First, Argument.Second, Argument.Third, Argument.Fourth],
      ].map((at) => host.retain(args(at)));
      table.set(self, { inserted, updated, deleted, locked, stores: 0 });
      return self;
    },
  );
  host.method(SaveRequest, false, "requestType", () => SAVE_REQUEST);
  own.word("insertedObjects", (state) => state.inserted);
  own.word("updatedObjects", (state) => state.updated);
  own.word("deletedObjects", (state) => state.deleted);
  own.word("lockedObjects", (state) => state.locked);
  own.word(
    "affectedStores",
    (state) => state.stores,
    (state, value) => replaceHeld(host, state, "stores", value),
  );
  host.method(SaveRequest, false, "dealloc", async (self) => {
    const state = table.find(self);
    table.delete(self);
    for (const held of state
      ? [state.inserted, state.updated, state.deleted, state.locked, state.stores]
      : [])
      if (held) await host.release(held);
    host.core.ownership.destroy(self);
  });
}
