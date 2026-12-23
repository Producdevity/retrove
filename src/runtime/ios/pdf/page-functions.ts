import { preparePage } from "../../graphics/pdf/draw/page";
import { BOXES, type PdfPage, type Rect } from "../../graphics/pdf/file/pages";
import { floatWords } from "../../graphics/core-graphics/quartz-types";
import { storeFloats } from "../../graphics/core-graphics/struct-store";
import { quartzTypeId } from "../abi/type-ids";
import type { GuestArguments } from "../objc/host";
import type { GuestFunctions } from "../objc/runtime-functions";
import type { PdfRuntime } from "./runtime";

const LOW_BYTE = 0xff;
const RECT_FLOATS = 4;
const EMPTY: Rect = [0, 0, 0, 0];
const IDENTITY = [1, 0, 0, 1, 0, 0] as const;
const BoxArgument = { Destination: 0, Page: 1, Box: 2 } as const;
/** CGPDFPageGetDrawingTransform(page, box, rect, rotate, preserveAspectRatio) after its result. */
const Transform = { Destination: 0, Page: 1, Box: 2, Rect: 3, Rotation: 7, Aspect: 8 } as const;

/** CGPDFPage and drawing one. */
export function pageFunctions(runtime: PdfRuntime): GuestFunctions {
  const { documents, pages, host } = runtime,
    { guest } = host.core;
  const readPage =
    <T>(use: (page: PdfPage, args: GuestArguments) => T, missing: T) =>
    (args: GuestArguments): T => {
      const entry = pages.get(args(0));
      return entry ? use(entry.page, args) : missing;
    };
  return {
    _CGPDFPageRetain: (args) => pages.retain(args(0)),
    _CGPDFPageRelease: (args) => pages.release(args(0)),
    _CGPDFPageGetTypeID: () => quartzTypeId("CGPDFPage"),
    _CGPDFPageGetDocument: (args) => pages.get(args(0))?.document ?? 0,
    _CGPDFPageGetPageNumber: readPage((page) => page.number, 0),
    _CGPDFPageGetRotationAngle: readPage((page) => page.rotation, 0),
    _CGPDFPageGetDictionary: (args) => {
      const entry = pages.get(args(0)),
        open = entry && documents.get(entry.document);
      return entry && open ? open.owner.pointer(entry.page.dictionary) : 0;
    },
    _CGPDFPageGetBoxRect: (args) => {
      const page = pages.get(args(BoxArgument.Page))?.page,
        name = BOXES[args(BoxArgument.Box)];
      return storeFloats(
        guest.cpu,
        args(BoxArgument.Destination),
        page && name ? page.box(name) : EMPTY,
      );
    },
    _CGPDFPageGetDrawingTransform: (args) => {
      const page = pages.get(args(Transform.Page))?.page,
        name = BOXES[args(Transform.Box)];
      const [x = 0, y = 0, width = 0, height = 0] = floatWords(args, Transform.Rect, RECT_FLOATS);
      const transform =
        page && name
          ? page.drawingTransform(
              name,
              [x, y, width, height],
              args(Transform.Rotation) | 0,
              Boolean(args(Transform.Aspect) & LOW_BYTE),
            )
          : IDENTITY;
      return storeFloats(guest.cpu, args(Transform.Destination), transform);
    },
    _CGContextDrawPDFPage: async (args) => {
      const { graphics } = runtime,
        context = args(0),
        entry = pages.get(args(1)),
        open = entry && documents.get(entry.document);
      if (!graphics || !entry || !open) return;
      pages.retain(args(1));
      try {
        const draw = await preparePage(open.scene, entry.page);
        graphics.paint(context, draw);
      } finally {
        const object = graphics.parts.objects.context(context);
        if (object) {
          object.path = [];
          object.bounds = null;
        }
        await pages.release(args(1));
      }
    },
  };
}
