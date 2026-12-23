import type { CoreGraphics } from "../../graphics/core-graphics/coregraphics";
import type { RasterContext } from "../../graphics/core-graphics/bitmap-context";
import { floatBits, floatFromBits, GeometryField, WORD_BYTES } from "../abi/scalars";
import type { FrameworkHost } from "../frameworks/framework";
import type { GuestArguments, HostMethod, StructureMethod } from "../objc/host";
import { structureSender } from "../objc/structure-send";
import type { ServiceHost } from "../services/host";
import type { UIImages } from "../uikit/image/uikit-images";
import type { TouchUIKit } from "../uikit/touch/touch";

export const Class = {
  Container: "NSTextContainer",
  Manager: "NSLayoutManager",
  Storage: "NSTextStorage",
  Attachment: "NSTextAttachment",
  Tab: "NSTextTab",
} as const;
/** NSNotFound. */
export const NOT_FOUND = 0x7fff_ffff;

/** x, y, width and height. */
export type Box = readonly [number, number, number, number];
export type GuestRange = readonly [number, number];
export const EMPTY_BOX: Box = [0, 0, 0, 0];

/** What the TextKit classes are built on. */
export interface TextKitHost {
  readonly service: ServiceHost;
  readonly text: TouchUIKit["text"];
  readonly images: () => UIImages;
  readonly graphics: () => CoreGraphics | undefined;
  readonly read: (address: number) => number;
  readonly write: (address: number, value: number) => void;
  readonly writeBytes: (address: number, bytes: Uint8Array) => void;
  method(className: string, selector: string, body: HostMethod): void;
  /** Methods that return a CGRect, CGSize, CGPoint or NSRange. */
  floats(
    className: string,
    selector: string,
    body: (self: number, args: GuestArguments) => readonly number[] | Promise<readonly number[]>,
  ): void;
  range(
    className: string,
    selector: string,
    body: (self: number, args: GuestArguments) => GuestRange | Promise<GuestRange>,
  ): void;
  sendFloats(self: number, selector: string, args: number[], count: number): Promise<number[]>;
  /** Whether an object has a guest version of a host method. */
  overridden(self: number, selector: string): boolean;
  /** Runs the host version of a method of `className`. */
  callHost(className: string, selector: string, self: number, args: number[]): Promise<unknown>;
  storeRange(address: number, range: GuestRange): void;
  storeFloats(address: number, values: readonly number[]): void;
  withWords<T>(count: number, use: (address: number) => Promise<T>): Promise<T>;
  draw(paint: (context: RasterContext) => void): void;
}

export const boxFrom = (args: GuestArguments, first: number): Box => {
  const at = (field: number) => floatFromBits(args(first + field));
  return [
    at(GeometryField.X),
    at(GeometryField.Y),
    at(GeometryField.Width),
    at(GeometryField.Height),
  ];
};

export function textKitHost({ core, service, foundation }: FrameworkHost): TextKitHost {
  const { registry, memory, ownership, guest } = core;
  const { input } = foundation;
  const structure = structureSender(core);
  const stret = (body: (self: number, args: GuestArguments, at: number) => void | Promise<void>) =>
    Object.assign(body, { stret: true as const }) satisfies StructureMethod;
  const store = (address: number, words: readonly number[]) =>
    words.forEach((word, index) => memory.write(address + index * WORD_BYTES, word));
  const implementation = (className: string, selector: string) =>
    registry.lookup(registry.names.get(className) ?? 0, selector);
  return {
    ...{ service, text: input.text, read: memory.read, write: memory.write },
    writeBytes: memory.writeBytes,
    images: () => input.images,
    graphics: () => ownership.coreGraphics,
    method: (className, selector, body) => registry.method(className, false, selector, body),
    floats: (className, selector, body) =>
      registry.method(
        className,
        false,
        selector,
        stret(async (self, args, at) => store(at, (await body(self, args)).map(floatBits))),
      ),
    range: (className, selector, body) =>
      registry.method(
        className,
        false,
        selector,
        stret(async (self, args, at) => store(at, await body(self, args))),
      ),
    sendFloats: async (self, selector, args, count) =>
      (await structure(self, selector, args, count)).map(floatFromBits),
    overridden: (self, selector) =>
      typeof registry.lookup(memory.read(self), selector) === "number",
    async callHost(className, selector, self, args) {
      const body = implementation(className, selector);
      if (typeof body !== "function" || "stret" in body)
        throw new Error(`No host method ${selector}`);
      return body(self, (index) => args[index] ?? 0);
    },
    storeRange: (address, range) => {
      if (address) store(address, range);
    },
    storeFloats: (address, values) => store(address, values.map(floatBits)),
    async withWords(count, use) {
      const address = memory.zero(count * WORD_BYTES);
      try {
        return await use(address);
      } finally {
        guest.heap.free(address);
      }
    },
    draw: (paint) => void ownership.coreGraphics?.drawCurrent(paint),
  };
}
