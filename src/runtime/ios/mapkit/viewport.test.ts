import { expect, test } from "vite-plus/test";
import { mapPoint, WORLD } from "./projection";
import { Viewport } from "./viewport";

const rect = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });
const START = 100_000_000;

test("a rectangle is fitted whole into the view, inside its padding", () => {
  const plain = Viewport.fitting([320, 480], rect(START, START, 6400, 6400));
  expect(plain.scale).toBe(0.05);
  expect(plain.rect).toEqual(rect(START, START - 1600, 6400, 9600));
  const padded = Viewport.fitting([320, 480], rect(START, START, 1000, 1000), [0, 220, 0, 0]);
  expect(padded.scale).toBe(0.1);
  expect(padded.toView({ x: START, y: START })).toEqual([220, 190]);
  expect(padded.toView({ x: START + 1000, y: START + 1000 })).toEqual([320, 290]);
});

test("the view and the map convert into one another, also when turned", () => {
  const view = new Viewport(200, 100, { x: START, y: START }, 0.5, 90);
  // Facing east, what lies to the east is at the top.
  const [x, y] = view.toView({ x: START + 40, y: START });
  expect(x).toBeCloseTo(100);
  expect(y).toBeCloseTo(30);
  const back = view.toMap([x, y]);
  expect(back.x).toBeCloseTo(START + 40);
  expect(back.y).toBeCloseTo(START);
  expect(view.rect.width).toBeCloseTo(200);
  expect(view.rect.height).toBeCloseTo(400);
});

test("the map ends at the poles, repeats sideways and has limits to its scale", () => {
  const far = new Viewport(320, 480, { x: WORLD / 2, y: 0 }, 0);
  expect(far.scale).toBe(480 / WORLD);
  expect(far.center.y).toBe(WORLD / 2);
  expect(new Viewport(320, 480, far.center, 8).scale).toBe(1);
  const edge = new Viewport(320, 480, { x: WORLD - 10, y: START }, 1);
  expect(edge.toView({ x: 10, y: START })).toEqual([180, 240]);
  expect(edge.panned([-20, 0]).center).toEqual({ x: 10, y: START });
});

test("zooming and turning keep the point under the fingers in place", () => {
  const view = new Viewport(320, 480, { x: START, y: START }, 0.01),
    held = view.toMap([80, 100]);
  const next = view.transformed(2, 30, [80, 100]);
  expect(next.scale).toBe(0.02);
  expect(next.heading).toBe(30);
  const [x, y] = next.toView(held);
  expect(x).toBeCloseTo(80, 6);
  expect(y).toBeCloseTo(100, 6);
});

test("a motion takes the short way around the world and the compass", () => {
  const from = new Viewport(320, 480, { x: WORLD - 1000, y: START }, 0.25, 350),
    to = new Viewport(320, 480, { x: 1000, y: START }, 1, 10);
  const half = from.toward(to, 0.5);
  expect(half.center.x % WORLD).toBeCloseTo(0);
  expect(half.scale).toBeCloseTo(0.5);
  expect(half.heading).toBeCloseTo(0);
  expect(from.toward(to, 1)).toBe(to);
});

test("the height of the camera gives the scale back", () => {
  const center = { latitude: 52, longitude: 5 };
  const view = new Viewport(320, 480, mapPoint(center), 0.03);
  expect(view.scaleAt(view.altitude, center.latitude)).toBeCloseTo(0.03, 9);
});
