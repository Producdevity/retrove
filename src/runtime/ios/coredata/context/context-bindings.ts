import { Accessors } from "../accessors";
import { CdClass, ErrorCode, ROOT_CLASS } from "../constants";
import { CoreDataError, reporting } from "../errors";
import { flag, inconsistent, invalid } from "../host";
import { Argument } from "../../objc/host";
import { doubleBits, doubleFromBits } from "../../abi/scalars";
import { replaceHeld } from "../model/copies";
import {
  Concurrency,
  hasChanges,
  newContext,
  type ContextState,
  type ObjectState,
} from "../object/state";
import type { ObjectId } from "../store/cells";
import { installLocking } from "../store/coordinator-bindings";
import { withKeepAlive } from "../keep-alive";
import { MergeType, type Conflicts } from "./conflicts";
import type { Contexts } from "./contexts";
import type { Refreshing } from "./refreshing";
import type { Saving } from "./saving";
import { forgetSource } from "./source";

const { Context } = CdClass;
const CHECKPOINT = "NSUndoManagerCheckpointNotification";
const PROCESS = "processPendingChanges";

export interface ContextParts {
  readonly contexts: Contexts;
  readonly saving: Saving;
  readonly refreshing: Refreshing;
  readonly conflicts: Conflicts;
}
/** NSManagedObjectContext, apart from fetching and queues. */
export function installContexts(parts: ContextParts): void {
  const { contexts } = parts,
    { host } = contexts.objects;
  installLifetime(contexts);
  installSettings(parts);
  installConnections(contexts);
  installObjects(parts);
  installIdentities(contexts);
  installChanges(parts);
  installUndo(contexts);
  installLocking(host, Context, (self) => contexts.table.of(self));
}
function installLifetime(contexts: Contexts): void {
  const { host } = contexts.objects;
  const start = (self: number, concurrency: number): number => {
    contexts.table.set(self, newContext(self, concurrency));
    return self;
  };
  host.method(Context, false, "init", (self) => start(self, Concurrency.Confinement));
  host.method(Context, false, "initWithConcurrencyType:", (self, args) =>
    start(self, args(Argument.First)),
  );
  host.method(Context, true, "new", async (cls) =>
    host.object(await host.object(cls, "alloc"), "init"),
  );
  host.method(Context, false, "dealloc", async (self) => {
    const context = contexts.table.find(self);
    if (context) {
      await setUndoManager(contexts, context, 0);
      await contexts.reset(context);
      contexts.table.delete(self);
      for (const held of [
        context.mergePolicy,
        context.userInfo,
        context.lock,
        context.coordinator?.pointer,
        context.parent?.pointer,
      ])
        if (held) await host.release(held);
      if (context.queue) await host.core.late.dispatch().releaseQueue(context.queue);
    }
    await host.inherited(ROOT_CLASS, "dealloc", self, []);
  });
}
function installSettings({ contexts, conflicts }: ContextParts): void {
  const { host } = contexts.objects;
  const own = new Accessors<ContextState>(host, Context, (self) => contexts.table.of(self));
  own.word("concurrencyType", (context) => context.concurrency);
  own.held("mergePolicy", "mergePolicy", (context) => context);
  host.method(Context, false, "mergePolicy", (self) => {
    const { mergePolicy } = contexts.table.of(self);
    return mergePolicy || conflicts.policy(MergeType.Error);
  });
  own.word("userInfo", (context) => {
    context.userInfo ||= host.retain(host.mutableDictionary([]));
    return context.userInfo;
  });
  own.flag(
    "propagatesDeletesAtEndOfEvent",
    (context) => context.propagates,
    (context, value) => {
      context.propagates = value;
    },
    "propagatesDeletesAtEndOfEvent",
  );
  own.flag(
    "retainsRegisteredObjects",
    (context) => context.retains,
    async (context, value) => {
      if (context.retains === value) return;
      context.retains = value;
      for (const { pointer } of [...context.objects.values()])
        if (value) host.retain(pointer);
        else await host.release(pointer);
    },
    "retainsRegisteredObjects",
  );
  host.method(Context, false, "stalenessInterval", (self) =>
    doubleBits(contexts.table.of(self).staleness),
  );
  host.method(Context, false, "setStalenessInterval:", (self, args) => {
    contexts.table.of(self).staleness = doubleFromBits(args(Argument.First), args(Argument.Second));
  });
}
function installConnections(contexts: Contexts): void {
  const { host, stores } = contexts.objects;
  host.method(Context, false, "persistentStoreCoordinator", (self) => {
    let top = contexts.table.of(self);
    while (top.parent) top = top.parent;
    return top.coordinator?.pointer ?? 0;
  });
  host.method(Context, false, "setPersistentStoreCoordinator:", async (self, args) => {
    const context = contexts.table.of(self),
      pointer = args(Argument.First),
      old = context.coordinator?.pointer;
    if (old === pointer) return;
    if (context.parent)
      throw invalid("Context already has a parent context; cannot set a persistent store.");
    if (context.objects.size && old) await contexts.reset(context);
    context.coordinator = pointer ? stores.coordinators.of(pointer) : undefined;
    forgetSource(context);
    if (pointer) host.retain(pointer);
    if (old) await host.release(old);
  });
  host.method(Context, false, "parentContext", (self) => {
    const { parent } = contexts.table.of(self);
    return parent?.pointer ?? 0;
  });
  host.method(Context, false, "setParentContext:", async (self, args) => {
    const context = contexts.table.of(self),
      pointer = args(Argument.First),
      old = context.parent?.pointer;
    if (old === pointer) return;
    if (context.coordinator) throw invalid("Context already has a coordinator;  cannot replace.");
    const parent = pointer ? contexts.table.of(pointer) : undefined;
    if (parent?.concurrency === Concurrency.Confinement)
      throw invalid(
        "Parent NSManagedObjectContext must use either NSPrivateQueueConcurrencyType or NSMainQueueConcurrencyType.",
      );
    if (pointer) host.retain(pointer);
    context.parent = parent;
    forgetSource(context);
    if (old) await host.release(old);
  });
}
function installObjects({ contexts, refreshing }: ContextParts): void {
  const { host, states } = contexts.objects;
  const { changes } = contexts.properties;
  host.method(Context, false, "insertObject:", (self, args) =>
    contexts.insert(contexts.table.of(self), states.of(args(Argument.First))),
  );
  host.method(Context, false, "deleteObject:", (self, args) =>
    contexts.delete(contexts.table.of(self), states.of(args(Argument.First))),
  );
  host.method(Context, false, "assignObject:toPersistentStore:", (_, args) => {
    const state = states.of(args(Argument.First)),
      store = contexts.objects.stores.stores.of(args(Argument.Second));
    if (!state.id.current.temporary && state.id.current.store !== store)
      throw invalid("Can't reassign an object to a different store once it has been saved.");
    state.store = store;
  });
  host.method(Context, false, "detectConflictsForObject:", (self, args) => {
    changes.hold(contexts.table.of(self).watched, states.of(args(Argument.First)));
  });
  host.method(Context, false, "refreshObject:mergeChanges:", (self, args) =>
    refreshing.refresh(
      contexts.table.of(self),
      states.of(args(Argument.First)),
      flag(args, Argument.Second),
    ),
  );
  const listed: Readonly<Record<string, (context: ContextState) => Iterable<ObjectState>>> = {
    insertedObjects: (context) => context.inserted,
    updatedObjects: (context) => context.updated,
    deletedObjects: (context) => context.deleted,
    registeredObjects: (context) => context.objects.values(),
  };
  for (const [selector, of] of Object.entries(listed))
    host.method(Context, false, selector, (self) =>
      host.set([...of(contexts.table.of(self))].map((state) => state.pointer)),
    );
}
function installIdentities(contexts: Contexts): void {
  const { objects } = contexts,
    { host, stores } = objects;
  const localized = (context: ContextState, pointer: number): ObjectId => {
    if (!pointer) throw invalid("An NSManagedObjectID is required");
    const id = stores.ids.of(pointer);
    let top = context;
    while (top.parent) top = top.parent;
    return (top.coordinator && stores.localized(top.coordinator, id)) ?? id.current;
  };
  host.method(Context, false, "objectRegisteredForID:", (self, args) => {
    const context = contexts.table.of(self);
    const found = context.objects.get(localized(context, args(Argument.First)).identity);
    return found?.pointer ?? 0;
  });
  host.method(Context, false, "objectWithID:", (self, args) => {
    const context = contexts.table.of(self);
    return objects.object(context, localized(context, args(Argument.First))).pointer;
  });
  host.method(Context, false, "existingObjectWithID:error:", (self, args) => {
    const context = contexts.table.of(self),
      id = localized(context, args(Argument.First));
    return reporting(host, args(Argument.Second), async () => {
      const known = context.objects.get(id.identity);
      if (known && !known.fault) return known.deleted ? missing() : known.pointer;
      if (!(await objects.record(context, id))) return missing();
      return objects.object(context, id).pointer;
    });
  });
}
const missing = (): never => {
  throw new CoreDataError(ErrorCode.ReferentialIntegrity, "");
};
function installChanges({ contexts, saving, refreshing }: ContextParts): void {
  const { host, states } = contexts.objects;
  host.method(Context, false, "hasChanges", (self) =>
    Number(hasChanges(contexts.table.of(self)) || contexts.table.of(self).doomed.size > 0),
  );
  host.method(Context, false, PROCESS, (self) => contexts.process(contexts.table.of(self)));
  host.method(Context, false, "save:", (self, args) => {
    const context = contexts.table.of(self);
    if (context.parent === undefined && !context.coordinator && hasChanges(context))
      throw inconsistent("This NSManagedObjectContext has no coordinator and cannot save");
    return withKeepAlive(host, [self], () =>
      reporting(host, args(Argument.First), async () => {
        await saving.save(context);
        return 1;
      }),
    );
  });
  host.method(Context, false, "reset", (self) => contexts.reset(contexts.table.of(self)));
  host.method(Context, false, "rollback", (self) => refreshing.rollback(contexts.table.of(self)));
  host.method(Context, false, "mergeChangesFromContextDidSaveNotification:", (self, args) =>
    refreshing.merge(contexts.table.of(self), args(Argument.First)),
  );
  host.method(Context, false, "obtainPermanentIDsForObjects:error:", (self, args) => {
    const context = contexts.table.of(self);
    const wanted = host.items(args(Argument.First)).map((pointer) => states.of(pointer));
    return reporting(host, args(Argument.Second), () => {
      saving.obtainIds(context, wanted);
      return 1;
    });
  });
}
async function setUndoManager(
  contexts: Contexts,
  context: ContextState,
  manager: number,
): Promise<void> {
  const { host } = contexts.objects;
  if (context.undoManager === manager) return;
  const center = await host.object(host.classNamed("NSNotificationCenter"), "defaultCenter"),
    name = host.string(CHECKPOINT),
    old = context.undoManager;
  if (old) {
    await host.send(old, "removeAllActionsWithTarget:", [context.pointer]);
    await host.send(center, "removeObserver:name:object:", [context.pointer, name, old]);
  }
  // Groups the app opens and closes itself must hold what changed in between.
  if (manager)
    await host.send(center, "addObserver:selector:name:object:", [
      ...[context.pointer, host.core.registry.selector(PROCESS), name],
      manager,
    ]);
  await replaceHeld(host, context, "undoManager", manager);
}
function installUndo(contexts: Contexts): void {
  const { host } = contexts.objects;
  host.method(Context, false, "undoManager", (self) => contexts.table.of(self).undoManager);
  host.method(Context, false, "setUndoManager:", async (self, args) => {
    const context = contexts.table.of(self);
    await contexts.process(context);
    await setUndoManager(contexts, context, args(Argument.First));
  });
  for (const selector of ["undo", "redo"])
    host.method(Context, false, selector, async (self) => {
      const context = contexts.table.of(self);
      await contexts.process(context);
      if (context.undoManager) await host.send(context.undoManager, selector);
    });
}
