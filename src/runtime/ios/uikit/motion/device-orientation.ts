import type { FoundationHost } from "../../objc/host";

const DEVICE = "UIDevice";
const CENTER = "NSNotificationCenter";
const CHANGED = "UIDeviceOrientationDidChangeNotification";
export const DeviceOrientation = {
  Unknown: 0,
  Portrait: 1,
  PortraitUpsideDown: 2,
  LandscapeLeft: 3,
  LandscapeRight: 4,
} as const;
const ScreenOrientation: Readonly<Record<string, number>> = {
  "portrait-primary": DeviceOrientation.Portrait,
  "portrait-secondary": DeviceOrientation.PortraitUpsideDown,
  "landscape-primary": DeviceOrientation.LandscapeLeft,
  "landscape-secondary": DeviceOrientation.LandscapeRight,
};
export function browserDeviceOrientation(): number {
  const type = globalThis.screen?.orientation?.type;
  return (type === undefined ? undefined : ScreenOrientation[type]) ?? DeviceOrientation.Unknown;
}
interface DeviceOrientationHost extends Pick<FoundationHost, "method" | "string"> {
  send(receiver: number, selector: string, args?: number[]): Promise<number>;
  classPointer(name: string): number;
}
/**
 * UIDevice orientation and its change notification. Once generation begins, iOS posts the
 * notification as soon as the orientation is known; some apps show their window only then.
 */
export function installDeviceOrientation(
  host: DeviceOrientationHost,
  read: () => number = browserDeviceOrientation,
) {
  let requests = 0,
    posted: number = DeviceOrientation.Unknown;
  host.method(DEVICE, false, "beginGeneratingDeviceOrientationNotifications", () => {
    requests++;
  });
  host.method(DEVICE, false, "endGeneratingDeviceOrientationNotifications", () => {
    requests = Math.max(0, requests - 1);
    if (!requests) posted = DeviceOrientation.Unknown;
  });
  host.method(DEVICE, false, "isGeneratingDeviceOrientationNotifications", () =>
    Number(requests > 0),
  );
  host.method(DEVICE, false, "orientation", () => (requests ? read() : DeviceOrientation.Unknown));
  const post = async (): Promise<void> => {
    const device = await host.send(host.classPointer(DEVICE), "currentDevice");
    const center = await host.send(host.classPointer(CENTER), "defaultCenter");
    await host.send(center, "postNotificationName:object:", [host.string(CHANGED), device]);
  };
  return {
    pump(active = true): Promise<void> | undefined {
      if (!active || !requests) return undefined;
      const current = read();
      if (current === posted) return undefined;
      posted = current;
      return post();
    },
  };
}
