import { floatBits, WORD_BYTES } from "../../ios/abi/scalars";
import { createRaster, drawRasterSurface, type RasterContext } from "./bitmap-context";
import type { Imports } from "./context-calls";
import { floatWords, type QuartzObjects } from "./quartz-objects";
import { QuartzTable, type TableMemory } from "./quartz-table";

const Argument = { First: 0, Second: 1 } as const;
const SIZE_FLOATS = 2;
const RECT_FLOATS = 4;

interface Layer {
  readonly context: number;
  readonly canvas: RasterContext;
  readonly width: number;
  readonly height: number;
}

/** CGLayer: a drawing surface of its own that contexts can stamp repeatedly. */
export function layerImports(
  objects: QuartzObjects,
  memory: TableMemory,
  write: (address: number, value: number) => void,
): { imports: Imports; layers: QuartzTable<Layer> } {
  const layers = new QuartzTable<Layer>(memory, (layer) => objects.release(layer.context));
  const create = (width: number, height: number): number => {
    const columns = Math.ceil(width),
      rows = Math.ceil(height);
    if (!(columns > 0) || !(rows > 0)) return 0;
    const canvas = createRaster(columns, rows);
    canvas.setTransform(1, 0, 0, -1, 0, rows);
    const context = objects.add({
      kind: "context",
      canvas,
      saves: 0,
      antialias: true,
      bounds: null,
    });
    return context ? layers.add({ context, canvas, width, height }) : 0;
  };
  const draw = (
    context: number,
    pointer: number,
    x: number,
    y: number,
    size?: readonly [number, number],
  ) => {
    const layer = layers.get(pointer);
    if (!layer) return;
    const [width, height] = size ?? [layer.width, layer.height];
    objects.paint(context, (canvas) =>
      drawRasterSurface(canvas, layer.canvas.canvas, x, y, width, height),
    );
  };
  const imports: Imports = {
    _CGLayerCreateWithContext: (a) => {
      const [width = 0, height = 0] = floatWords(a, Argument.Second, SIZE_FLOATS);
      return create(width, height);
    },
    _CGLayerRetain: (a) => layers.retain(a(Argument.First)),
    _CGLayerRelease: (a) => layers.release(a(Argument.First)),
    _CGLayerGetContext: (a) => layers.get(a(Argument.First))?.context ?? 0,
    _CGLayerGetSize: (a) => {
      const layer = layers.get(a(Argument.Second)),
        destination = a(Argument.First);
      write(destination, floatBits(layer?.width ?? 0));
      write(destination + WORD_BYTES, floatBits(layer?.height ?? 0));
      return destination;
    },
    _CGContextDrawLayerAtPoint: (a) => {
      const [x = 0, y = 0] = floatWords(a, Argument.Second, SIZE_FLOATS);
      draw(a(Argument.First), a(1 + SIZE_FLOATS), x, y);
    },
    _CGContextDrawLayerInRect: (a) => {
      const [x = 0, y = 0, width = 0, height = 0] = floatWords(a, Argument.Second, RECT_FLOATS);
      draw(a(Argument.First), a(1 + RECT_FLOATS), x, y, [width, height]);
    },
  };
  return { imports, layers };
}
