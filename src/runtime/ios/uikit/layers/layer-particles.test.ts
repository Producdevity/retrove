import { expect, test } from "vite-plus/test";
import type { RGBA } from "../../../graphics/core-graphics/colors/model";
import { IDENTITY3D } from "../../../graphics/core-graphics/transform3d";
import { instanceMatrices, instanceTint } from "../image/replica-paint";
import { layerExtras } from "../layer-extras";
import { CellStates } from "./emitter-cell";
import { emitterPainter } from "./emitter-layer";
import { simulate, type CellSpec, type EmitterSpec } from "./emitter-simulation";
import { CELL, CELLS, SPRITE, WHITE, canvas, fixture, layerState, painted } from "./layer-test-kit";
import { replicatorPainter } from "./replicator-layer";

test("a replicator layer reports its instances and repeats a drawing offset by the transform", () => {
  const { host } = fixture();
  const transform = [...IDENTITY3D];
  transform[12] = 10;
  const state = layerState([0, 0, 60, 20], { instanceCount: [4], instanceTransform: transform });
  const replication = replicatorPainter(host).replication?.(state);
  if (!replication) throw new Error("no replication");
  expect(replication.count).toBe(4);
  expect(replication.transform).toEqual([1, 0, 0, 1, 10, 0]);
  const [pixels, context] = canvas(60, 20);
  for (const matrix of instanceMatrices(replication)) {
    context.save();
    context.transform(...matrix);
    context.fillStyle = "rgba(255,0,0,1)";
    context.fillRect(0, 0, 5, 5);
    context.restore();
  }
  for (const x of [2, 12, 22, 32]) expect(pixels.pixel(x, 2)).toEqual([255, 0, 0, 255]);
  for (const x of [7, 17, 37, 52]) expect(pixels.pixel(x, 2)).toEqual([0, 0, 0, 0]);
});

test("replicas turn about the anchor and instance colors step per instance", () => {
  const replication = {
    count: 3,
    transform: [0, 1, -1, 0, 0, 0],
    anchor: [10, 10] as [number, number],
    color: WHITE,
    colorStep: [0, -0.5, 0, -0.25] as RGBA,
  };
  const [first, second] = instanceMatrices(replication);
  expect(first).toEqual([1, 0, 0, 1, 0, 0]);
  expect(second).toEqual([0, 1, -1, 0, 20, 0]);
  expect(instanceTint(replication, 0)).toBeUndefined();
  expect(instanceTint(replication, 1)).toEqual([1, 0.5, 1, 0.75]);
  expect(instanceTint(replication, 3)).toEqual([1, 0, 1, 0.25]);
});

const CELL_SPEC: CellSpec = {
  birthRate: 10,
  lifetime: 2,
  lifetimeRange: 0,
  velocity: 10,
  velocityRange: 0,
  emissionLongitude: 0,
  emissionRange: 0,
  xAcceleration: 0,
  yAcceleration: 0,
  scale: 1,
  scaleRange: 0,
  scaleSpeed: 0,
  spin: 0,
  spinRange: 0,
  color: WHITE,
  range: [0, 0, 0, 0],
  speed: [0, 0, 0, 0],
  contents: 0,
  contentsScale: 1,
};
const EMITTER: EmitterSpec = {
  birthRate: 1,
  lifetime: 1,
  velocity: 1,
  scale: 1,
  spin: 1,
  seed: 7,
  position: [100, 50],
  size: [0, 0],
  shape: "point",
  mode: "volume",
  cells: [CELL_SPEC],
};

test("emitter simulation is a pure function of the seed and elapsed time", () => {
  const spread: EmitterSpec = {
    ...EMITTER,
    cells: [{ ...CELL_SPEC, velocityRange: 5, emissionRange: 3, lifetimeRange: 0.5 }],
  };
  expect(simulate(spread, 1.3)).toEqual(simulate(spread, 1.3));
  expect(simulate({ ...spread, seed: 8 }, 1.3)).not.toEqual(simulate(spread, 1.3));
});

test("emitter particles are born at the birth rate, travel at their velocity and expire", () => {
  expect(simulate(EMITTER, -1)).toEqual([]);
  const [oldest] = simulate(EMITTER, 1);
  expect(simulate(EMITTER, 1)).toHaveLength(11);
  expect(oldest?.x).toBeCloseTo(110);
  expect(oldest?.y).toBeCloseTo(50);
  const steady = simulate(EMITTER, 100);
  expect(steady).toHaveLength(21);
  expect(Math.min(...steady.map((particle) => particle.born))).toBeCloseTo(98);
  expect(simulate({ ...EMITTER, cells: [{ ...CELL_SPEC, birthRate: 0 }] }, 1)).toEqual([]);
});

test("an emitter layer draws the cell picture at the particles' positions", async () => {
  const { host, arrays } = fixture();
  const cells = new CellStates();
  arrays.set(CELLS, [CELL]);
  const cell = layerExtras(cells.state(CELL));
  cell.numbers.set("birthRate", [4]);
  cell.numbers.set("lifetime", [10]);
  cell.numbers.set("scale", [3]);
  cell.graphics.set("contents", SPRITE);
  const state = layerState([0, 0, 40, 40], { emitterPosition: [20, 20], birthRate: [1] });
  layerExtras(state).objects.set("emitterCells", CELLS);
  const painter = emitterPainter(host, () => cells);
  expect(painter.animated).toBe(true);
  const [pixels, context] = canvas();
  await painter.draw(0, state, context);
  expect(painted(pixels)).toBeGreaterThan(0);
  expect(pixels.pixel(20, 20)).toEqual([255, 255, 255, 255]);
  expect(pixels.pixel(4, 4)).toEqual([0, 0, 0, 0]);
});
