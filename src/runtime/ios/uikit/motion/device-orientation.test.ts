import { expect, test } from "vite-plus/test";
import type { HostMethod } from "../../objc/host";
import { DeviceOrientation, installDeviceOrientation } from "./device-orientation";

const Pointer = { Device: 0x100, Center: 0x200, DeviceClass: 0x300, CenterClass: 0x400 } as const;

function fixture(initial: number) {
  const methods = new Map<string, HostMethod>();
  const posts: [string, number][] = [];
  const strings = new Map<number, string>();
  let orientation = initial;
  const notifier = installDeviceOrientation(
    {
      method: (_cls, _static, selector, implementation) => {
        methods.set(selector, implementation);
      },
      string: (value) => {
        const pointer = 0x1000 + strings.size;
        strings.set(pointer, value);
        return pointer;
      },
      classPointer: (name) => (name === "UIDevice" ? Pointer.DeviceClass : Pointer.CenterClass),
      send: async (receiver, selector, args = []) => {
        if (selector === "currentDevice" && receiver === Pointer.DeviceClass) return Pointer.Device;
        if (selector === "defaultCenter" && receiver === Pointer.CenterClass) return Pointer.Center;
        if (selector === "postNotificationName:object:" && receiver === Pointer.Center) {
          const [name = 0, object = 0] = args;
          posts.push([strings.get(name) ?? "", object]);
        }
        return 0;
      },
    },
    () => orientation,
  );
  const call = async (selector: string) => {
    const implementation = methods.get(selector);
    if (!implementation) throw new Error(`missing ${selector}`);
    return await implementation(Pointer.Device, () => 0);
  };
  return {
    notifier,
    posts,
    call,
    rotate: (value: number) => {
      orientation = value;
    },
  };
}
const CHANGED = "UIDeviceOrientationDidChangeNotification";

test("orientation stays unknown and unposted until generation begins", async () => {
  const { notifier, posts, call } = fixture(DeviceOrientation.LandscapeLeft);
  expect(await call("orientation")).toBe(DeviceOrientation.Unknown);
  await notifier.pump();
  expect(posts).toEqual([]);
  await call("beginGeneratingDeviceOrientationNotifications");
  expect(await call("isGeneratingDeviceOrientationNotifications")).toBe(1);
  expect(await call("orientation")).toBe(DeviceOrientation.LandscapeLeft);
});

test("the first known orientation and each change post one notification", async () => {
  const { notifier, posts, call, rotate } = fixture(DeviceOrientation.Portrait);
  await call("beginGeneratingDeviceOrientationNotifications");
  await notifier.pump(false);
  expect(posts).toEqual([]);
  await notifier.pump();
  await notifier.pump();
  expect(posts).toEqual([[CHANGED, Pointer.Device]]);
  rotate(DeviceOrientation.LandscapeRight);
  await notifier.pump();
  expect(posts).toEqual([
    [CHANGED, Pointer.Device],
    [CHANGED, Pointer.Device],
  ]);
});

test("an unknown orientation posts nothing, and ending generation starts over", async () => {
  const { notifier, posts, call, rotate } = fixture(DeviceOrientation.Unknown);
  await call("beginGeneratingDeviceOrientationNotifications");
  await notifier.pump();
  expect(posts).toEqual([]);
  rotate(DeviceOrientation.Portrait);
  await notifier.pump();
  await call("endGeneratingDeviceOrientationNotifications");
  expect(await call("orientation")).toBe(DeviceOrientation.Unknown);
  await call("beginGeneratingDeviceOrientationNotifications");
  await notifier.pump();
  expect(posts).toHaveLength(2);
});
