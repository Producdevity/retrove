import { ExceptionName } from "../foundation/exceptions";
import type { ObjcCore } from "./core";
import { Argument, type HostResult } from "./host";
import { indexedMutation, setMutation } from "./key-value-mutations";
import { keyValueObserving } from "./key-value-observing";
import { exceptionRaiser, isLandingPad, objectText, receiverText } from "./key-value-raising";

const OBJECT = "NSObject";
const NOT_FOUND = 0x7fffffff;
const COLLECTIONS = ["NSArray", "NSSet", "NSOrderedSet"];
const ADD = "addObserver:forKeyPath:options:context:";
const REMOVE = "removeObserver:forKeyPath:context:";
const REMOVE_SHORT = "removeObserver:forKeyPath:";
const ADD_AT = "addObserver:toObjectsAtIndexes:forKeyPath:options:context:";
const REMOVE_AT = "removeObserver:fromObjectsAtIndexes:forKeyPath:context:";
const REMOVE_AT_SHORT = "removeObserver:fromObjectsAtIndexes:forKeyPath:";
const OBSERVE = "observeValueForKeyPath:ofObject:change:context:";
const IndexedArgument = { Observer: 0, Indexes: 1, KeyPath: 2, Options: 3, Context: 4 } as const;
const AddArgument = { Observer: 0, KeyPath: 1, Options: 2, Context: 3 } as const;
const RemoveArgument = { Observer: 0, KeyPath: 1, Context: 2 } as const;

/** Sends `selector` to each element of `array` that `indexes` selects. */
async function forEachIndexed(
  core: ObjcCore,
  array: number,
  indexes: number,
  apply: (element: number) => Promise<HostResult>,
): Promise<HostResult> {
  const { send } = core.messenger;
  let index = Number(await send(indexes, "firstIndex"));
  while (index !== NOT_FOUND) {
    const element = await send(array, "objectAtIndex:", [index]);
    if (typeof element === "number" && element) {
      const result = await apply(element);
      if (isLandingPad(result)) return result;
    }
    index = Number(await send(indexes, "indexGreaterThanIndex:", [index]));
  }
  return undefined;
}
function installCollections(core: ObjcCore): void {
  const { method } = core.registry;
  const raise = exceptionRaiser(core);
  const text = core.strings.text;
  const unsupported = (selector: string, keyPath: number) => async (self: number) =>
    raise(
      ExceptionName.InvalidArgument,
      `${await receiverText(core, self, selector)} is not supported. Key path: ${text(keyPath)}`,
    );
  for (const cls of COLLECTIONS) {
    method(cls, false, ADD, (self, args) => unsupported(ADD, args(AddArgument.KeyPath))(self));
    method(cls, false, REMOVE, (self, args) =>
      unsupported(REMOVE, args(RemoveArgument.KeyPath))(self),
    );
    method(cls, false, REMOVE_SHORT, (self, args) => unsupported(REMOVE_SHORT, args(1))(self));
  }
  const { send } = core.messenger;
  method("NSArray", false, ADD_AT, (self, args) =>
    forEachIndexed(core, self, args(IndexedArgument.Indexes), (element) =>
      send(element, ADD, [
        args(IndexedArgument.Observer),
        args(IndexedArgument.KeyPath),
        args(IndexedArgument.Options),
        args(IndexedArgument.Context),
      ]),
    ),
  );
  method("NSArray", false, REMOVE_AT, (self, args) =>
    forEachIndexed(core, self, args(IndexedArgument.Indexes), (element) =>
      send(element, REMOVE, [
        args(IndexedArgument.Observer),
        args(IndexedArgument.KeyPath),
        args(IndexedArgument.Options),
      ]),
    ),
  );
  method("NSArray", false, REMOVE_AT_SHORT, (self, args) =>
    forEachIndexed(core, self, args(IndexedArgument.Indexes), (element) =>
      send(element, REMOVE_SHORT, [args(IndexedArgument.Observer), args(IndexedArgument.KeyPath)]),
    ),
  );
}
/** Key-value observing on NSObject: registration, manual notifications and observation info. */
export function installKeyValueObserving(core: ObjcCore): void {
  const { registry, ownership, strings } = core;
  const { method } = registry;
  const observing = keyValueObserving(core);
  const raise = exceptionRaiser(core);
  const infos = new Map<number, number>();
  ownership.onDestroy((self) => void infos.delete(self));
  method(OBJECT, false, ADD, (self, args) =>
    observing.add(
      self,
      args(AddArgument.Observer),
      strings.text(args(AddArgument.KeyPath)),
      args(AddArgument.Options),
      args(AddArgument.Context),
    ),
  );
  method(OBJECT, false, REMOVE, (self, args) =>
    observing.remove(
      self,
      args(RemoveArgument.Observer),
      strings.text(args(RemoveArgument.KeyPath)),
      args(RemoveArgument.Context),
    ),
  );
  method(OBJECT, false, REMOVE_SHORT, (self, args) =>
    observing.remove(
      self,
      args(RemoveArgument.Observer),
      strings.text(args(RemoveArgument.KeyPath)),
      undefined,
    ),
  );
  method(OBJECT, false, OBSERVE, async (self, args) =>
    raise(
      ExceptionName.InternalInconsistency,
      `${objectText(core, self)}: An ${OBSERVE} message was received but not handled.\nKey path: ${strings.text(args(Argument.First))}`,
    ),
  );
  const changed = async (self: number, key: number): Promise<HostResult> => {
    const result = await observing.did(self, strings.text(key));
    if (isLandingPad(result)) return result;
    await core.late.foundation().operationsChanged(self);
    return undefined;
  };
  method(OBJECT, false, "willChangeValueForKey:", (self, args) =>
    observing.will(self, strings.text(args(Argument.First))),
  );
  method(OBJECT, false, "didChangeValueForKey:", (self, args) =>
    changed(self, args(Argument.First)),
  );
  method(OBJECT, false, "willChange:valuesAtIndexes:forKey:", (self, args) =>
    observing.will(
      self,
      strings.text(args(Argument.Third)),
      indexedMutation(args(Argument.First), args(Argument.Second)),
    ),
  );
  method(OBJECT, false, "didChange:valuesAtIndexes:forKey:", (self, args) =>
    changed(self, args(Argument.Third)),
  );
  method(OBJECT, false, "willChangeValueForKey:withSetMutation:usingObjects:", (self, args) =>
    observing.will(
      self,
      strings.text(args(Argument.First)),
      setMutation(args(Argument.Second), args(Argument.Third)),
    ),
  );
  method(OBJECT, false, "didChangeValueForKey:withSetMutation:usingObjects:", (self, args) =>
    changed(self, args(Argument.First)),
  );
  method(OBJECT, false, "observationInfo", (self) => infos.get(self) ?? 0);
  method(OBJECT, false, "setObservationInfo:", (self, args) => {
    infos.set(self, args(Argument.First));
  });
  method(OBJECT, true, "automaticallyNotifiesObserversForKey:", () => 1);
  installCollections(core);
}
