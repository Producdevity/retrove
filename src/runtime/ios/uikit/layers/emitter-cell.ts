import {
  doubleBits,
  doubleFromBigInt,
  doubleFromBits,
  doubleWords,
  floatBits,
} from "../../abi/scalars";
import { setterName } from "../../objc/instance-values";
import {
  installStoredProperties,
  layerExtras,
  releaseLayerExtras,
  type ExtrasState,
  type StoredProperties,
} from "../layer-extras";
import type { DrawingLayerHost } from "./drawing-layer";

export const CELL_CLASS = "CAEmitterCell";
const FILTER = "linear";
const UNIT_RECT = [0, 0, 1, 1] as const;
const REMOVED = "removed";

const CHANNELS = ["red", "green", "blue", "alpha"] as const;
/** Float properties of a cell and their initial values. */
const FLOATS: readonly (readonly [name: string, initial: readonly number[]])[] = [
  ["birthRate", [0]],
  ["lifetime", [0]],
  ["lifetimeRange", [0]],
  ["velocity", [0]],
  ["velocityRange", [0]],
  ["emissionLatitude", [0]],
  ["emissionLongitude", [0]],
  ["emissionRange", [0]],
  ["xAcceleration", [0]],
  ["yAcceleration", [0]],
  ["zAcceleration", [0]],
  ["scale", [1]],
  ["scaleRange", [0]],
  ["scaleSpeed", [0]],
  ["spin", [0]],
  ["spinRange", [0]],
  ["contentsScale", [1]],
  ["minificationFilterBias", [0]],
  ["contentsRect", UNIT_RECT],
  ["speed", [1]],
  ["repeatCount", [0]],
  ...CHANNELS.flatMap((channel) => [
    [`${channel}Range`, [0]] as const,
    [`${channel}Speed`, [0]] as const,
  ]),
];
const DOUBLES: readonly (readonly [name: string, initial: number])[] = [
  ["beginTime", 0],
  ["duration", 1],
  ["repeatDuration", 0],
  ["timeOffset", 0],
];
const TEXTS: readonly (readonly [name: string, initial: string])[] = [
  ["name", ""],
  ["minificationFilter", FILTER],
  ["magnificationFilter", FILTER],
  ["fillMode", REMOVED],
];
const OBJECTS = ["style", "emitterCells"] as const;
/** Quartz objects: the cell's picture and tint. */
const GRAPHICS = ["contents", "color"] as const;
const FLAGS: readonly (readonly [getter: string, key: string, initial: boolean])[] = [
  ["isEnabled", "enabled", true],
  ["autoreverses", "autoreverses", false],
];

const PROPERTIES: StoredProperties = {
  numbers: FLOATS.map(([name, initial]) => [name, setterName(name), initial] as const),
  texts: TEXTS.map(([name, initial]) => [name, setterName(name), initial] as const),
  objects: OBJECTS.map((name) => [name, setterName(name)] as const),
  flags: FLAGS.map(([getter, key, initial]) => [getter, setterName(key), key, initial] as const),
};

/** The state of every cell, by cell pointer. */
export class CellStates {
  readonly #states = new Map<number, ExtrasState>();
  state(pointer: number): ExtrasState {
    let state = this.#states.get(pointer);
    if (!state) this.#states.set(pointer, (state = {}));
    return state;
  }
  forget(pointer: number): ExtrasState | undefined {
    const state = this.#states.get(pointer);
    this.#states.delete(pointer);
    return state;
  }
}

type KeyKind = "float" | "double" | "bool" | "text" | "object" | "graphic";
const KINDS = new Map<string, KeyKind>([
  ...FLOATS.map(([name]) => [name, "float"] as const),
  ...DOUBLES.map(([name]) => [name, "double"] as const),
  ...FLAGS.map(([, key]) => [key, "bool"] as const),
  ...TEXTS.map(([name]) => [name, "text"] as const),
  ...OBJECTS.map((name) => [name, "object"] as const),
  ...GRAPHICS.map((name) => [name, "graphic"] as const),
]);
const NUMBER_CLASS = "NSNumber";

/** CAEmitterCell: a model object of stored values that also answers key-value coding. */
export function installEmitterCell(host: DrawingLayerHost, cells: CellStates): void {
  host.hostClass(CELL_CLASS, "NSObject");
  const view = (self: number) => cells.state(self);
  installStoredProperties({ ...host, view }, CELL_CLASS, PROPERTIES);
  installCellExtras(host, cells);
  installCellKeyValues(host);
}

function installCellExtras(host: DrawingLayerHost, cells: CellStates): void {
  const extras = (self: number) => layerExtras(cells.state(self));
  for (const [name] of DOUBLES) {
    host.method(CELL_CLASS, false, name, (self) =>
      doubleBits(extras(self).numbers.get(name)?.[0] ?? DEFAULT_DOUBLES.get(name) ?? 0),
    );
    host.method(CELL_CLASS, false, setterName(name), (self, args) => {
      extras(self).numbers.set(name, [doubleFromBits(args(0), args(1))]);
    });
  }
  for (const name of GRAPHICS) {
    host.method(CELL_CLASS, false, name, (self) => extras(self).graphics.get(name) ?? 0);
    host.method(CELL_CLASS, false, setterName(name), async (self, args) => {
      const { graphics } = extras(self),
        previous = graphics.get(name) ?? 0;
      if (args(0)) host.retainGraphics(args(0));
      graphics.set(name, args(0));
      if (previous) await host.releaseGraphics(previous);
    });
  }
  host.method(CELL_CLASS, true, "emitterCell", async (klass) => {
    const value = await host.send(host.alloc(klass), "init");
    if (typeof value !== "number") throw new Error("CAEmitterCell initializer failed.");
    return host.autorelease(value);
  });
  host.method(CELL_CLASS, false, "dealloc", async (self) => {
    const state = cells.forget(self);
    await releaseLayerExtras(
      state?.extras,
      (pointer) => host.release(pointer),
      (pointer) => host.releaseGraphics(pointer),
    );
    host.destroy(self);
  });
}

const FLAG_GETTERS = new Map(FLAGS.map(([getter, key, initial]) => [key, { getter, initial }]));
const DEFAULT_FLOATS = new Map(FLOATS);
const DEFAULT_DOUBLES = new Map(DOUBLES);

/** The value of a key as an NSNumber, or as the object itself for object-valued keys. */
async function boxed(
  host: DrawingLayerHost,
  self: number,
  kind: KeyKind,
  key: string,
): Promise<number> {
  const number = host.classNamed(NUMBER_CLASS);
  const make = async (selector: string, args: number[]) =>
    Number(await host.send(number, selector, args));
  const current = await host.send(self, FLAG_GETTERS.get(key)?.getter ?? key);
  if (kind === "float") return make("numberWithFloat:", [Number(current)]);
  if (kind === "double")
    return make(
      "numberWithDouble:",
      doubleWords(typeof current === "bigint" ? doubleFromBigInt(current) : 0),
    );
  if (kind === "bool") return make("numberWithBool:", [Number(current)]);
  return Number(current);
}

function installCellKeyValues(host: DrawingLayerHost): void {
  host.method(CELL_CLASS, false, "shouldArchiveValueForKey:", () => 1);
  host.method(CELL_CLASS, false, "valueForKey:", async (self, args) => {
    const key = host.text(args(0)),
      kind = KINDS.get(key);
    if (!kind) return host.send(self, "valueForUndefinedKey:", [args(0)]);
    return boxed(host, self, kind, key);
  });
  host.method(CELL_CLASS, false, "setValue:forKey:", async (self, args) => {
    const key = host.text(args(1)),
      kind = KINDS.get(key),
      setter = setterName(key);
    if (!kind) return host.send(self, "setValue:forUndefinedKey:", [args(0), args(1)]);
    const read = (selector: string) => host.send(args(0), selector);
    if (kind === "float") return host.send(self, setter, [Number(await read("floatValue"))]);
    if (kind === "bool") return host.send(self, setter, [Number(await read("boolValue")) & 1]);
    if (kind === "double") {
      const value = await read("doubleValue");
      return host.send(
        self,
        setter,
        doubleWords(typeof value === "bigint" ? doubleFromBigInt(value) : 0),
      );
    }
    return host.send(self, setter, [args(0)]);
  });
  host.method(CELL_CLASS, true, "defaultValueForKey:", async (_klass, args) => {
    const key = host.text(args(0)),
      kind = KINDS.get(key);
    const number = host.classNamed(NUMBER_CLASS);
    const make = async (selector: string, words: number[]) =>
      Number(await host.send(number, selector, words));
    if (kind === "float")
      return make("numberWithFloat:", [floatBits(DEFAULT_FLOATS.get(key)?.[0] ?? 0)]);
    if (kind === "double")
      return make("numberWithDouble:", doubleWords(DEFAULT_DOUBLES.get(key) ?? 0));
    if (kind === "bool")
      return make("numberWithBool:", [Number(FLAG_GETTERS.get(key)?.initial ?? false)]);
    return 0;
  });
}
