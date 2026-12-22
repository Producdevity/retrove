import type { RGBA } from "../../graphics/core-graphics/colors/model";
import type { CoreGraphics } from "../../graphics/core-graphics/coregraphics";
import { floatBits, floatFromBits, WORD_BYTES } from "../abi/scalars";
import type { ObjcCore } from "../objc/core";
import { isKind, standardHost } from "../objc/core";
import { GuestRaise } from "../objc/guest-raise";
import type { GuestArguments, HostMethod } from "../objc/host";
import type { StructureRegistrar } from "../objc/registrars";
import { structureSender } from "../objc/structure-send";
import type { ServiceHost } from "../services/host";
import type { Point } from "../uikit/touch/view-data";
import { structureMethod } from "../uikit/host";
import { BOOL_MASK } from "./constants";

const INVALID_ARGUMENT = "NSInvalidArgumentException";

/** What every SpriteKit class installer shares: the runtime and typed value helpers. */
export interface SkHost extends ServiceHost {
  readonly core: ObjcCore;
  readonly structure: StructureRegistrar;
  read(address: number): number;
  selector(name: string): number;
  isKind(object: number, className: string): boolean;
  /** Whether the app's class replaces a host method, so host code must send the message. */
  overrides(object: number, selector: string): boolean;
  /** The object a message returns, or nil for non-object results. */
  object(self: number, selector: string, args?: number[]): Promise<number>;
  /** The floats of a structure a message returns, such as a CGPoint or CGRect. */
  floats(self: number, selector: string, args: number[], count: number): Promise<number[]>;
  /** Raises NSInvalidArgumentException in the app. */
  invalid(reason: string): never;
  /** The components of a UIColor; nil is clear. */
  rgba(color: number): RGBA;
  /** An autoreleased UIColor. */
  color(components: RGBA): number;
  graphics(): CoreGraphics;
  /** The elements of an NSArray. */
  items(array: number): readonly number[];
}

export function spriteKitHost(core: ObjcCore, service: ServiceHost): SkHost {
  const { registry, memory, late, ownership } = core;
  const structureOf = structureSender(core);
  return {
    ...standardHost(core),
    ...service,
    core,
    structure: registry.method,
    read: memory.read,
    selector: registry.selector,
    isKind: (object, name) => isKind(core, object, name),
    overrides: (object, selector) =>
      typeof registry.lookup(memory.read(object), selector) === "number",
    object: async (self, selector, args) => {
      const value = await service.send(self, selector, args);
      return typeof value === "number" ? value : 0;
    },
    floats: async (self, selector, args, count) =>
      (await structureOf(self, selector, args, count)).map(floatFromBits),
    invalid: (reason) => {
      throw new GuestRaise(INVALID_ARGUMENT, reason);
    },
    rgba: (color) => {
      const components = color ? late.input().colors.rgba(color) : undefined;
      return components ? [...components] : [0, 0, 0, 0];
    },
    color: (components) => late.input().colors.create([...components]),
    graphics: () => {
      if (!ownership.coreGraphics) throw new Error("SpriteKit paths need Core Graphics");
      return ownership.coreGraphics;
    },
    items: (array) => (array ? late.input().items(array) : []),
  };
}

export const float = (args: GuestArguments, index: number): number => floatFromBits(args(index));
export const flag = (args: GuestArguments, index: number): boolean =>
  Boolean(args(index) & BOOL_MASK);
export const pointArgument = (args: GuestArguments, index = 0): Point => [
  float(args, index),
  float(args, index + 1),
];

type PropertyHost = Pick<SkHost, "method" | "structure" | "write" | "color" | "rgba">;
const setterName = (name: string) => `set${name.slice(0, 1).toUpperCase()}${name.slice(1)}:`;

/** Registers a method that returns floats through a hidden pointer, such as a CGPoint or CGRect. */
export function floatsMethod(
  host: Pick<SkHost, "structure" | "write">,
  className: string,
  classMethod: boolean,
  selector: string,
  values: (self: number, args: GuestArguments) => readonly number[] | Promise<readonly number[]>,
): void {
  host.structure(
    className,
    classMethod,
    selector,
    structureMethod(async (self, args, destination) => {
      const result = await values(self, args);
      result.forEach((value, index) =>
        host.write(destination + index * WORD_BYTES, floatBits(value)),
      );
    }),
  );
}

/** Getters and setters for one class whose values live in host state found by `of`. */
export class Properties<State> {
  constructor(
    private readonly host: PropertyHost,
    private readonly className: string,
    private readonly of: (self: number) => State,
  ) {}
  method(selector: string, implementation: HostMethod): void {
    this.host.method(this.className, false, selector, implementation);
  }
  float(
    name: string,
    get: (state: State) => number,
    set: (state: State, value: number) => void,
  ): void {
    this.method(name, (self) => floatBits(get(this.of(self))));
    this.method(setterName(name), (self, args) => set(this.of(self), float(args, 0)));
  }
  integer(
    name: string,
    get: (state: State) => number,
    set: (state: State, value: number) => void,
  ): void {
    this.method(name, (self) => get(this.of(self)));
    this.method(setterName(name), (self, args) => set(this.of(self), args(0)));
  }
  /** A BOOL, whose getter may be named `isX` for the setter `setX:`. */
  flag(
    name: string,
    get: (state: State) => boolean,
    set: (state: State, value: boolean) => void,
    getter = name,
  ): void {
    this.method(getter, (self) => Number(get(this.of(self))));
    this.method(setterName(name), (self, args) => set(this.of(self), flag(args, 0)));
  }
  /** A UIColor, kept as components; the getter returns an equal color. */
  color(
    name: string,
    get: (state: State) => RGBA | undefined,
    set: (state: State, color: RGBA) => void,
  ): void {
    this.method(name, (self) => {
      const color = get(this.of(self));
      return color ? this.host.color(color) : 0;
    });
    this.method(setterName(name), (self, args) => set(this.of(self), this.host.rgba(args(0))));
  }
  /** A structure of floats, such as a CGPoint or CGRect. */
  floats(
    name: string,
    count: number,
    get: (state: State) => readonly number[],
    set: (state: State, values: number[]) => void | Promise<void>,
  ): void {
    floatsMethod(this.host, this.className, false, name, (self) => get(this.of(self)));
    this.method(setterName(name), (self, args) =>
      set(
        this.of(self),
        Array.from({ length: count }, (_, index) => float(args, index)),
      ),
    );
  }
}
