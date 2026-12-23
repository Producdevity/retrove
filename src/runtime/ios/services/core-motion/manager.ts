import { doubleBits, doubleFromBits } from "../../abi/scalars";
import { ExceptionName, GuestRaise } from "../../foundation/exceptions";
import { Argument } from "../../objc/host";
import type { MotionSnapshot, SensorSource } from "../../uikit/motion/sensors";
import type { ServiceHost } from "../host";
import type { SampleHost } from "./samples";

export type ManagerHost = SampleHost &
  Pick<ServiceHost, "later" | "callBlock" | "copyBlock" | "releaseBlock" | "autorelease" | "error">;
type Kind = "accelerometer" | "gyro" | "magnetometer" | "motion";
export type Samples = Readonly<
  Partial<Record<Kind, (snapshot: MotionSnapshot) => number | undefined>>
>;

const CLASS = "CMMotionManager";
const DEFAULT_INTERVAL = 0.01;
/** CMAttitudeReferenceFrameXArbitraryZVertical, the only frame without a magnetometer. */
export const ARBITRARY_Z_VERTICAL = 1;
const Kinds: readonly {
  readonly kind: Kind;
  readonly title: string;
  readonly property: string;
  readonly getter: string;
}[] = [
  {
    kind: "accelerometer",
    title: "Accelerometer",
    property: "accelerometer",
    getter: "accelerometerData",
  },
  { kind: "gyro", title: "Gyro", property: "gyro", getter: "gyroData" },
  {
    kind: "magnetometer",
    title: "Magnetometer",
    property: "magnetometer",
    getter: "magnetometerData",
  },
  { kind: "motion", title: "DeviceMotion", property: "deviceMotion", getter: "deviceMotion" },
];

interface Stream {
  active: boolean;
  interval: number;
  /** A copy of the update handler block, or zero for polling. */
  handler: number;
  queued: boolean;
  last: number;
}
interface Manager {
  readonly streams: Record<Kind, Stream>;
  frame: number;
  showsMovementDisplay: boolean;
}

function freshManager(): Manager {
  const stream = (): Stream => ({
    active: false,
    interval: DEFAULT_INTERVAL,
    handler: 0,
    queued: false,
    last: -Infinity,
  });
  return {
    streams: { accelerometer: stream(), gyro: stream(), magnetometer: stream(), motion: stream() },
    frame: ARBITRARY_Z_VERTICAL,
    showsMovementDisplay: false,
  };
}

interface Controller {
  readonly state: (self: number) => Manager;
  readonly available: (kind: Kind) => boolean;
  readonly start: (self: number, kind: Kind, handler: number) => Promise<void>;
  readonly stop: (self: number, kind: Kind) => Promise<void>;
  readonly forget: (self: number) => void;
}

/** Runs the update streams: rate limiting, delivery on the run loop and the event subscription. */
function controller(host: ManagerHost, sensors: SensorSource, samples: Samples): Controller {
  const managers = new Map<number, Manager>();
  let unsubscribe: (() => void) | undefined;
  const state = (self: number): Manager => {
    let manager = managers.get(self);
    if (!manager) managers.set(self, (manager = freshManager()));
    return manager;
  };
  const available = (kind: Kind): boolean =>
    ({
      accelerometer: sensors.accelerometerAvailable,
      gyro: sensors.gyroAvailable,
      magnetometer: sensors.magnetometerAvailable,
      motion: sensors.deviceMotionAvailable,
    })[kind];

  function deliver(stream: Stream, kind: Kind): void {
    const handler = stream.handler,
      make = samples[kind],
      snapshot = sensors.latest();
    if (!stream.active || !handler || !make || !snapshot || stream.queued) return;
    if (snapshot.timestamp - stream.last < stream.interval) return;
    stream.queued = true;
    stream.last = snapshot.timestamp;
    host.later(async () => {
      stream.queued = false;
      const latest = sensors.latest(),
        sample = stream.active && stream.handler === handler && latest ? make(latest) : undefined;
      if (!sample) return;
      try {
        await host.callBlock(handler, [sample, 0]);
      } finally {
        await host.release(sample);
      }
    });
  }
  function refresh(): void {
    const needed = [...managers.values()].some((manager) =>
      Object.values(manager.streams).some((stream) => stream.active && stream.handler),
    );
    if (needed && !unsubscribe)
      unsubscribe = sensors.subscribe(() => {
        for (const manager of managers.values())
          for (const { kind } of Kinds) deliver(manager.streams[kind], kind);
      });
    else if (!needed) {
      unsubscribe?.();
      unsubscribe = undefined;
    }
  }
  async function stop(self: number, kind: Kind): Promise<void> {
    const stream = state(self).streams[kind],
      handler = stream.handler;
    stream.active = false;
    stream.handler = 0;
    if (handler) await host.releaseBlock(handler);
    refresh();
  }
  async function start(self: number, kind: Kind, handler: number): Promise<void> {
    const stream = state(self).streams[kind];
    if (!available(kind)) return;
    const copy = handler ? await host.copyBlock(handler) : 0;
    const old = stream.handler;
    stream.handler = copy;
    stream.last = -Infinity;
    stream.active = true;
    sensors.requestAccess();
    refresh();
    if (old) await host.releaseBlock(old);
  }
  return { state, available, start, stop, forget: (self) => void managers.delete(self) };
}

function useFrame(manager: Manager, frame: number): void {
  if (frame !== ARBITRARY_Z_VERTICAL)
    throw new GuestRaise(
      ExceptionName.InvalidArgument,
      "-[CMMotionManager startDeviceMotionUpdatesUsingReferenceFrame:]: the attitude reference frame is not available.",
    );
  manager.frame = frame;
}

/** CMMotionManager over the browser sensors; unavailable hardware never produces a sample. */
export function installManager(host: ManagerHost, sensors: SensorSource, samples: Samples): void {
  const { state, available, start, stop, forget } = controller(host, sensors, samples);
  host.hostClass(CLASS, "NSObject");
  host.method(CLASS, false, "init", (self) => self);
  host.method(CLASS, true, "availableAttitudeReferenceFrames", () =>
    sensors.deviceMotionAvailable ? ARBITRARY_Z_VERTICAL : 0,
  );
  for (const { kind, title, property, getter } of Kinds) {
    host.method(CLASS, false, `is${title}Available`, () => Number(available(kind)));
    host.method(CLASS, false, `is${title}Active`, (self) =>
      Number(state(self).streams[kind].active),
    );
    host.method(CLASS, false, `${property}UpdateInterval`, (self) =>
      doubleBits(state(self).streams[kind].interval),
    );
    host.method(CLASS, false, `set${title}UpdateInterval:`, (self, args) => {
      const value = doubleFromBits(args(Argument.First), args(Argument.Second));
      state(self).streams[kind].interval = Number.isNaN(value) ? DEFAULT_INTERVAL : value;
    });
    host.method(CLASS, false, `start${title}Updates`, (self) => start(self, kind, 0));
    host.method(CLASS, false, `start${title}UpdatesToQueue:withHandler:`, (self, args) =>
      start(self, kind, args(Argument.Second)),
    );
    host.method(CLASS, false, `stop${title}Updates`, (self) => stop(self, kind));
    host.method(CLASS, false, getter, (self) => {
      const snapshot = sensors.latest(),
        sample =
          state(self).streams[kind].active && snapshot ? samples[kind]?.(snapshot) : undefined;
      return sample ? host.autorelease(sample) : 0;
    });
  }
  host.method(CLASS, false, "startDeviceMotionUpdatesUsingReferenceFrame:", (self, args) => {
    useFrame(state(self), args(Argument.First));
    return start(self, "motion", 0);
  });
  host.method(
    CLASS,
    false,
    "startDeviceMotionUpdatesUsingReferenceFrame:toQueue:withHandler:",
    (self, args) => {
      useFrame(state(self), args(Argument.First));
      return start(self, "motion", args(Argument.Third));
    },
  );
  host.method(CLASS, false, "attitudeReferenceFrame", (self) => state(self).frame);
  host.method(CLASS, false, "showsDeviceMovementDisplay", (self) =>
    Number(state(self).showsMovementDisplay),
  );
  host.method(CLASS, false, "setShowsDeviceMovementDisplay:", (self, args) => {
    state(self).showsMovementDisplay = Boolean(args(Argument.First));
  });
  host.method(CLASS, false, "dealloc", async (self) => {
    for (const { kind } of Kinds) await stop(self, kind);
    forget(self);
    host.destroy(self);
  });
}
