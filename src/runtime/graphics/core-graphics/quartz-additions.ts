import { read32, type GuestMemory } from "../../memory/guest-memory";
import type { QuartzType } from "../../ios/abi/type-ids";
import { functionImports } from "./cg-function";
import { cmykToRgba } from "./cmyk";
import type { RasterContext } from "./bitmap-context";
import type { Imports } from "./context-calls";
import { componentColor } from "./context-drawing";
import { createRaster } from "./bitmap-context";
import { contextObject } from "./quartz-types";
import { patternImports } from "./patterns";
import { dataConsumerImports } from "./data-consumers";
import { dataSourceImports } from "./data-sources";
import { geometryDictionaryImports } from "./geometry-dictionaries";
import { strokedPathImports } from "./stroked-paths";
import { addDeviceBounds } from "./context-raster";
import { trackedPath } from "./tracked-path";
import type { Segment } from "./paths";
import type { QuartzTable } from "./quartz-table";
import { shadingImports } from "./shading";
import type { QuartzObjects } from "./quartz-objects";
import type { HandleTable } from "./quartz-types";

interface Memory {
  allocate: (size: number) => number;
  free: (pointer: number) => void;
}
export interface AdditionalServices {
  readonly imports: Imports;
  readonly tables: readonly HandleTable[];
  readonly types: readonly (readonly [HandleTable, QuartzType])[];
}

/** CGFunction, CGShading, CGPattern and the stroked path functions. */
function drawingServices(
  objects: QuartzObjects,
  cpu: GuestMemory,
  memory: Memory,
  paint: (pointer: number, draw: (canvas: RasterContext) => void) => boolean,
  paths: QuartzTable<Segment[]>,
): AdditionalServices {
  const spaceColor = (space: number, values: readonly number[]) =>
    componentColor(objects.space(space)?.model === "cmyk" ? cmykToRgba(values) : values);
  const functions = functionImports(
    {
      ...memory,
      floats: (address, count) => objects.floats(address, count),
      write: (address, bytes) => cpu.write(address, bytes),
      callGuest: objects.callGuest,
    },
    (address) => read32(cpu, address),
  );
  const shadings = shadingImports({
    ...memory,
    functionOf: (pointer) => functions.functions.get(pointer),
    evaluate: functions.evaluate,
    components: (space) => objects.space(space)?.components,
    color: spaceColor,
    retain: (pointer) => objects.retain(pointer),
    release: (pointer) => objects.release(pointer),
    paint: (context, draw) => void paint(context, draw),
  });
  const patterns = patternImports({
    ...memory,
    context: (pointer) => objects.context(pointer),
    createCell: createRaster,
    addContext: (canvas) => objects.add(contextObject(canvas)),
    release: (pointer) => objects.release(pointer),
    floats: (address, count) => objects.floats(address, count),
    readWord: (address) => read32(cpu, address),
    components: (space) => objects.space(space)?.components,
    baseOf: (space) => objects.space(space)?.base,
    color: spaceColor,
    patternColor: (color) => {
      const value = objects.colors.get(color);
      return value?.pattern === undefined
        ? undefined
        : { pattern: value.pattern, components: value.components };
    },
    callGuest: objects.callGuest,
  });
  objects.applyPatternColor = patterns.applyColor;
  const stroked = strokedPathImports({
    floats: (address, count) => objects.floats(address, count),
    paths,
    context: (pointer) => objects.context(pointer),
    path: (pointer) => trackedPath(objects, pointer),
    bounds: (...box) => addDeviceBounds(objects, ...box),
  });
  return {
    imports: {
      ...functions.imports,
      ...shadings.imports,
      ...patterns.imports,
      ...stroked,
    },
    tables: [functions.functions, shadings.shadings, patterns.patterns],
    types: [
      [functions.functions, "CGFunction"],
      [shadings.shadings, "CGShading"],
      [patterns.patterns, "CGPattern"],
    ],
  };
}

/** Data consumers, sequential and direct data providers and the geometry dictionaries. */
function dataServices(
  objects: QuartzObjects,
  cpu: GuestMemory,
  memory: Memory,
  urlPath: (url: number) => Promise<string | null>,
): AdditionalServices {
  const consumers = dataConsumerImports({
    ...memory,
    imageIo: objects.objc.imageIo,
    read: (address, size) => cpu.read(address, size),
    write: (address, bytes) => cpu.write(address, bytes),
    readWord: (address) => read32(cpu, address),
    urlPath,
    callGuest: objects.callGuest,
  });
  objects.consumers = consumers.sink;
  const sources = dataSourceImports({
    ...memory,
    read: (address, size) => cpu.read(address, size),
    readWord: (address) => read32(cpu, address),
    add: (provider) => objects.add(provider),
    callGuest: objects.callGuest,
  });
  return {
    imports: {
      ...consumers.imports,
      ...sources,
      ...geometryDictionaryImports({
        imageIo: objects.objc.imageIo,
        write: (address, bytes) => cpu.write(address, bytes),
      }),
    },
    tables: [consumers.consumers],
    types: [[consumers.consumers, "CGDataConsumer"]],
  };
}

/** The later Quartz objects with their own handle tables, and the functions that build them. */
export function additionalServices(
  objects: QuartzObjects,
  cpu: GuestMemory,
  memory: Memory,
  paint: (pointer: number, draw: (canvas: RasterContext) => void) => boolean,
  paths: QuartzTable<Segment[]>,
  urlPath: (url: number) => Promise<string | null>,
): AdditionalServices {
  const parts = [
    drawingServices(objects, cpu, memory, paint, paths),
    dataServices(objects, cpu, memory, urlPath),
  ];
  return {
    imports: parts.reduce<Imports>((all, part) => ({ ...all, ...part.imports }), {}),
    tables: parts.flatMap((part) => part.tables),
    types: parts.flatMap((part) => part.types),
  };
}
