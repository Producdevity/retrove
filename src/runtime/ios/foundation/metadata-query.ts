import { Argument } from "../objc/host";
import { ExceptionName } from "./exceptions";
import type { FoundationContext } from "./host/types";
import { NOT_FOUND } from "./host/constants";
import { installInstanceValues } from "../objc/instance-values";
import { PostingStyle } from "./notification-queue";

const QUERY = "NSMetadataQuery";
const ITEM = "NSMetadataItem";
const VERSION = "NSFileVersion";
const BOOL_MASK = 0xff;
const Gathering = {
  Started: "NSMetadataQueryDidStartGatheringNotification",
  Finished: "NSMetadataQueryDidFinishGatheringNotification",
} as const;
const COPIED_PROPERTIES = [
  ["predicate", "setPredicate:"],
  ["searchScopes", "setSearchScopes:"],
  ["sortDescriptors", "setSortDescriptors:"],
] as const;
type Property = (typeof COPIED_PROPERTIES)[number][0];
interface Query {
  readonly values: Map<Property, number>;
  started: boolean;
  stopped: boolean;
}

/**
 * Spotlight and iCloud metadata on a device without an iCloud account: queries gather no results,
 * and local files have no other versions.
 */
export function installMetadataQuery(ctx: FoundationContext): void {
  const { method } = ctx;
  ctx.hostClass(QUERY, "NSObject");
  ctx.hostClass(ITEM, "NSObject");
  ctx.hostClass(VERSION, "NSObject");
  const queries = new Map<number, Query>();
  const query = (self: number): Query => {
    let found = queries.get(self);
    if (!found) {
      found = { values: new Map(), started: false, stopped: false };
      queries.set(self, found);
    }
    return found;
  };
  for (const [getter, setter] of COPIED_PROPERTIES) {
    method(QUERY, false, getter, (self) => query(self).values.get(getter) ?? 0);
    method(QUERY, false, setter, async (self, args) => {
      const { values } = query(self);
      const previous = values.get(getter);
      const value = args(Argument.First);
      if (value) values.set(getter, Number(await ctx.send(value, "copy")));
      else values.delete(getter);
      if (previous) await ctx.release(previous);
    });
  }
  const post = async (self: number, name: string): Promise<void> => {
    const notificationClass = ctx.h.classPointer("NSNotification");
    const note = await ctx.send(notificationClass, "notificationWithName:object:", [
      ctx.string(name),
      self,
    ]);
    const queue = await ctx.send(ctx.h.classPointer("NSNotificationQueue"), "defaultQueue");
    await ctx.send(Number(queue), "enqueueNotification:postingStyle:", [
      Number(note),
      PostingStyle.ASAP,
    ]);
  };
  method(QUERY, false, "startQuery", async (self) => {
    const state = query(self);
    if (state.started || !state.values.has("predicate")) return 0;
    state.started = true;
    await post(self, Gathering.Started);
    await post(self, Gathering.Finished);
    return 1;
  });
  method(QUERY, false, "stopQuery", (self) => {
    query(self).stopped = query(self).started;
  });
  method(QUERY, false, "isStarted", (self) => Number(query(self).started));
  method(QUERY, false, "isStopped", (self) => Number(query(self).stopped));
  method(QUERY, false, "isGathering", () => 0);
  for (const selector of ["disableUpdates", "enableUpdates"])
    method(QUERY, false, selector, () => undefined);
  method(QUERY, false, "resultCount", () => 0);
  method(QUERY, false, "results", () => ctx.autorelease(ctx.array([])));
  for (const selector of ["resultAtIndex:", "valueOfAttribute:forResultAtIndex:"])
    method(QUERY, false, selector, (_, args) =>
      ctx.h.raise(
        ExceptionName.Range,
        `*** -[NSMetadataQuery ${selector}]: index ${args(selector === "resultAtIndex:" ? Argument.First : Argument.Second)} beyond bounds for empty results`,
      ),
    );
  installQuerySettings(ctx, async (self) => {
    const state = queries.get(self);
    queries.delete(self);
    for (const value of state?.values.values() ?? []) await ctx.release(value);
    ctx.destroy(self);
  });
  method(ITEM, false, "valueForAttribute:", () => 0);
  method(ITEM, false, "attributes", () => ctx.autorelease(ctx.array([])));
  installFileVersions(ctx);
}

/** Settings a query keeps for the app; with no results there is nothing to group or batch. */
function installQuerySettings(
  ctx: FoundationContext,
  finish: (self: number) => Promise<void>,
): void {
  const { method } = ctx;
  const properties = {
    objects: ["searchItems", "valueListAttributes", "groupingAttributes", "operationQueue"],
    words: { delegate: 0 },
    doubles: { notificationBatchingInterval: 1 },
  };
  installInstanceValues(ctx, QUERY, properties, finish);
  for (const selector of ["enumerateResultsUsingBlock:", "enumerateResultsWithOptions:usingBlock:"])
    method(QUERY, false, selector, () => undefined);
  method(QUERY, false, "indexOfResult:", () => NOT_FOUND);
  method(QUERY, false, "groupedResults", () => ctx.autorelease(ctx.array([])));
  method(QUERY, false, "valueLists", () => ctx.h.property({}));
  method(ITEM, false, "valuesForAttributes:", () => ctx.h.property({}));
}

function installFileVersions(ctx: FoundationContext): void {
  const { method } = ctx;
  const resolved = new Set<number>();
  for (const selector of ["otherVersionsOfItemAtURL:", "unresolvedConflictVersionsOfItemAtURL:"])
    method(VERSION, true, selector, () => ctx.autorelease(ctx.array([])));
  method(VERSION, true, "removeOtherVersionsOfItemAtURL:error:", () => 1);
  method(VERSION, false, "isResolved", (self) => Number(resolved.has(self)));
  method(VERSION, false, "setResolved:", (self, args) => {
    if (args(Argument.First) & BOOL_MASK) resolved.add(self);
    else resolved.delete(self);
  });
  method(VERSION, false, "dealloc", (self) => {
    resolved.delete(self);
    ctx.destroy(self);
  });
}
