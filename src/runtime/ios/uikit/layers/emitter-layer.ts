import type { RGBA } from "../../../graphics/core-graphics/colors/model";
import { CoreAnimationSymbols } from "../animation/core-animation-symbols";
import { layerExtras, type StoredProperties } from "../layer-extras";
import type { CellStates } from "./emitter-cell";
import { simulate, type CellSpec, type EmitterSpec } from "./emitter-simulation";
import { installDrawingLayer, type DrawingLayerHost } from "./drawing-layer";
import type { LayerPainter, PaintHost } from "./layer-painters";
import { drawParticles, type ParticleOrder } from "./particle-paint";
import { storedNumber, storedObject, storedText, storedVector } from "./layer-values";

export const EMITTER_CLASS = "CAEmitterLayer";
const SEED = "seed";
const START = "emitterStart";
const MILLISECONDS = 1000;
const WHITE: RGBA = [1, 1, 1, 1];
const ORDERS: Readonly<Record<string, ParticleOrder>> = {
  [CoreAnimationSymbols._kCAEmitterLayerOldestFirst]: "oldestFirst",
  [CoreAnimationSymbols._kCAEmitterLayerOldestLast]: "oldestLast",
};

const PROPERTIES: StoredProperties = {
  numbers: [
    ["birthRate", "setBirthRate:", [1]],
    ["lifetime", "setLifetime:", [1]],
    ["velocity", "setVelocity:", [1]],
    ["scale", "setScale:", [1]],
    ["spin", "setSpin:", [1]],
    ["emitterZPosition", "setEmitterZPosition:", [0]],
    ["emitterDepth", "setEmitterDepth:", [0]],
    ["emitterPosition", "setEmitterPosition:", [0, 0]],
    ["emitterSize", "setEmitterSize:", [0, 0]],
  ],
  flags: [["preservesDepth", "setPreservesDepth:", "preservesDepth", false]],
  texts: [
    ["emitterShape", "setEmitterShape:", CoreAnimationSymbols._kCAEmitterLayerPoint],
    ["emitterMode", "setEmitterMode:", CoreAnimationSymbols._kCAEmitterLayerVolume],
    ["renderMode", "setRenderMode:", CoreAnimationSymbols._kCAEmitterLayerUnordered],
  ],
  objects: [["emitterCells", "setEmitterCells:"]],
};

/** CAEmitterLayer: stores its values; the painter simulates and draws the particles. */
export function installEmitterLayer(host: DrawingLayerHost): void {
  installDrawingLayer(host, { className: EMITTER_CLASS, properties: PROPERTIES });
  const extras = (self: number) => layerExtras(host.view(self));
  host.method(EMITTER_CLASS, false, SEED, (self) => extras(self).numbers.get(SEED)?.[0] ?? 0);
  host.method(EMITTER_CLASS, false, "setSeed:", (self, args) => {
    extras(self).numbers.set(SEED, [args(0) >>> 0]);
  });
}

function cellSpec(host: PaintHost, cells: CellStates, pointer: number): CellSpec | undefined {
  const state = cells.state(pointer);
  const { numbers, graphics } = layerExtras(state);
  const number = (key: string, fallback: number) => numbers.get(key)?.[0] ?? fallback;
  if ((numbers.get("enabled")?.[0] ?? 1) !== 1) return undefined;
  const base = host.graphics()?.colors.rgba(graphics.get("color") ?? 0) ?? WHITE;
  const channels = ["red", "green", "blue", "alpha"] as const;
  const [red, green, blue, alpha] = channels.map((channel) => [
    number(`${channel}Range`, 0),
    number(`${channel}Speed`, 0),
  ]);
  const pair = (index: 0 | 1): RGBA => [
    red?.[index] ?? 0,
    green?.[index] ?? 0,
    blue?.[index] ?? 0,
    alpha?.[index] ?? 0,
  ];
  return {
    birthRate: number("birthRate", 0),
    lifetime: number("lifetime", 0),
    lifetimeRange: number("lifetimeRange", 0),
    velocity: number("velocity", 0),
    velocityRange: number("velocityRange", 0),
    emissionLongitude: number("emissionLongitude", 0),
    emissionRange: number("emissionRange", 0),
    xAcceleration: number("xAcceleration", 0),
    yAcceleration: number("yAcceleration", 0),
    scale: number("scale", 1),
    scaleRange: number("scaleRange", 0),
    scaleSpeed: number("scaleSpeed", 0),
    spin: number("spin", 0),
    spinRange: number("spinRange", 0),
    color: base,
    range: pair(0),
    speed: pair(1),
    contents: graphics.get("contents") ?? 0,
    contentsScale: number("contentsScale", 1),
  };
}

export function emitterPainter(host: PaintHost, cells: () => CellStates): LayerPainter {
  return {
    probe: "setEmitterShape:",
    animated: true,
    draw(_layer, state, context) {
      const { numbers } = layerExtras(state);
      const start = numbers.get(START)?.[0] ?? host.now();
      numbers.set(START, [start]);
      const array = storedObject(state, "emitterCells");
      const specs = (array ? host.elements(array) : []).map((cell) =>
        cellSpec(host, cells(), cell),
      );
      const [x = 0, y = 0] = storedVector(state, "emitterPosition", [0, 0]);
      const [width = 0, height = 0] = storedVector(state, "emitterSize", [0, 0]);
      const spec: EmitterSpec = {
        birthRate: storedNumber(state, "birthRate", 1),
        lifetime: storedNumber(state, "lifetime", 1),
        velocity: storedNumber(state, "velocity", 1),
        scale: storedNumber(state, "scale", 1),
        spin: storedNumber(state, "spin", 1),
        seed: storedNumber(state, SEED, 0),
        position: [x, y],
        size: [width, height],
        shape: storedText(state, "emitterShape", ""),
        mode: storedText(state, "emitterMode", ""),
        cells: specs.filter((cell) => cell !== undefined),
      };
      const particles = simulate(spec, (host.now() - start) / MILLISECONDS);
      const mode = storedText(state, "renderMode", "");
      drawParticles(host.graphics(), context, spec, particles, {
        additive: mode === CoreAnimationSymbols._kCAEmitterLayerAdditive,
        order: ORDERS[mode] ?? "unordered",
      });
    },
  };
}
