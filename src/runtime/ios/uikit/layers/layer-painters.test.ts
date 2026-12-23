import { expect, test } from "vite-plus/test";
import { defaultFont } from "../fonts";
import { layerExtras } from "../layer-extras";
import {
  FILL,
  FOREGROUND,
  PATH,
  STRING,
  STROKE,
  canvas,
  fixture,
  layerState,
  line,
  painted,
  rectangle,
} from "./layer-test-kit";
import { shapePainter } from "./shape-layer";
import { textPainter } from "./text-layer";

test("a shape layer fills its path with the fill color and leaves the rest clear", async () => {
  const { host, paths } = fixture();
  paths.set(PATH, rectangle(10, 10, 20, 20));
  const [pixels, context] = canvas();
  const state = layerState([0, 0, 40, 40], {}, { path: PATH, fillColor: FILL });
  await shapePainter(host).draw(0, state, context);
  expect(pixels.pixel(20, 20)).toEqual([255, 0, 0, 255]);
  expect(pixels.pixel(5, 5)).toEqual([0, 0, 0, 0]);
  expect(pixels.pixel(35, 35)).toEqual([0, 0, 0, 0]);
});

test("a shape layer strokes a line with the line width and stroke color", async () => {
  const { host, paths } = fixture();
  paths.set(PATH, line([5, 20], [35, 20]));
  const [pixels, context] = canvas();
  const state = layerState([0, 0, 40, 40], { lineWidth: [4] }, { path: PATH, strokeColor: STROKE });
  await shapePainter(host).draw(0, state, context);
  expect(pixels.pixel(20, 20)).toEqual([0, 0, 255, 255]);
  expect(pixels.pixel(20, 18)).toEqual([0, 0, 255, 255]);
  expect(pixels.pixel(20, 14)).toEqual([0, 0, 0, 0]);
  expect(pixels.pixel(2, 20)).toEqual([0, 0, 0, 0]);
});

test("strokeStart and strokeEnd trim the stroke by length", async () => {
  const { host, paths } = fixture();
  paths.set(PATH, line([0, 20], [40, 20]));
  const draw = async (numbers: Record<string, number[]>) => {
    const [pixels, context] = canvas();
    const state = layerState(
      [0, 0, 40, 40],
      { lineWidth: [2], ...numbers },
      { path: PATH, strokeColor: STROKE },
    );
    await shapePainter(host).draw(0, state, context);
    return pixels;
  };
  const half = await draw({ strokeEnd: [0.5] });
  expect(half.pixel(10, 20)[3]).toBe(255);
  expect(half.pixel(30, 20)).toEqual([0, 0, 0, 0]);
  const tail = await draw({ strokeStart: [0.5] });
  expect(tail.pixel(10, 20)).toEqual([0, 0, 0, 0]);
  expect(tail.pixel(30, 20)[3]).toBe(255);
  const none = await draw({ strokeStart: [0.5], strokeEnd: [0.5] });
  expect(painted(none)).toBe(0);
  const whole = await draw({});
  expect(whole.pixel(1, 20)[3]).toBe(255);
  expect(whole.pixel(38, 20)[3]).toBe(255);
});

test("the fill rule decides whether nested contours leave a hole", async () => {
  const { host, paths } = fixture();
  paths.set(PATH, [...rectangle(2, 2, 36, 36), ...rectangle(12, 12, 16, 16)]);
  const draw = async (fillRule: string) => {
    const [pixels, context] = canvas();
    const state = layerState([0, 0, 40, 40], {}, { path: PATH, fillColor: FILL }, { fillRule });
    await shapePainter(host).draw(0, state, context);
    return pixels;
  };
  const evenOdd = await draw("even-odd");
  expect(evenOdd.pixel(20, 20)).toEqual([0, 0, 0, 0]);
  expect(evenOdd.pixel(5, 5)[3]).toBe(255);
  const nonZero = await draw("non-zero");
  expect(nonZero.pixel(20, 20)[3]).toBe(255);
});

test("a shape layer without a path or colors draws nothing", async () => {
  const { host } = fixture();
  const [pixels, context] = canvas();
  await shapePainter(host).draw(0, layerState([0, 0, 40, 40]), context);
  expect(painted(pixels)).toBe(0);
});

test("a text layer paints its string in the foreground color inside its bounds", async () => {
  const { host, strings } = fixture();
  strings.set(STRING, "Hi");
  const painter = textPainter(host, () => ({
    fonts: { has: () => false, get: () => defaultFont, resolve: () => Promise.resolve(undefined) },
    model: () => Promise.resolve(undefined),
    runs: () => Promise.resolve([]),
  }));
  const [pixels, context] = canvas(100, 40);
  const state = layerState(
    [0, 0, 100, 40],
    { fontSize: [20] },
    { foregroundColor: FOREGROUND },
    { alignmentMode: "left" },
  );
  layerExtras(state).objects.set("string", STRING);
  await painter.draw(0, state, context);
  expect(painted(pixels)).toBeGreaterThan(0);
  expect(pixels.pixel(5, 10)).toEqual([0, 255, 0, 255]);
  expect(pixels.pixel(90, 30)).toEqual([0, 0, 0, 0]);
});

test("text with no string draws nothing", async () => {
  const { host } = fixture();
  const painter = textPainter(host, () => undefined);
  const [pixels, context] = canvas();
  await painter.draw(0, layerState([0, 0, 40, 40]), context);
  expect(painted(pixels)).toBe(0);
});
