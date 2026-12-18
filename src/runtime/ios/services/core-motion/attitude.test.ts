import { expect, test } from "vite-plus/test";
import { attitudeMatrix, euler, gravity, quaternion, relativeTo } from "./attitude";

const close = (actual: number, expected: number) => expect(actual).toBeCloseTo(expected, 9);

test("a flat device has the identity attitude and gravity pulling along -z", () => {
  const flat = attitudeMatrix({ alpha: 0, beta: 0, gamma: 0 });
  expect(euler(flat)).toEqual({ pitch: 0, roll: 0, yaw: 0 });
  const down = gravity(flat);
  expect([down.x + 0, down.y + 0, down.z]).toEqual([0, 0, -1]);
  expect(quaternion(flat)).toEqual({ x: 0, y: 0, z: 0, w: 1 });
});

test("a device held upright pitches by a quarter turn with gravity along -y", () => {
  const upright = attitudeMatrix({ alpha: 0, beta: 90, gamma: 0 });
  close(euler(upright).pitch, Math.PI / 2);
  const down = gravity(upright);
  close(down.x, 0);
  close(down.y, -1);
  close(down.z, 0);
});

test("tilting the right edge down rolls positively and turns counter-clockwise yaws positively", () => {
  const tilted = attitudeMatrix({ alpha: 0, beta: 0, gamma: 30 });
  close(euler(tilted).roll, Math.PI / 6);
  close(gravity(tilted).x, 0.5);
  const turned = attitudeMatrix({ alpha: 90, beta: 0, gamma: 0 });
  close(euler(turned).yaw, Math.PI / 2);
  const turn = quaternion(turned);
  close(turn.z, Math.SQRT1_2);
  close(turn.w, Math.SQRT1_2);
});

test("every quaternion has unit length", () => {
  for (const [alpha, beta, gamma] of [
    [10, 20, 30],
    [200, -80, 45],
    [350, 170, -60],
    [90, 90, 0],
    [0, 0, 80],
  ] as const) {
    const q = quaternion(attitudeMatrix({ alpha, beta, gamma }));
    close(Math.hypot(q.x, q.y, q.z, q.w), 1);
  }
});

test("multiplying by the inverse of an attitude measures the change from it", () => {
  const start = attitudeMatrix({ alpha: 40, beta: 20, gamma: -10 });
  const same = relativeTo(start, start);
  const cells = [
    same.m11,
    same.m12,
    same.m13,
    same.m21,
    same.m22,
    same.m23,
    same.m31,
    same.m32,
    same.m33,
  ];
  cells.forEach((value, index) => close(value, index % 4 === 0 ? 1 : 0));
  const turned = relativeTo(
    attitudeMatrix({ alpha: 130, beta: 0, gamma: 0 }),
    attitudeMatrix({ alpha: 40, beta: 0, gamma: 0 }),
  );
  close(euler(turned).yaw, Math.PI / 2);
});
