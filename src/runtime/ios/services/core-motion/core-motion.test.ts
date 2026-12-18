import { expect, test } from "vite-plus/test";
import { doubleFromBits, doubleWords } from "../../abi/scalars";
import { GuestRaise } from "../../foundation/exceptions";
import type { HostMethod, StructureMethod } from "../../objc/host";
import { BrowserSensors } from "../../uikit/motion/sensors";
import { MotionConvention } from "../../uikit/motion/source";
import { installMotionManager } from ".";

const G = 9.80665;
const CALIBRATED_FIELD_BYTES = 28;
const ERROR = 0x7000;
const NOT_AVAILABLE = 104;

class Reading extends Event {
  constructor(
    type: string,
    private readonly millis: number,
    fields: Record<string, unknown>,
  ) {
    super(type);
    Object.assign(this, fields);
  }
  override get timeStamp(): number {
    return this.millis;
  }
}

function setup(presumed = false) {
  const target = new EventTarget(),
    sensors = new BrowserSensors(target, MotionConvention.Standard, presumed);
  const methods = new Map<string, HostMethod>(),
    structures = new Map<string, StructureMethod>(),
    memory = new Map<number, number>(),
    classes = new Map<string, number>(),
    owners = new Map<number, string>(),
    tasks: (() => Promise<void>)[] = [],
    called: { block: number; args: number[] }[] = [],
    released: number[] = [],
    autoreleased: number[] = [];
  let next = 0x1000;
  const key = (className: string, classMethod: boolean, selector: string) =>
    `${classMethod ? "+" : "-"}[${className} ${selector}]`;
  installMotionManager(
    {
      hostClass: (name) => {
        const pointer = classes.get(name) ?? classes.size + 1;
        classes.set(name, pointer);
        return pointer;
      },
      method: (className, classMethod, selector, implementation) =>
        methods.set(key(className, classMethod, selector), implementation),
      structure: (className, classMethod, selector, implementation) =>
        structures.set(key(className, classMethod, selector), implementation),
      write: (address, value) => memory.set(address, value),
      alloc: (classPointer) => {
        const pointer = (next += 0x100);
        owners.set(pointer, [...classes].find(([, id]) => id === classPointer)?.[0] ?? "");
        return pointer;
      },
      destroy: () => undefined,
      release: async (pointer) => void released.push(pointer),
      autorelease: (pointer) => (autoreleased.push(pointer), pointer),
      later: (task) => void tasks.push(task),
      callBlock: async (block, args) => void called.push({ block, args }),
      copyBlock: async (block) => block + 1,
      releaseBlock: async () => undefined,
      error: (code) => ERROR + code,
    },
    sensors,
  );
  const manager = 0x500;
  const send = (selector: string, ...args: number[]) =>
    methods.get(key("CMMotionManager", false, selector))?.(manager, (index) => args[index] ?? 0);
  const ask = (className: string, selector: string, self: number, ...args: number[]) =>
    methods.get(key(className, false, selector))?.(self, (index) => args[index] ?? 0);
  const read = (className: string, selector: string, self: number, count: number) => {
    memory.clear();
    void structures.get(key(className, false, selector))?.(self, () => 0, 0x9000);
    return Array.from({ length: count }, (_, i) =>
      doubleFromBits(memory.get(0x9000 + i * 8) ?? 0, memory.get(0x9000 + i * 8 + 4) ?? 0),
    );
  };
  const double = (value: unknown) =>
    typeof value === "bigint"
      ? doubleFromBits(Number(value & 0xffffffffn), Number(value >> 32n))
      : NaN;
  const fire = (type: string, millis: number, fields: Record<string, unknown>) =>
    target.dispatchEvent(new Reading(type, millis, fields));
  const flush = async () => {
    while (tasks.length) await tasks.shift()?.();
  };
  return {
    send,
    ask,
    read,
    double,
    fire,
    flush,
    called,
    released,
    autoreleased,
    owners,
    methods,
    memory,
    manager,
  };
}

const flat = {
  accelerationIncludingGravity: { x: 0, y: 0, z: G },
  rotationRate: { alpha: 0, beta: 0, gamma: 0 },
  acceleration: { x: 0, y: 0, z: 0 },
};

test("without sensors nothing is available, active or delivered", async () => {
  const x = setup();
  for (const name of [
    "isAccelerometerAvailable",
    "isGyroAvailable",
    "isMagnetometerAvailable",
    "isDeviceMotionAvailable",
  ])
    expect(await x.send(name), name).toBe(0);
  await x.send("startAccelerometerUpdates");
  await x.send("startDeviceMotionUpdatesToQueue:withHandler:", 1, 0x7000);
  expect(await x.send("isAccelerometerActive")).toBe(0);
  expect(await x.send("isDeviceMotionActive")).toBe(0);
  expect(await x.send("accelerometerData")).toBe(0);
  expect(await x.send("deviceMotion")).toBe(0);
  expect(x.methods.get("+[CMMotionManager availableAttitudeReferenceFrames]")?.(0, () => 0)).toBe(
    0,
  );
});

test("polled accelerometer data reports the newest sample while updates run", async () => {
  const x = setup();
  x.fire("devicemotion", 4000, flat);
  expect(await x.send("isAccelerometerAvailable")).toBe(1);
  expect(await x.send("isMagnetometerAvailable")).toBe(0);
  expect(await x.send("accelerometerData")).toBe(0);
  await x.send("startAccelerometerUpdates");
  expect(await x.send("isAccelerometerActive")).toBe(1);
  const sample = Number(await x.send("accelerometerData"));
  expect(x.owners.get(sample)).toBe("CMAccelerometerData");
  expect(x.autoreleased).toEqual([sample]);
  expect(x.read("CMAccelerometerData", "acceleration", sample, 3)).toEqual([-0, -0, -1]);
  expect(x.double(await x.ask("CMLogItem", "timestamp", sample))).toBe(4);
  await x.send("stopAccelerometerUpdates");
  expect(await x.send("accelerometerData")).toBe(0);
});

test("push handlers receive samples no faster than the update interval and stop on request", async () => {
  const x = setup();
  x.fire("devicemotion", 1000, flat);
  const [low, high] = doubleWords(0.1);
  await x.send("setGyroUpdateInterval:", low, high);
  expect(x.double(await x.send("gyroUpdateInterval"))).toBe(0.1);
  await x.send("startGyroUpdatesToQueue:withHandler:", 1, 0x7000);
  for (const millis of [1000, 1050, 1110, 1150, 1230]) {
    x.fire("devicemotion", millis, { rotationRate: { alpha: 0, beta: 180, gamma: 0 } });
    await x.flush();
  }
  expect(x.called.map((call) => call.block)).toEqual([0x7001, 0x7001, 0x7001]);
  expect(x.called.every((call) => call.args[1] === 0)).toBe(true);
  expect(x.released).toEqual(x.called.map((call) => call.args[0]));
  const sample = x.called[0]?.args[0] ?? 0;
  expect(x.owners.get(sample)).toBe("CMGyroData");
  expect(x.read("CMGyroData", "rotationRate", sample, 3)).toEqual([Math.PI, 0, 0]);
  await x.send("stopGyroUpdates");
  x.fire("devicemotion", 5000, flat);
  await x.flush();
  expect(x.called).toHaveLength(3);
});

test("device motion combines attitude, gravity and user acceleration", async () => {
  const x = setup();
  x.fire("deviceorientation", 1000, { alpha: 0, beta: 90, gamma: 0 });
  x.fire("devicemotion", 1001, {
    accelerationIncludingGravity: { x: 0, y: G, z: 0 },
    acceleration: { x: 0, y: 0, z: 0 },
    rotationRate: { alpha: 0, beta: 0, gamma: 90 },
  });
  expect(await x.send("isDeviceMotionAvailable")).toBe(1);
  expect(await x.send("deviceMotion")).toBe(0);
  await x.send("startDeviceMotionUpdates");
  const motion = Number(await x.send("deviceMotion"));
  const [gx, gy, gz] = x.read("CMDeviceMotion", "gravity", motion, 3);
  expect([gx, gy, gz].map((v) => Math.round((v ?? 0) * 1e9) / 1e9 + 0)).toEqual([0, -1, 0]);
  expect(x.read("CMDeviceMotion", "userAcceleration", motion, 3).map((v) => v + 0)).toEqual([
    0, 0, 0,
  ]);
  expect(x.read("CMDeviceMotion", "rotationRate", motion, 3)[1]).toBeCloseTo(Math.PI / 2);
  const field = x.read("CMDeviceMotion", "magneticField", motion, 3);
  expect(field.map((v) => v + 0)).toEqual([0, 0, 0]);
  expect(x.memory.get(0x9000 + 24)).toBe(-1);
  expect(x.memory.has(0x9000 + CALIBRATED_FIELD_BYTES)).toBe(false);
  const attitude = Number(await x.ask("CMDeviceMotion", "attitude", motion));
  expect(x.owners.get(attitude)).toBe("CMAttitude");
  expect(x.double(await x.ask("CMAttitude", "pitch", attitude))).toBeCloseTo(Math.PI / 2);
  expect(x.double(await x.ask("CMAttitude", "roll", attitude))).toBeCloseTo(0);
  const [qx, , , qw] = x.read("CMAttitude", "quaternion", attitude, 4);
  expect(Math.hypot(qx ?? 0, qw ?? 0)).toBeCloseTo(1);
  expect(x.read("CMAttitude", "rotationMatrix", attitude, 9)[5]).toBeCloseTo(1);
  await x.ask("CMAttitude", "multiplyByInverseOfAttitude:", attitude, attitude);
  expect(x.double(await x.ask("CMAttitude", "pitch", attitude))).toBeCloseTo(0);
  expect(() => x.ask("CMAttitude", "multiplyByInverseOfAttitude:", attitude, 0x1)).toThrow(
    GuestRaise,
  );
});

test("only the arbitrary reference frame is available", async () => {
  const x = setup(true);
  expect(x.methods.get("+[CMMotionManager availableAttitudeReferenceFrames]")?.(0, () => 0)).toBe(
    1,
  );
  expect(await x.send("attitudeReferenceFrame")).toBe(1);
  expect(() => x.send("startDeviceMotionUpdatesUsingReferenceFrame:", 4)).toThrow(GuestRaise);
  await x.send("startDeviceMotionUpdatesUsingReferenceFrame:", 1);
  expect(await x.send("isDeviceMotionActive")).toBe(1);
  expect(await x.send("deviceMotion")).toBe(0);
  await x.send("setShowsDeviceMovementDisplay:", 1);
  expect(await x.send("showsDeviceMovementDisplay")).toBe(1);
});

test("activity and step counting report the missing coprocessor through their handlers", async () => {
  const { methods, ask, flush, called } = setup();
  const available = (className: string, selector: string) =>
    methods.get(`+[${className} ${selector}]`)?.(0, () => 0);
  expect(available("CMMotionActivityManager", "isActivityAvailable")).toBe(0);
  expect(available("CMStepCounter", "isStepCountingAvailable")).toBe(0);
  await ask(
    "CMMotionActivityManager",
    "queryActivityStartingFromDate:toDate:toQueue:withHandler:",
    1,
    2,
    3,
    4,
    0x40,
  );
  await ask("CMMotionActivityManager", "startActivityUpdatesToQueue:withHandler:", 1, 4, 0x50);
  await ask(
    "CMStepCounter",
    "queryStepCountStartingFrom:to:toQueue:withHandler:",
    1,
    2,
    3,
    4,
    0x60,
  );
  await ask(
    "CMStepCounter",
    "startStepCountingUpdatesToQueue:updateOn:withHandler:",
    1,
    4,
    10,
    0x70,
  );
  await flush();
  expect(called).toEqual([
    { block: 0x41, args: [0, ERROR + NOT_AVAILABLE] },
    { block: 0x61, args: [0, ERROR + NOT_AVAILABLE] },
    { block: 0x71, args: [0, 0, ERROR + NOT_AVAILABLE] },
  ]);
});
