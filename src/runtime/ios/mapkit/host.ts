import type { RGBA } from "../../graphics/core-graphics/colors/model";
import type { CoreGraphics } from "../../graphics/core-graphics/coregraphics";
import { floatBits, floatFromBits } from "../abi/scalars";
import type { FrameworkHost } from "../frameworks/framework";
import { isKind, responds, type ObjcCore } from "../objc/core";
import { GuestRaise } from "../objc/guest-raise";
import type { GuestArguments, HostResult } from "../objc/host";
import { callImplementation, type StructureRegistrar } from "../objc/registrars";
import { pointerResult } from "../objc/runtime-types";
import { structureSender } from "../objc/structure-send";
import type { ServiceHost } from "../services/host";
import { doublesAt, WORDS_PER_DOUBLE } from "./values";

const INVALID_ARGUMENT = "NSInvalidArgumentException";
const Channels = { Point: 2, Rect: 4 } as const;
type Pair = [number, number];

/** What the MapKit classes share: the runtime and typed value helpers. */
export interface MapHost extends ServiceHost {
  readonly core: ObjcCore;
  readonly structure: StructureRegistrar;
  read(address: number): number;
  selector(name: string): number;
  isKind(object: number, className: string): boolean;
  responds(object: number, selector: string): boolean;
  /** The object or word a message returns, or 0 for other results. */
  object(self: number, selector: string, args?: number[]): Promise<number>;
  /** The object a class message returns. */
  create(className: string, selector: string, args?: number[]): Promise<number>;
  /** A new instance the caller owns. */
  make(className: string, initializer?: string, args?: number[]): Promise<number>;
  floats(self: number, selector: string, args: number[], count: number): Promise<number[]>;
  point(self: number, selector: string, args?: number[]): Promise<Pair>;
  bounds(view: number): Promise<[number, number, number, number]>;
  /** The doubles of a structure a message returns, such as a CLLocationCoordinate2D. */
  doubles(self: number, selector: string, args: number[], count: number): Promise<number[]>;
  /** Sends a message to a class's own implementation, as `super` does. */
  inherited(
    className: string,
    self: number,
    selector: string,
    args: GuestArguments,
  ): Promise<HostResult>;
  /** Raises NSInvalidArgumentException in the app. */
  invalid(reason: string): never;
  items(array: number): readonly number[];
  graphics(): CoreGraphics | undefined;
  color(components: RGBA): number;
}

export function mapHost({ core, service }: FrameworkHost): MapHost {
  const { registry, memory, late, ownership } = core;
  const structure = structureSender(core);
  const object: MapHost["object"] = async (self, selector, args) =>
    pointerResult(await service.send(self, selector, args));
  const floats: MapHost["floats"] = async (self, selector, args, count) =>
    (await structure(self, selector, args, count)).map(floatFromBits);
  return {
    ...service,
    core,
    structure: registry.method,
    read: memory.read,
    selector: registry.selector,
    isKind: (pointer, name) => isKind(core, pointer, name),
    responds: (pointer, selector) => pointer !== 0 && responds(core, pointer, selector),
    object,
    create: (className, selector, args) => object(service.classNamed(className), selector, args),
    make: (className, initializer = "init", args = []) =>
      object(service.alloc(service.classNamed(className)), initializer, args),
    floats,
    point: async (self, selector, args = []) => {
      const [x = 0, y = 0] = await floats(self, selector, args, Channels.Point);
      return [x, y];
    },
    bounds: async (view) => {
      const [x = 0, y = 0, width = 0, height = 0] = await floats(view, "bounds", [], Channels.Rect);
      return [x, y, width, height];
    },
    doubles: async (self, selector, args, count) => {
      const words = await structure(self, selector, args, count * WORDS_PER_DOUBLE);
      return doublesAt((index) => words[index] ?? 0, 0, count);
    },
    inherited: async (className, self, selector, args) =>
      callImplementation(registry.lookup(service.classNamed(className), selector), self, args),
    invalid: (reason) => {
      throw new GuestRaise(INVALID_ARGUMENT, reason);
    },
    items: (array) => (array ? late.input().items(array) : []),
    graphics: () => ownership.coreGraphics,
    color: (components) => late.input().colors.create([...components]),
  };
}

/** Floats as the words of an argument list. */
export const floatWords = (...values: readonly number[]): number[] => values.map(floatBits);
/** Drops what a class keeps for an object once its memory goes. */
export const forgetDestroyed = ({ core }: MapHost, states: Map<number, unknown>): void =>
  core.ownership.onDestroy((self) => void states.delete(self));
