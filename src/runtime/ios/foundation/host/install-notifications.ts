import { Argument } from "../../objc/host";
import { keptAlive } from "../../objc/kept-alive";
import {
  BLOCK_INVOKE_OFFSET,
  NOTIFICATION_BYTES,
  NOTIFICATION_FIELDS,
  NotificationField,
} from "./constants";
import type { DispatchService, FoundationContext } from "./types";
import { readString } from "../../../memory/guest-memory";

const CENTER = "NSNotificationCenter";
const NOTIFICATION = "NSNotification";
const BLOCK_OBSERVER = "__NSObserver";
interface Observer {
  observer: number;
  sel: number;
  name: string | null;
  sender: number;
  /** Copied handler of a block registration; the center owns it and the observer token. */
  block?: number;
}

/** Gives an observer the notification; others may remove and release it meanwhile. */
async function deliver(
  ctx: FoundationContext,
  dispatch: () => DispatchService,
  { observer, sel, block }: Observer,
  pointer: number,
): Promise<void> {
  if (block === undefined) {
    const selector = readString(ctx.cpu, sel);
    const { lifetime, retain, release, send } = ctx;
    await keptAlive({ owned: lifetime.owned, retain, release }, observer, () =>
      send(observer, selector, [pointer]),
    );
    return;
  }
  const held = await dispatch().copy(block);
  try {
    await ctx.callBlock(ctx.read(held + BLOCK_INVOKE_OFFSET), [held, pointer]);
  } finally {
    await dispatch().release(held);
  }
}

export function installNotifications(ctx: FoundationContext): void {
  const { method, hostClass, h, text, read, retain, release, autorelease } = ctx;
  hostClass(CENTER, "NSObject");
  hostClass(BLOCK_OBSERVER, "NSObject");
  const notification = installNotificationObjects(ctx);
  const observers: Observer[] = [];
  const dispatch = () => {
    const service = ctx.getDispatch();
    if (!service) throw new Error("Dispatch services are unavailable");
    return service;
  };
  // Delivery is synchronous on the posting thread: Apple waits for queued observers before returning.
  method(CENTER, false, "addObserverForName:object:queue:usingBlock:", async (_, args) => {
    const block = await dispatch().copy(args(Argument.Fourth));
    const observer = ctx.alloc(h.classPointer(BLOCK_OBSERVER));
    observers.push({
      observer,
      sel: 0,
      name: args(0) ? text(args(0)) : null,
      sender: args(1),
      block,
    });
    return autorelease(retain(observer));
  });
  method(CENTER, true, "defaultCenter", h.singleton(CENTER));
  method(CENTER, false, "addObserver:selector:name:object:", (_, args) => {
    observers.push({
      observer: args(0),
      sel: args(1),
      name: args(Argument.Third) ? text(args(Argument.Third)) : null,
      sender: args(Argument.Fourth),
    });
  });
  const remove = async (args: (index: number) => number, filtering: boolean): Promise<void> => {
    const name = filtering && args(1) ? text(args(1)) : null;
    const sender = filtering ? args(Argument.Third) : 0;
    for (let index = observers.length - 1; index >= 0; index--) {
      const entry = observers[index];
      if (!entry) continue;
      if (
        entry.observer === args(0) &&
        (!name || entry.name === name) &&
        (!sender || entry.sender === sender)
      ) {
        observers.splice(index, 1);
        if (entry.block === undefined) continue;
        await dispatch().release(entry.block);
        await release(entry.observer);
      }
    }
  };
  method(CENTER, false, "removeObserver:", (_, args) => remove(args, false));
  method(CENTER, false, "removeObserver:name:object:", (_, args) => remove(args, true));
  const post = async (pointer: number): Promise<void> => {
    const name = text(read(pointer + NotificationField.Name));
    const sender = read(pointer + NotificationField.Sender);
    for (const entry of [...observers]) {
      if (
        (entry.name === null || entry.name === name) &&
        (!entry.sender || entry.sender === sender) &&
        observers.includes(entry)
      )
        await deliver(ctx, dispatch, entry, pointer);
    }
  };
  method(CENTER, false, "postNotification:", (_, args) => post(args(0)));
  method(CENTER, false, "postNotificationName:object:", (_, args) =>
    post(notification(args(0), args(1), 0)),
  );
  method(CENTER, false, "postNotificationName:object:userInfo:", (_, args) =>
    post(notification(args(0), args(1), args(Argument.Third))),
  );
}

function installNotificationObjects(
  ctx: FoundationContext,
): (name: number, sender: number, userInfo: number) => number {
  const { method, hostClass, h, read, write, retain, release, autorelease } = ctx;
  hostClass(NOTIFICATION, "NSObject", NOTIFICATION_BYTES);
  const fill = (pointer: number, name: number, sender: number, userInfo: number): number => {
    write(pointer + NotificationField.Name, retain(name));
    write(pointer + NotificationField.Sender, retain(sender));
    write(pointer + NotificationField.UserInfo, retain(userInfo));
    return pointer;
  };
  const notification = (name: number, sender: number, userInfo: number): number =>
    autorelease(fill(ctx.alloc(h.classPointer(NOTIFICATION)), name, sender, userInfo));
  method(NOTIFICATION, false, "initWithName:object:userInfo:", (self, args) =>
    fill(self, args(0), args(1), args(Argument.Third)),
  );
  for (const selector of ["copy", "copyWithZone:"]) method(NOTIFICATION, false, selector, retain);
  method(NOTIFICATION, true, "notificationWithName:object:", (_, args) =>
    notification(args(0), args(1), 0),
  );
  method(NOTIFICATION, true, "notificationWithName:object:userInfo:", (_, args) =>
    notification(args(0), args(1), args(Argument.Third)),
  );
  for (const [name, offset] of [
    ["name", NotificationField.Name],
    ["object", NotificationField.Sender],
    ["userInfo", NotificationField.UserInfo],
  ] as const) {
    method(NOTIFICATION, false, name, (self) => read(self + offset));
  }
  method(NOTIFICATION, false, "dealloc", async (self) => {
    for (const offset of NOTIFICATION_FIELDS) await release(read(self + offset));
    ctx.destroy(self);
  });
  return notification;
}
