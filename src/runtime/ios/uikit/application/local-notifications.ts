import { doubleFromBigInt } from "../../abi/scalars";
import { Argument, type FoundationHost, type HostResult } from "../../objc/host";
import { installInstanceValues } from "../../objc/instance-values";

const CLASS = "UILocalNotification";
const APPLICATION_CLASS = "UIApplication";
const RECEIVED = "application:didReceiveLocalNotification:";
const MILLISECONDS_PER_SECOND = 1000;
const OBJECTS = [
  "alertBody",
  "alertAction",
  "alertLaunchImage",
  "soundName",
  "fireDate",
  "timeZone",
  "userInfo",
  "repeatCalendar",
] as const;
const WORDS = { repeatInterval: 0, applicationIconBadgeNumber: 0, hasAction: 1 } as const;
/** Seconds in the NSCalendarUnit values with a fixed length. */
const REPEAT_SECONDS: Readonly<Record<number, number>> = {
  16: 86_400,
  32: 3600,
  64: 60,
  256: 604_800,
};
interface NotificationHost extends FoundationHost {
  send(self: number, selector: string, args?: number[], optional?: boolean): Promise<HostResult>;
  array(values: readonly number[]): number;
  application(): { readonly application: number; readonly delegate: number };
}
export interface LocalNotifications {
  /** Delivers the notifications that have come due to the running app. */
  pump(): Promise<void> | undefined;
}

/** Local notifications, which reach the delegate while the app runs; nothing shows once it closes. */
export function installLocalNotifications(
  host: NotificationHost,
  now: () => number = () => Date.now() / MILLISECONDS_PER_SECOND,
): LocalNotifications {
  const notificationClass = host.hostClass(CLASS, "NSObject");
  const values = installInstanceValues(host, CLASS, { objects: OBJECTS, words: WORDS });
  /** Scheduled copies and when each fires next, in seconds since 1970. */
  const scheduled = new Map<number, number>();
  const copy = async (source: number): Promise<number> => {
    const target = host.alloc(notificationClass);
    for (const name of OBJECTS) await values.hold(target, name, values.get(source, name));
    for (const name of Object.keys(WORDS)) values.set(target, name, values.get(source, name));
    return target;
  };
  const fireTime = async (notification: number): Promise<number> => {
    const date = values.get(notification, "fireDate");
    const seconds = date ? await host.send(date, "timeIntervalSince1970") : undefined;
    return typeof seconds === "bigint" ? doubleFromBigInt(seconds) : now();
  };
  const cancel = async (notification: number): Promise<void> => {
    if (scheduled.delete(notification)) await host.release(notification);
  };
  const sameObjects = async (first: number, second: number): Promise<boolean> => {
    for (const name of ["fireDate", "alertBody", "userInfo"]) {
      const one = values.get(first, name),
        other = values.get(second, name);
      if (one !== other && !(one && other && (await host.send(one, "isEqual:", [other]))))
        return false;
    }
    return true;
  };
  const deliver = async (notification: number): Promise<void> => {
    const { application, delegate } = host.application();
    if (delegate) await host.send(delegate, RECEIVED, [application, notification], true);
  };
  host.method(CLASS, false, "copyWithZone:", copy);
  host.method(CLASS, false, "copy", copy);
  host.method(APPLICATION_CLASS, false, "scheduleLocalNotification:", async (_, args) => {
    const source = args(Argument.First);
    if (source) scheduled.set(await copy(source), await fireTime(source));
  });
  host.method(APPLICATION_CLASS, false, "presentLocalNotificationNow:", async (_, args) => {
    if (args(Argument.First)) scheduled.set(await copy(args(Argument.First)), now());
  });
  host.method(APPLICATION_CLASS, false, "scheduledLocalNotifications", () =>
    host.array([...scheduled.keys()]),
  );
  host.method(APPLICATION_CLASS, false, "cancelAllLocalNotifications", async () => {
    for (const notification of [...scheduled.keys()]) await cancel(notification);
  });
  host.method(APPLICATION_CLASS, false, "cancelLocalNotification:", async (_, args) => {
    for (const notification of [...scheduled.keys()])
      if (
        notification === args(Argument.First) ||
        (await sameObjects(notification, args(Argument.First)))
      )
        await cancel(notification);
  });
  const deliverDue = async (time: number): Promise<void> => {
    for (const [notification, due] of [...scheduled]) {
      if (due > time || !scheduled.has(notification)) continue;
      const period = REPEAT_SECONDS[values.get(notification, "repeatInterval")];
      host.autorelease(host.retain(notification));
      if (period)
        scheduled.set(notification, due + (Math.floor((time - due) / period) + 1) * period);
      else await cancel(notification);
      await deliver(notification);
    }
  };
  return {
    pump(): Promise<void> | undefined {
      const time = now();
      for (const due of scheduled.values()) if (due <= time) return deliverDue(time);
      return undefined;
    },
  };
}
