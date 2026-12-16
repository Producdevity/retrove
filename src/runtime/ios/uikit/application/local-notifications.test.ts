import { expect, test } from "vite-plus/test";
import { doubleBits } from "../../abi/scalars";
import type { HostMethod } from "../../objc/host";
import { installLocalNotifications } from "./local-notifications";

const [APPLICATION, DELEGATE, DATE, SOURCE] = [1, 2, 50, 60];
const MINUTE_UNIT = 64;
const setup = () => {
  const methods = new Map<string, HostMethod>(),
    delivered: number[] = [],
    live = new Set<number>();
  let time = 0,
    next = 100,
    listed: readonly number[] = [];
  const notifications = installLocalNotifications(
    {
      hostClass: () => 3,
      method: (className, _, selector, implementation) =>
        methods.set(`${className} ${selector}`, implementation),
      alloc: () => {
        live.add(next);
        return next++;
      },
      destroy: (pointer) => void live.delete(pointer),
      retain: (pointer) => pointer,
      release: async (pointer) => void live.delete(pointer),
      autorelease: (pointer) => pointer,
      text: () => "",
      string: () => 0,
      write: () => undefined,
      send: async (receiver, selector, args = []) => {
        if (receiver === DATE) return selector === "timeIntervalSince1970" ? doubleBits(10) : 1;
        if (receiver === DELEGATE) delivered.push(args[1] ?? 0);
        return 0;
      },
      array: (values) => {
        listed = values;
        return 0;
      },
      application: () => ({ application: APPLICATION, delegate: DELEGATE }),
    },
    () => time,
  );
  const call = (name: string, self: number, ...args: number[]) =>
    methods.get(name)?.(self, (index) => args[index] ?? 0);
  return {
    call,
    delivered,
    live,
    at: async (seconds: number) => {
      time = seconds;
      await notifications.pump();
      return delivered.splice(0).length;
    },
    scheduled: () => {
      void call("UIApplication scheduledLocalNotifications", APPLICATION);
      return listed.length;
    },
  };
};

test("a notification is copied, delivered once when due and then dropped", async () => {
  const x = setup();
  await x.call("UILocalNotification setFireDate:", SOURCE, DATE);
  await x.call("UIApplication scheduleLocalNotification:", APPLICATION, SOURCE);
  expect(x.scheduled()).toBe(1);
  expect(await x.at(9)).toBe(0);
  expect(await x.at(10)).toBe(1);
  expect(await x.at(11)).toBe(0);
  expect([x.scheduled(), x.live.size]).toEqual([0, 0]);
});

test("a repeating notification fires once per period until it is cancelled", async () => {
  const x = setup();
  await x.call("UILocalNotification setFireDate:", SOURCE, DATE);
  await x.call("UILocalNotification setRepeatInterval:", SOURCE, MINUTE_UNIT);
  await x.call("UIApplication scheduleLocalNotification:", APPLICATION, SOURCE);
  expect([await x.at(10), await x.at(69), await x.at(70), await x.at(400)]).toEqual([1, 0, 1, 1]);
  await x.call("UIApplication cancelLocalNotification:", APPLICATION, SOURCE);
  expect([await x.at(1000), x.scheduled()]).toEqual([0, 0]);
});
