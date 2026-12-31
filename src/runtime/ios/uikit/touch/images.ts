import { floatBits } from "../../abi/scalars";
import { DataField } from "../../foundation/data";
import { drawScrollIndicators } from "../scroll/indicators";
import { uiImages } from "../image/uikit-images";
import { styledRuns } from "../text/styling";
import { createLayerPainters, type PainterHost } from "../layers";
import type { LayerPainters } from "../layers/layer-painters";
import type { TouchContext } from "./context";

type DrawContext = CanvasRenderingContext2D;

function hasHostDrawing(ctx: TouchContext, painters: LayerPainters, pointer: number): boolean {
  const { services } = ctx;
  return !!(
    painters.has(pointer) ||
    ctx.viewPainter?.(pointer) ||
    services.tables.peek()?.has(pointer) ||
    services.textViews.peek()?.has(pointer) ||
    services.pickerViews.peek()?.has(pointer) ||
    services.pageControls.peek()?.has(pointer) ||
    services.segmentedControls.peek()?.has(pointer) ||
    services.switches.peek()?.has(pointer) ||
    services.progressViews.peek()?.has(pointer) ||
    services.valueControls.peek()?.has(pointer) ||
    services.toolbars.peek()?.has(pointer) ||
    services.scrollers.peek()?.views.states.has(pointer)
  );
}

const DRAW_TEXT = "drawTextInRect:";

/** Draws a label, through the app's drawTextInRect: when its class has one. */
async function drawLabel(ctx: TouchContext, pointer: number, canvas: DrawContext): Promise<void> {
  const overridden = typeof ctx.lookup(ctx.read(pointer), DRAW_TEXT) === "number";
  const graphics = ctx.getCoreGraphics();
  if (!overridden || !graphics) {
    ctx.services.textViews.get().draw(pointer, canvas);
    return;
  }
  await graphics.withContext(canvas, () =>
    ctx.send(pointer, DRAW_TEXT, ctx.kit.data(pointer).bounds.map(floatBits)),
  );
}

async function drawHost(
  ctx: TouchContext,
  painters: LayerPainters,
  pointer: number,
  canvas: DrawContext,
): Promise<void> {
  const { services } = ctx;
  if (painters.has(pointer)) {
    await painters.draw(pointer, canvas);
    return;
  }
  const paint = ctx.viewPainter?.(pointer);
  if (paint) {
    await paint(canvas);
    return;
  }
  const tables = services.tables.peek();
  const scrollers = services.scrollers.peek();
  const labels = services.textViews.peek();
  if (tables?.has(pointer)) {
    tables.draw(pointer, canvas);
    if (!scrollers?.views.states.has(pointer)) return;
  }
  if (labels?.has(pointer)) {
    await drawLabel(ctx, pointer, canvas);
    return;
  }
  if (scrollers?.views.states.has(pointer)) {
    drawScrollIndicators(scrollers.views, pointer, canvas);
    return;
  }
  for (const widget of [
    services.pickerViews.peek(),
    services.pageControls.peek(),
    services.segmentedControls.peek(),
    services.switches.peek(),
    services.progressViews.peek(),
    services.valueControls.peek(),
    services.toolbars.peek(),
  ]) {
    if (widget?.has(pointer)) {
      widget.draw(pointer, canvas);
      return;
    }
  }
  labels?.draw(pointer, canvas);
}

function painterHost(ctx: TouchContext): PainterHost {
  return {
    graphics: ctx.getCoreGraphics,
    send: ctx.send,
    elements: ctx.collections.items,
    text: ctx.text,
    now: () => performance.now(),
    lookup: ctx.lookup,
    read: ctx.read,
    data: ctx.kit.data,
  };
}

export function installImages(ctx: TouchContext): void {
  const { services, kit, geo, collections, lookup, read } = ctx;
  const painters = createLayerPainters(
    painterHost(ctx),
    () => services.cellStates.get(),
    () => {
      const text = services.textViews.peek()?.text;
      if (!text) return undefined;
      const { fonts, styles, strings } = text;
      return {
        fonts,
        model: (pointer) => strings.source(pointer),
        runs: (model, defaults) =>
          styledRuns({ read: ctx.read, send: ctx.send }, fonts, styles, model, defaults),
      };
    },
  );
  const images = uiImages({
    hostClass: ctx.hostClass,
    method: ctx.method,
    names: ctx.names,
    alloc: ctx.alloc,
    destroy: ctx.destroy,
    autorelease: ctx.autorelease,
    retain: ctx.retain,
    releaseFromHost: ctx.releaseFromHost,
    text: ctx.text,
    write: ctx.write,
    ipa: ctx.ipa,
    readFile: ctx.readFile,
    dataBytes: (data) => ctx.readBytes(read(data + DataField.Bytes), read(data + DataField.Length)),
    mediaHost: ctx.mediaHost,
    onUIKitFrame: ctx.onUIKitFrame,
    data: kit.data,
    setFrame: kit.setFrame,
    lookup,
    read,
    send: ctx.send,
    getCoreGraphics: ctx.getCoreGraphics,
    diagnostic: ctx.diagnostic,
    convertPoint: geo.convertPoint,
    displayPoint: geo.displayPoint,
    displayBounds: geo.displayBounds,
    clip: geo.clip,
    movieVideo: ctx.movieVideo,
    viewSurface: ctx.viewSurface,
    uiColor: (pointer: number) => services.uiColors.peek()?.rgba(pointer),
    uiPattern: (pointer: number) => services.uiColors.peek()?.patterns.get(pointer),
    glLayer: (pointer: number) => !!lookup(read(pointer), "setDrawableProperties:"),
    elements: collections.items,
    hasHostDrawing: (pointer: number) => hasHostDrawing(ctx, painters, pointer),
    layerDrawing: (pointer: number) => painters.drawing(pointer),
    drawHost: (pointer: number, canvas: DrawContext) => drawHost(ctx, painters, pointer, canvas),
  });
  services.imageViews.set(images);
}
