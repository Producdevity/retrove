import { readString, write32, type GuestMemory } from "../../memory/guest-memory";
import type { RasterContext } from "./bitmap-context";
import type { Colors } from "./colors/model";
import type { Imports } from "./context-calls";
import { addDeviceBounds } from "./context-raster";
import { decodeImageFile, encodedImageImports } from "./encoded-images";
import { fileProviders, type FileProviders } from "./file-providers";
import { gradientImports } from "./gradients";
import { imageContexts, type ImageContexts } from "./image-contexts";
import { hostedServices } from "./hosted-services";
import { layerImports } from "./layers";
import { cgPathImports, type Segment } from "./paths";
import { createQuartzImage, quartzPixels, type DecodedImage } from "./quartz-images";
import {
  QuartzObjects,
  type CoreGraphicsObjc,
  type HandleTable,
  type QuartzHeap,
} from "./quartz-objects";
import { tableMemory, type QuartzTable, type TableMemory } from "./quartz-table";
import type { CoreTextAccess } from "../core-text/index";
import type { Face } from "../core-text/faces";
import { InstalledFonts } from "../fonts/installed";
import { canvasMeasurer, type TextMeasurer } from "../fonts/measure";
import { fontImports } from "./font-imports";
import { storeFloats } from "./struct-store";
import { textImports, type CGFont } from "./text";
import { trackedPath } from "./tracked-path";
import { quartzTypeId, type QuartzType } from "../../ios/abi/type-ids";
import { extraImports } from "./quartz-extras";
import { objectCallImports } from "./object-call-imports";
import { additionalServices } from "./quartz-additions";

export type { CoreGraphicsObjc, QuartzHeap };
export interface CoreGraphicsOptions {
  readonly readFile?: (path: string) => Promise<Uint8Array | undefined>;
  /** The path of a file NSURL, or null for other URLs. */
  readonly urlPath?: (url: number) => Promise<string | null>;
  /** Calls a guest function with word arguments and resolves with its return value. */
  readonly callGuest?: (target: number, args: number[]) => Promise<number>;
}
/** What the parts of Core Graphics outside the main bundle are built on. */
export interface QuartzParts {
  readonly objects: QuartzObjects;
  /** The contents of a data provider of any kind. */
  providerBytes(pointer: number): Uint8Array | undefined;
  font(pointer: number): CGFont | undefined;
  addFont(font: CGFont): number;
  readonly readFile: NonNullable<CoreGraphicsOptions["readFile"]>;
  readonly urlPath: NonNullable<CoreGraphicsOptions["urlPath"]>;
  /** Makes the objects of a table Core Foundation objects of this type. */
  addTable(table: HandleTable, type: QuartzType): void;
}
export interface CoreGraphics {
  readonly parts: QuartzParts;
  readonly funcs: Imports;
  readonly data: Map<string, number>;
  readonly colors: Colors;
  owns(pointer: number): boolean;
  retainCount(pointer: number): number | undefined;
  equal(first: number, second: number): boolean | undefined;
  hash(pointer: number): number | undefined;
  /** The CFTypeID of a Quartz object, undefined for foreign pointers. */
  typeId(pointer: number): number | undefined;
  createImage(width: number, height: number, rgba: ArrayLike<number>): number;
  pixels(pointer: number): DecodedImage | null;
  /** The segments of a CGPath, undefined for foreign pointers. */
  pathSegments(pointer: number): readonly Segment[] | undefined;
  /** A new CGPath holding a copy of `segments`, owned by the caller. */
  createPath(segments: readonly Segment[]): number;
  retain(pointer: number): number;
  release(pointer: number): Promise<void>;
  setColor(channels: readonly number[], fill: boolean, stroke: boolean): void;
  withContext<T>(canvas: RasterContext, callback: () => Promise<T> | T): Promise<T>;
  drawCurrent(draw: (canvas: RasterContext) => void): boolean;
  /** Draws into the CGContext at `pointer`; false when it is not one. */
  paint(pointer: number, draw: (canvas: RasterContext) => void): boolean;
  currentCanvas(): RasterContext | null;
  /** The context UIGraphicsGetCurrentContext returns, or 0. */
  currentContext(): number;
  readonly imageContexts: ImageContexts;
  /** CoreText's objects, for the parts of it that load on demand. */
  readonly coreText: CoreTextAccess | undefined;
}

const tableRegistry =
  (objects: QuartzObjects, types: (readonly [HandleTable, QuartzType])[]) =>
  (table: HandleTable, type: QuartzType): void => {
    objects.tables.push(table);
    types.push([table, type]);
  };

/** File-backed providers and the images decoded from any provider. */
function imageFiles(
  objects: QuartzObjects,
  readFile: NonNullable<CoreGraphicsOptions["readFile"]>,
  urlPath: NonNullable<CoreGraphicsOptions["urlPath"]>,
): FileProviders {
  const { cpu, heap } = objects;
  const files = fileProviders({
    allocate: (size) => heap.zero(size),
    free: (pointer) => heap.free(pointer),
    readFile,
    urlPath,
    cString: (pointer) => readString(cpu, pointer),
    dataBytes: (pointer) => objects.providerBytes(pointer),
  });
  const images = encodedImageImports({
    bytes: (pointer) => files.bytes(pointer),
    decode: decodeImageFile,
    create: ({ width, height, rgba }) => createQuartzImage(objects, width, height, rgba),
  });
  return { ...files, imports: { ...files.imports, ...images } };
}

/** Equality and hashing for Quartz objects and colors, undefined for foreign pointers. */
function objectIdentity(objects: QuartzObjects): Pick<CoreGraphics, "equal" | "hash"> {
  return {
    equal: (first, second) => {
      if (objects.colors.has(first) || objects.colors.has(second))
        return objects.colors.equal(first, second);
      return objects.owns(first) || objects.owns(second) ? first === second : undefined;
    },
    hash: (pointer) => {
      if (objects.colors.has(pointer)) return objects.colors.hash(pointer);
      return objects.owns(pointer) ? pointer : undefined;
    },
  };
}

const OBJECT_KIND_TYPES: Readonly<Record<string, QuartzType>> = {
  context: "CGContext",
  space: "CGColorSpace",
  provider: "CGDataProvider",
  image: "CGImage",
};
function quartzTypeOf(
  objects: QuartzObjects,
  tables: readonly (readonly [{ has(pointer: number): boolean }, QuartzType])[],
): CoreGraphics["typeId"] {
  return (pointer) => {
    const type = objects.colors.has(pointer)
      ? "CGColor"
      : (tables.find(([table]) => table.has(pointer))?.[1] ??
        OBJECT_KIND_TYPES[objects.objects.get(pointer)?.kind ?? ""]);
    return type && quartzTypeId(type);
  };
}

type ObjectSurface = Pick<
  CoreGraphics,
  | "createImage"
  | "pixels"
  | "pathSegments"
  | "createPath"
  | "retain"
  | "release"
  | "setColor"
  | "withContext"
  | "drawCurrent"
  | "currentCanvas"
  | "currentContext"
>;
function objectSurface(objects: QuartzObjects, paths: QuartzTable<Segment[]>): ObjectSurface {
  return {
    createImage: (width, height, rgba) => createQuartzImage(objects, width, height, rgba),
    pixels: (pointer) => quartzPixels(objects, pointer),
    pathSegments: (pointer) => paths.get(pointer),
    createPath: (segments) => paths.add([...segments]),
    retain: objects.retain.bind(objects),
    release: objects.release.bind(objects),
    setColor: (channels, fill, stroke) => objects.setColor(channels, fill, stroke),
    withContext: (canvas, callback) => objects.withContext(canvas, callback),
    drawCurrent: (draw) => objects.drawCurrent(draw),
    currentCanvas: () => objects.canvas(objects.current()),
    currentContext: () => objects.current(),
  };
}

const fontCalls = (
  objects: QuartzObjects,
  cpu: GuestMemory,
  face: (font: number) => Face | undefined,
  measure: TextMeasurer,
) =>
  fontImports({
    face,
    measure,
    readBytes: (pointer, length) => cpu.read(pointer, length),
    write: (address, bytes) => cpu.write(address, bytes),
    storeFloats: (destination, values) => storeFloats(cpu, destination, values),
    createString: (value) => objects.objc.imageIo?.create(value) ?? 0,
    createData: (value) => objects.objc.imageIo?.create(value) ?? 0,
  });

/** CGFont and context text, with the fonts and measuring CoreText shares. */
function graphicsText(
  objects: QuartzObjects,
  cpu: GuestMemory,
  memory: TableMemory,
  files: FileProviders,
) {
  const { objc } = objects;
  const installed = objc.fonts ?? new InstalledFonts();
  const text = textImports({
    ...memory,
    paint: (pointer, draw) => objects.paint(pointer, draw),
    readBytes: (pointer, length) => cpu.read(pointer, length),
    writeWord: (pointer, value) => write32(cpu, pointer, value),
    readString: (pointer) => readString(cpu, pointer),
    providerBytes: (pointer) => files.bytes(pointer),
    text: (pointer) => objc.stringText(pointer),
    fonts: installed,
  });
  return { ...text, installed, measure: canvasMeasurer() };
}

/** Quartz objects live independently of Objective-C objects and retain their backing storage. */
export function coreGraphics(
  cpu: GuestMemory,
  heap: QuartzHeap,
  objc: CoreGraphicsObjc,
  {
    readFile = async () => undefined,
    urlPath = async () => null,
    callGuest,
  }: CoreGraphicsOptions = {},
): CoreGraphics {
  const objects = new QuartzObjects(cpu, heap, objc);
  objects.callGuest = callGuest;
  const memory = tableMemory(heap);
  const floats = objects.floats.bind(objects);
  const paint = (pointer: number, draw: (canvas: RasterContext) => void) =>
    objects.paint(pointer, draw);
  const paths = cgPathImports({
    ...memory,
    floats,
    context: (pointer) => trackedPath(objects, pointer),
    bounds: (...box) => addDeviceBounds(objects, ...box),
  });
  const gradients = gradientImports({
    ...memory,
    floats,
    space: (pointer) => objects.space(pointer),
    colors: (array) => objects.colorArray(array),
    paint,
  });
  const files = imageFiles(objects, readFile, urlPath);
  const text = graphicsText(objects, cpu, memory, files);
  const hosted = hostedServices(objects, { readFile, urlPath }, files, text, paths.paths);
  const layers = layerImports(objects, memory, (address, value) => write32(cpu, address, value));
  const extras = additionalServices(objects, cpu, memory, paint, paths.paths, urlPath);
  objects.tables.push(
    ...[layers.layers, files.table, paths.paths, gradients.gradients],
    ...[...text.tables, ...hosted.tables, ...extras.tables],
  );
  const types: Array<readonly [HandleTable, QuartzType]> = [
    [layers.layers, "CGLayer"],
    [paths.paths, "CGPath"],
    [gradients.gradients, "CGGradient"],
    [text.fonts, "CGFont"],
    ...hosted.types,
    ...extras.types,
  ];
  objects.forgetContext = (pointer) => void text.forget(pointer);
  const funcs: Imports = {
    ...paths.imports,
    ...extraImports(objects, cpu, memory, paths.paths, files),
    ...files.imports,
    ...hosted.imports,
    ...layers.imports,
    ...text.imports,
    ...fontCalls(objects, cpu, (font) => text.fonts.get(font)?.face, text.measure),
    ...gradients.imports,
    ...extras.imports,
    ...objectCallImports(objects),
  };
  return {
    funcs,
    parts: {
      ...{ objects, readFile, urlPath, addTable: tableRegistry(objects, types) },
      providerBytes: (pointer) => files.bytes(pointer),
      font: (pointer) => text.fonts.get(pointer),
      addFont: (font) => text.fonts.add(font),
    },
    data: new Map(),
    colors: objects.colors,
    owns: objects.owns.bind(objects),
    retainCount: objects.retainCount.bind(objects),
    ...objectIdentity(objects),
    typeId: quartzTypeOf(objects, types),
    coreText: hosted.coreText,
    ...objectSurface(objects, paths.paths),
    paint,
    imageContexts: imageContexts(objects),
  };
}
