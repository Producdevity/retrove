import { readString, write32, type GuestMemory } from "../../memory/guest-memory";
import { bitmapImageMetadata, bitmapImports } from "./bitmap-imports";
import type { RasterContext } from "./bitmap-context";
import { colorImports } from "./colors/bindings";
import type { Colors } from "./colors/model";
import { colorSpaceImports } from "./color-space";
import { contextCallImports, setAntialias, type Imports } from "./context-calls";
import { componentColor, contextDrawingImports } from "./context-drawing";
import { contextEffectImports } from "./context-effects";
import { addDeviceBounds, drawPath } from "./context-raster";
import { drawingStateImports } from "./drawing-state";
import { decodeImageFile, encodedImageImports } from "./encoded-images";
import { fileProviders, type FileProviders } from "./file-providers";
import { gradientImports } from "./gradients";
import { imageContexts, type ImageContexts } from "./image-contexts";
import { hostedServices } from "./hosted-services";
import { imageMetadataImports } from "./image-metadata";
import { layerImports } from "./layers";
import { objectImports } from "./object-imports";
import { pathImports } from "./path-imports";
import { cgPathImports, type Segment } from "./paths";
import { createQuartzImage, quartzPixels, type DecodedImage } from "./quartz-images";
import {
  contextObject,
  QuartzObjects,
  type CoreGraphicsObjc,
  type QuartzHeap,
} from "./quartz-objects";
import { textImports } from "./text";
import { trackedPath } from "./tracked-path";
import { clipImports } from "./context-clip";
import { quartzTypeId, type QuartzType } from "../../ios/abi/type-ids";
import { extraImports } from "./quartz-extras";

export type { CoreGraphicsObjc, QuartzHeap };
export interface CoreGraphicsOptions {
  readonly readFile?: (path: string) => Promise<Uint8Array | undefined>;
  /** The path of a file NSURL, or null for other URLs. */
  readonly urlPath?: (url: number) => Promise<string | null>;
  /** Calls a guest function with word arguments and resolves with its return value. */
  readonly callGuest?: (target: number, args: number[]) => Promise<number>;
}
export interface CoreGraphics {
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
  readonly imageContexts: ImageContexts;
}

function fontSet(): FontFaceSet | undefined {
  if (typeof document !== "undefined") return document.fonts;
  const fonts: unknown = Reflect.get(globalThis, "fonts");
  return fonts instanceof FontFaceSet ? fonts : undefined;
}
async function loadFont(family: string, bytes: Uint8Array): Promise<void> {
  const face = new FontFace(family, new Uint8Array(bytes));
  await face.load();
  fontSet()?.add(face);
}

function drawingImports(objects: QuartzObjects): Imports {
  const context = (pointer: number) => objects.canvas(pointer);
  const bounds = (pointer: number, x: number, y: number, width: number, height: number) =>
    addDeviceBounds(objects, pointer, x, y, width, height);
  const draw = (pointer: number, mode: number) => {
    const object = objects.context(pointer);
    if (object) drawPath(object, mode);
  };
  const spaceComponents = (pointer: number) => objects.space(pointer)?.components;
  return {
    ...contextEffectImports({
      context,
      setAntialias: (pointer, enabled) => setAntialias(objects, pointer, enabled),
      color: (pointer) => {
        const value = objects.colors.rgba(pointer);
        return value ? componentColor(value) : undefined;
      },
    }),
    ...colorImports({
      colors: objects.colors,
      text: (pointer) => objects.objc.stringText(pointer),
    }),
    ...drawingStateImports({ context, rgba: (pointer) => objects.colors.rgba(pointer) }),
    ...colorSpaceImports({ components: spaceComponents }),
    ...clipImports(objects),
    ...contextDrawingImports({
      context,
      path: (pointer) => trackedPath(objects, pointer),
      bounds,
      draw,
      floats: (pointer, count) => objects.floats(pointer, count),
      spaceComponents,
    }),
    ...pathImports({
      path: (pointer) => trackedPath(objects, pointer),
      reset: (pointer) => {
        const object = objects.context(pointer);
        if (object) object.bounds = null;
      },
      bounds,
      draw,
    }),
  };
}

function bitmapHostImports(objects: QuartzObjects): Imports {
  const { cpu, heap } = objects;
  return bitmapImports({
    read: (pointer, length) => cpu.read(pointer, length),
    write: (pointer, bytes) => cpu.write(pointer, bytes),
    allocate: (length) => heap.zero(length),
    free: (pointer) => heap.free(pointer),
    components: (pointer) => objects.space(pointer)?.components,
    create: (bitmap, release) => {
      const pointer = objects.add(
        contextObject(bitmap.canvas, release ? { bitmap, release } : { bitmap }),
      );
      if (pointer) objects.retain(bitmap.space);
      return pointer;
    },
    context: (pointer) => objects.context(pointer),
    image: (pointer) => quartzPixels(objects, pointer) ?? undefined,
    snapshot: (bitmap) => {
      const pointer = objects.add({
        kind: "image",
        ...bitmapImageMetadata(bitmap),
        rgba: new Uint8ClampedArray(bitmap.rgba()),
      });
      if (pointer) objects.retain(bitmap.space);
      return pointer;
    },
  });
}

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

function objectCallImports(objects: QuartzObjects): Imports {
  return {
    ...drawingImports(objects),
    ...bitmapHostImports(objects),
    ...objectImports(objects),
    ...imageMetadataImports({ image: objects.image.bind(objects) }),
    ...contextCallImports(objects),
  };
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
  const memory = { allocate: (size: number) => heap.zero(size), free: (p: number) => heap.free(p) };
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
    spaceComponents: (pointer) => objects.space(pointer)?.components,
    colors: (array) => objects.colorArray(array),
    paint,
  });
  const files = imageFiles(objects, readFile, urlPath);
  const text = textImports({
    ...memory,
    paint,
    readBytes: (pointer, length) => cpu.read(pointer, length),
    writeWord: (pointer, value) => write32(cpu, pointer, value),
    providerBytes: (pointer) => files.bytes(pointer),
    loadFont,
  });
  const hosted = hostedServices(objects, { readFile, urlPath }, files, text, paths.paths);
  const layers = layerImports(objects, memory, (address, value) => write32(cpu, address, value));
  objects.tables.push(layers.layers, files.table, paths.paths, gradients.gradients, ...text.tables);
  objects.tables.push(...hosted.tables);
  objects.forgetContext = (pointer) => void text.forget(pointer);
  const funcs: Imports = {
    ...paths.imports,
    ...extraImports(objects, cpu, memory, paths.paths, files),
    ...files.imports,
    ...hosted.imports,
    ...layers.imports,
    ...text.imports,
    ...gradients.imports,
    ...objectCallImports(objects),
  };
  return {
    funcs,
    data: new Map(),
    colors: objects.colors,
    owns: objects.owns.bind(objects),
    retainCount: objects.retainCount.bind(objects),
    ...objectIdentity(objects),
    typeId: quartzTypeOf(objects, [
      [layers.layers, "CGLayer"],
      [paths.paths, "CGPath"],
      [gradients.gradients, "CGGradient"],
      ...hosted.types,
    ]),
    createImage: (width, height, rgba) => createQuartzImage(objects, width, height, rgba),
    pixels: (pointer) => quartzPixels(objects, pointer),
    pathSegments: (pointer) => paths.paths.get(pointer),
    createPath: (segments) => paths.paths.add([...segments]),
    retain: objects.retain.bind(objects),
    release: objects.release.bind(objects),
    setColor: (channels, fill, stroke) => objects.setColor(channels, fill, stroke),
    withContext: (canvas, callback) => objects.withContext(canvas, callback),
    drawCurrent: (draw) => objects.drawCurrent(draw),
    paint,
    currentCanvas: () => objects.canvas(objects.current()),
    imageContexts: imageContexts(objects),
  };
}
