import {
  applyToPoint,
  applyToRect,
  concat,
  type AffineTransform,
} from "../../graphics/core-graphics/affine";
import { canvasMatrix } from "../../graphics/core-graphics/tracked-path";
import { floatWords } from "../../graphics/core-graphics/quartz-types";
import { storeFloats } from "../../graphics/core-graphics/struct-store";
import { byteText } from "../../graphics/pdf/file/characters";
import type { Rect } from "../../graphics/pdf/file/pages";
import type { LinkTarget } from "../../graphics/pdf/write/document";
import type { GuestArguments } from "../objc/host";
import type { GuestFunctions } from "../objc/runtime-functions";
import { normalized } from "./document-info";
import type { PdfContexts, PdfTarget } from "./pdf-contexts";
import type { PdfRuntime } from "./runtime";

const RECT_FLOATS = 4;
const POINT_FLOATS = 2;
const Create = { Target: 0, MediaBox: 1, Values: 2 } as const;
/** CGPDFContextSetURLForRect(context, url, rect) and its like. */
const Link = { Context: 0, Target: 1, Place: 2 } as const;
/** The UIKit functions leave the context out: (target, rect). */
const Current = { Target: 0, Place: 1 } as const;
const Begin = { Target: 0, Bounds: 1, Values: 5 } as const;
const PageInfo = { Bounds: 0, Values: 4 } as const;
const NO_PLACE = [0, 0, 0, 0];
const utf8 = new TextEncoder();

const rectAt = (args: GuestArguments, first: number) =>
  normalized(floatWords(args, first, RECT_FLOATS));

/** CGPDFContext and the page functions of CGContext. */
export function contextFunctions(runtime: PdfRuntime, contexts: PdfContexts): GuestFunctions {
  const rectIn = (address: number) =>
    address ? normalized(runtime.parts?.objects.floats(address, RECT_FLOATS) ?? []) : undefined;
  const create = (consumer: number, args: GuestArguments): number => {
    const consumers = runtime.parts?.objects.consumers;
    if (!consumers?.has(consumer)) return 0;
    const target: PdfTarget = async (bytes) => {
      await consumers.write(consumer, bytes);
      await consumers.release(consumer);
    };
    const context = contexts.create(
      target,
      rectIn(args(Create.MediaBox)),
      args(Create.Values),
      false,
    );
    if (context) consumers.retain(consumer);
    return context;
  };
  const link = (args: GuestArguments, target: LinkTarget | undefined) => {
    const rect = rectAt(args, Link.Place);
    if (rect && target) contexts.page(args(Link.Context))?.link(rect, target);
  };
  return {
    _CGPDFContextCreate: (args) => create(args(Create.Target), args),
    _CGPDFContextCreateWithURL: async (args) => {
      const { graphics } = runtime,
        consumer = await graphics?.funcs._CGDataConsumerCreateWithURL?.((index) =>
          index ? 0 : args(Create.Target),
        );
      if (typeof consumer !== "number" || !consumer) return 0;
      const context = create(consumer, args);
      await graphics?.release(consumer);
      return context;
    },
    _CGPDFContextClose: (args) => contexts.close(args(0)),
    _CGPDFContextBeginPage: (args) => void contexts.beginPage(args(0), contexts.values(args(1))),
    _CGPDFContextEndPage: (args) => contexts.endPage(args(0)),
    _CGContextBeginPage: (args) => void contexts.beginPage(args(0), new Map(), rectIn(args(1))),
    _CGContextEndPage: (args) => contexts.endPage(args(0)),
    _CGPDFContextAddDocumentMetadata: (args) => {
      const bytes = runtime.parts?.objects.objc.imageIo?.dataBytes(args(1));
      if (bytes) contexts.writer(args(0))?.addMetadata(bytes);
    },
    _CGPDFContextSetURLForRect: async (args) => link(args, await urlTarget(runtime, args(1))),
    _CGPDFContextSetDestinationForRect: (args) => link(args, labelTarget(runtime, args(1))),
    _CGPDFContextAddDestinationAtPoint: (args) => {
      const [x = 0, y = 0] = floatWords(args, Link.Place, POINT_FLOATS),
        target = labelTarget(runtime, args(Link.Target));
      if (target) contexts.page(args(Link.Context))?.destination(target.destination, [x, y]);
    },
  };
}
async function urlTarget(
  runtime: PdfRuntime,
  url: number,
): Promise<{ readonly url: Uint8Array } | undefined> {
  const text = url ? await runtime.urlText(url) : "";
  return text ? { url: utf8.encode(text) } : undefined;
}
function labelTarget(
  runtime: PdfRuntime,
  pointer: number,
): { readonly destination: string } | undefined {
  const text = pointer ? (runtime.parts?.objects.objc.stringText(pointer) ?? "") : "";
  return text ? { destination: byteText(utf8.encode(text)) } : undefined;
}

/** UIGraphicsBeginPDFContextToFile and its family, which draw into the current context. */
export function kitFunctions(runtime: PdfRuntime, contexts: PdfContexts): GuestFunctions {
  const current = () => runtime.parts?.objects.current() ?? 0;
  const begin = (args: GuestArguments, target: PdfTarget): boolean => {
    const context = contexts.create(target, rectAt(args, Begin.Bounds), args(Begin.Values), true);
    if (context) runtime.parts?.objects.push(context);
    return context !== 0;
  };
  /** Page space from the space the guest draws in. */
  const toPage = (): AffineTransform | undefined => {
    const object = runtime.parts?.objects.context(current()),
      bounds = contexts.bounds(current());
    if (!object || !bounds) return undefined;
    const [x, y, , height] = bounds;
    return concat(canvasMatrix(object.canvas), [1, 0, 0, -1, x, y + height]);
  };
  const link = (args: GuestArguments, target: LinkTarget | undefined) => {
    const rect = rectAt(args, Current.Place),
      matrix = toPage();
    if (rect && matrix && target) contexts.page(current())?.link(pageRect(matrix, rect), target);
  };
  return {
    _UIGraphicsBeginPDFContextToFile: (args) => {
      const objc = runtime.parts?.objects.objc,
        path = args(Begin.Target) ? objc?.stringText(args(Begin.Target)) : "",
        host = objc?.imageIo;
      return Number(
        Boolean(path) && begin(args, async (bytes) => host?.writeFile(path ?? "", bytes)),
      );
    },
    _UIGraphicsBeginPDFContextToData: (args) => {
      const host = runtime.parts?.objects.objc.imageIo,
        data = args(Begin.Target);
      if (!host?.dataBytes(data)) return;
      host.retain(data);
      begin(args, async (bytes) => {
        host.appendData(data, bytes);
        await host.release(data);
      });
    },
    _UIGraphicsBeginPDFPage: () => void contexts.beginPage(current(), new Map()),
    _UIGraphicsBeginPDFPageWithInfo: (args) =>
      void contexts.beginPage(
        current(),
        contexts.values(args(PageInfo.Values)),
        rectAt(args, PageInfo.Bounds),
      ),
    _UIGraphicsEndPDFContext: async () => {
      const objects = runtime.parts?.objects,
        context = current();
      if (!objects || !contexts.bounds(context)) return;
      objects.pop();
      await objects.release(context);
    },
    _UIGraphicsGetPDFContextBounds: (args) =>
      storeFloats(runtime.host.core.guest.cpu, args(0), contexts.bounds(current()) ?? NO_PLACE),
    _UIGraphicsSetPDFContextURLForRect: async (args) =>
      link(args, await urlTarget(runtime, args(Current.Target))),
    _UIGraphicsSetPDFContextDestinationForRect: (args) =>
      link(args, labelTarget(runtime, args(Current.Target))),
    _UIGraphicsAddPDFContextDestinationAtPoint: (args) => {
      const [x = 0, y = 0] = floatWords(args, Current.Place, POINT_FLOATS),
        matrix = toPage(),
        target = labelTarget(runtime, args(Current.Target));
      if (matrix && target)
        contexts.page(current())?.destination(target.destination, applyToPoint(matrix, x, y));
    },
  };
}
const pageRect = (matrix: AffineTransform, rect: Rect): Rect => applyToRect(matrix, rect);
