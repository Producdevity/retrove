import { expect, test } from "vite-plus/test";
import { BrowserSensors } from "./sensors";
import { MotionConvention } from "./source";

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
const G = 9.80665;

test("nothing is available until the browser delivers data", () => {
  const target = new EventTarget(),
    sensors = new BrowserSensors(target, MotionConvention.Standard, false);
  expect([
    sensors.accelerometerAvailable,
    sensors.gyroAvailable,
    sensors.deviceMotionAvailable,
  ]).toEqual([false, false, false]);
  target.dispatchEvent(
    new Reading("devicemotion", 5, {
      accelerationIncludingGravity: { x: null, y: null, z: null },
      rotationRate: null,
    }),
  );
  expect(sensors.accelerometerAvailable).toBe(false);
  expect(sensors.latest()).toBeUndefined();
});

test("device motion converts to g and radians with CoreMotion's signs", () => {
  const target = new EventTarget(),
    sensors = new BrowserSensors(target, MotionConvention.Standard, false);
  let events = 0;
  const stop = sensors.subscribe(() => events++);
  target.dispatchEvent(
    new Reading("devicemotion", 2500, {
      accelerationIncludingGravity: { x: 0, y: 0, z: G },
      acceleration: { x: G / 2, y: 0, z: 0 },
      rotationRate: { alpha: 180, beta: 90, gamma: 0 },
    }),
  );
  target.dispatchEvent(new Reading("deviceorientation", 2501, { alpha: 10, beta: 20, gamma: 30 }));
  stop();
  target.dispatchEvent(
    new Reading("devicemotion", 2600, { rotationRate: { alpha: 0, beta: 0, gamma: 0 } }),
  );
  expect(events).toBe(1);
  const snapshot = sensors.latest();
  expect(snapshot?.timestamp).toBeCloseTo(2.6);
  expect(snapshot?.total).toEqual({ x: -0, y: -0, z: -1 });
  expect(snapshot?.user?.x).toBeCloseTo(-0.5);
  expect(snapshot?.rotationRate).toEqual({ x: 0, y: 0, z: 0 });
  expect(snapshot?.orientation).toEqual({ alpha: 10, beta: 20, gamma: 30 });
  expect([
    sensors.accelerometerAvailable,
    sensors.gyroAvailable,
    sensors.deviceMotionAvailable,
    sensors.magnetometerAvailable,
  ]).toEqual([true, true, true, false]);
});

test("Apple's WebKit already reports CoreMotion's sign", () => {
  const target = new EventTarget(),
    sensors = new BrowserSensors(target, MotionConvention.Apple, false);
  target.dispatchEvent(
    new Reading("devicemotion", 1000, { accelerationIncludingGravity: { x: 0, y: 0, z: -G } }),
  );
  expect(sensors.latest()?.total?.z).toBeCloseTo(-1);
});

test("a browser that gates motion behind a prompt is presumed to have the hardware", () => {
  const sensors = new BrowserSensors(new EventTarget(), MotionConvention.Apple, true);
  expect([
    sensors.accelerometerAvailable,
    sensors.gyroAvailable,
    sensors.deviceMotionAvailable,
    sensors.magnetometerAvailable,
  ]).toEqual([true, true, true, false]);
  expect(sensors.latest()).toBeUndefined();
});
