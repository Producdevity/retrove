import type { RasterImage } from "../../graphics/core-graphics/bitmap-context";
import type { CoreGraphics, QuartzParts } from "../../graphics/core-graphics/coregraphics";
import { decodeImageFile } from "../../graphics/core-graphics/encoded-images";
import { QuartzTable, type TableMemory } from "../../graphics/core-graphics/quartz-table";
import { systemFace } from "../../graphics/core-text/faces";
import { Scene } from "../../graphics/pdf/draw/scene";
import { byteText } from "../../graphics/pdf/file/characters";
import type { PdfDocument } from "../../graphics/pdf/file/document";
import type { FontLook } from "../../graphics/pdf/fonts/font";
import type { FrameworkHost } from "../frameworks/framework";
import { Handles, Owner } from "./handles";
import { PageTable } from "./page-table";

export interface PdfMemory {
  word(address: number, value: number): void;
  write(address: number, bytes: Uint8Array): void;
}
export interface OpenDocument {
  readonly document: PdfDocument;
  readonly owner: Owner;
  readonly scene: Scene;
  /** The borrowed page pointers handed out so far, by page number. */
  readonly pages: Map<number, number>;
}
const decode = async (bytes: Uint8Array): Promise<RasterImage | undefined> => {
  try {
    return await decodeImageFile(bytes);
  } catch {
    return undefined;
  }
};
/** The closest face of the system for a font that is not in the document. */
export function systemFont(look: FontLook, size: number): string {
  const styles = [look.bold ? "Bold" : "", look.italic ? "Italic" : ""].join("");
  const slanted = styles.replace("Italic", "Oblique");
  const named = look.fixed
    ? `Courier${slanted && `-${slanted}`}`
    : look.serif
      ? `TimesNewRomanPS${styles && `-${styles}`}MT`
      : `Helvetica${slanted && `-${slanted}`}`;
  const face = systemFace(look.name.replace(",", "-")) ?? systemFace(named);
  return face?.css(size) ?? `${size}px sans-serif`;
}

/** What the PDF functions share: the open documents, their pages and the guest's memory. */
export class PdfRuntime {
  readonly handles: Handles;
  readonly documents: QuartzTable<OpenDocument>;
  readonly pages: PageTable;
  readonly memory: PdfMemory;
  readonly tables: TableMemory;
  private attached: CoreGraphics | undefined;

  constructor(readonly host: FrameworkHost) {
    const { guest, memory } = host.core;
    this.tables = {
      allocate: (size) => guest.heap.zero(size),
      free: (pointer) => guest.heap.free(pointer),
    };
    this.memory = { word: memory.write, write: memory.writeBytes };
    this.handles = new Handles({ ...this.tables, write: memory.writeBytes });
    this.documents = new QuartzTable<OpenDocument>(this.tables, ({ owner, pages }) => {
      for (const pointer of pages.values()) this.pages.remove(pointer);
      owner.close();
    });
    this.pages = new PageTable(this.tables, this.documents);
  }
  /** Core Graphics, which knows documents and pages from the first use on. */
  get graphics(): CoreGraphics | undefined {
    const { coreGraphics } = this.host.core.ownership;
    if (coreGraphics && coreGraphics !== this.attached) {
      this.attached = coreGraphics;
      coreGraphics.parts.addTable(this.documents, "CGPDFDocument");
      coreGraphics.parts.addTable(this.pages, "CGPDFPage");
    }
    return coreGraphics;
  }
  get parts(): QuartzParts | undefined {
    return this.graphics?.parts;
  }
  open(document: PdfDocument | undefined): number {
    if (!document || !this.graphics) return 0;
    return this.documents.add({
      document,
      owner: new Owner(this.handles, document),
      scene: new Scene(document, decode, systemFont),
      pages: new Map(),
    });
  }
  /** An owned string, date, data or dictionary. */
  create(value: unknown): number {
    return this.parts?.objects.objc.imageIo?.create(value) ?? 0;
  }
  /** A C string with one character for each byte, as names in documents are. */
  readonly text = (address: number): string =>
    byteText(this.host.core.memory.cStringBytes(address));
  /** The whole address of an NSURL. */
  async urlText(url: number): Promise<string> {
    const { service } = this.host;
    return service.text(Number(await service.send(url, "absoluteString")));
  }
  callGuest(target: number, args: number[]): Promise<unknown> {
    return this.host.core.guest.callGuest(target, args);
  }
}
