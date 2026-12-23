import type { Imports } from "./context-calls";
import { bitmapImageMetadata, bitmapImports } from "./bitmap-imports";
import { colorImports } from "./colors/bindings";
import { colorSpaceImports } from "./color-space";
import { contextCallImports, setAntialias } from "./context-calls";
import { clipMaskImports } from "./clip-mask";
import { clipImports } from "./context-clip";
import { componentColor, contextDrawingImports } from "./context-drawing";
import { contextEffectImports } from "./context-effects";
import { addDeviceBounds, drawPath } from "./context-raster";
import { drawingStateImports } from "./drawing-state";
import { imageMetadataImports } from "./image-metadata";
import { objectImports } from "./object-imports";
import { pathImports } from "./path-imports";
import { quartzPixels } from "./quartz-images";
import { contextObject, type QuartzObjects } from "./quartz-objects";
import { trackedPath } from "./tracked-path";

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
    ...drawingStateImports({
      context,
      rgba: (pointer) => objects.colors.rgba(pointer),
      pattern: (pointer, color, stroke) => objects.applyPatternColor?.(pointer, color, stroke),
    }),
    ...colorSpaceImports({
      components: spaceComponents,
      model: (pointer) => objects.space(pointer)?.model,
    }),
    ...clipImports(objects),
    ...clipMaskImports(objects),
    ...contextDrawingImports({
      context,
      path: (pointer) => trackedPath(objects, pointer),
      bounds,
      draw,
      floats: (pointer, count) => objects.floats(pointer, count),
      spaceComponents,
      spaceConversion: (pointer) => objects.space(pointer)?.toRgba,
      spaceChanged: (pointer, stroke, space) => {
        const object = objects.context(pointer);
        if (!object) return;
        if (stroke) object.strokeSpace = space;
        else object.fillSpace = space;
      },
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
    components: (pointer) => {
      const { components, model } = objects.space(pointer) ?? {};
      return model === "indexed" || model === "lab" ? undefined : components;
    },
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

export function objectCallImports(objects: QuartzObjects): Imports {
  return {
    ...drawingImports(objects),
    ...bitmapHostImports(objects),
    ...objectImports(objects),
    ...imageMetadataImports({ image: objects.image.bind(objects) }),
    ...contextCallImports(objects),
  };
}
