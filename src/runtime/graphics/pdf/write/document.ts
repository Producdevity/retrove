import type { AffineTransform } from "../../core-graphics/affine";
import type { InstalledFont } from "../../fonts/installed";
import type { PdfObject, PdfReference } from "../file/objects";
import type { BoxName, Rect } from "../file/pages";
import type { Security } from "../file/security";
import { PdfFile } from "./file";
import { array, dictionary, integer, name, numbers, string } from "./objects";
import { matrixOperator } from "./operators";
import { Recording, type RecordingHost } from "./recording";
import { SharedResources } from "./resources";
import { TextWriter } from "./text";
import { textBytes } from "../file/characters";
import { joined } from "../file/join";

const BITS_PER_BYTE = 8;
const LONG_KEY = 16;
const SHORT_KEY = 5;
const ENCRYPTION = { ShortKeys: 1, LongKeys: 2, Revision: 3 } as const;

export type PageBoxes = Readonly<Partial<Record<BoxName, Rect>>> & { readonly MediaBox: Rect };
export interface Encryption {
  readonly security: Security;
  readonly permissions: number;
  readonly keyBytes: number;
}
export interface WriterOptions {
  /** The document information entries besides the dates. */
  readonly info: Readonly<Record<string, PdfObject>>;
  readonly id: Uint8Array;
  readonly encryption: Encryption | undefined;
  readonly installed: (family: string) => InstalledFont | undefined;
}
interface OpenPage {
  readonly boxes: PageBoxes;
  readonly recording: Recording;
  readonly reference: PdfReference;
  readonly links: PdfObject[];
}
/** The corners of a box, as documents store it. */
const corners = ([x, y, width, height]: Rect) => numbers([x, y, x + width, y + height]);
export type LinkTarget = { readonly url: Uint8Array } | { readonly destination: string };

/** A document that is being drawn page by page. */
export class PdfWriter {
  private readonly file = new PdfFile();
  private readonly tree = this.file.reserve();
  private readonly pages: PdfReference[] = [];
  private readonly destinations = new Map<string, PdfObject>();
  private readonly host: RecordingHost;
  private metadata: PdfReference | undefined;
  private page: OpenPage | undefined;

  constructor(private readonly options: WriterOptions) {
    const resources = new SharedResources(this.file);
    this.host = {
      resources,
      text: new TextWriter(resources, options.installed),
      layers: new WeakMap(),
    };
  }
  /** The page being drawn. */
  get current(): { readonly boxes: PageBoxes; readonly recording: Recording } | undefined {
    return this.page;
  }
  beginPage(boxes: PageBoxes): Recording {
    this.endPage();
    const [, , width, height] = boxes.MediaBox;
    const recording = new Recording(this.host, width, height);
    this.page = { boxes, recording, reference: this.file.reserve(), links: [] };
    return recording;
  }
  endPage(): void {
    const { page } = this;
    if (!page) return;
    this.page = undefined;
    const { boxes, recording, reference, links } = page,
      [x, y, , height] = boxes.MediaBox;
    // Canvas pixels count down from the top of the page.
    const flip: AffineTransform = [1, 0, 0, -1, x, y + height];
    const content = joined([textBytes(`${matrixOperator(flip)}\n`), recording.content]);
    this.file.set(
      reference,
      dictionary({
        ...{ Type: name("Page"), Parent: this.tree },
        ...Object.fromEntries(Object.entries(boxes).map(([key, box]) => [key, corners(box)])),
        Resources: this.host.resources.dictionary,
        Contents: this.file.addStream(content),
        Annots: links.length ? array(links) : undefined,
      }),
    );
    this.pages.push(reference);
  }
  /** Makes a rectangle of the page a link; it is in the space of the page's boxes. */
  link(rect: Rect, target: LinkTarget): void {
    if (!this.page) return;
    const action =
      "url" in target
        ? { A: dictionary({ S: name("URI"), URI: string(target.url) }) }
        : { Dest: name(target.destination) };
    this.page.links.push(
      this.file.add(
        dictionary({
          ...{ Type: name("Annot"), Subtype: name("Link") },
          Rect: corners(rect),
          Border: numbers([0, 0, 0]),
          ...action,
        }),
      ),
    );
  }
  /** Names a place on the page that links can lead to. */
  destination(label: string, [x, y]: readonly [number, number]): void {
    if (!this.page) return;
    const { reference } = this.page;
    this.destinations.set(
      label,
      array([reference, name("XYZ"), ...numbers([x, y]).items, { kind: "null" }]),
    );
  }
  addMetadata(bytes: Uint8Array): void {
    this.metadata = this.file.addStream(bytes, { Type: name("Metadata"), Subtype: name("XML") });
  }
  finish(): Uint8Array {
    this.endPage();
    const { file, pages, destinations, options } = this;
    this.host.text.finish();
    this.host.resources.finish();
    file.set(
      this.tree,
      dictionary({ Type: name("Pages"), Kids: array(pages), Count: integer(pages.length) }),
    );
    const root = file.add(
      dictionary({
        ...{ Type: name("Catalog"), Pages: this.tree, Metadata: this.metadata },
        Dests: destinations.size ? dictionary(Object.fromEntries(destinations)) : undefined,
      }),
    );
    const { encryption } = options;
    return file.finish({
      ...{ root, info: file.add(dictionary(options.info)), id: options.id },
      encryption: encryption && {
        security: encryption.security,
        entries: encryptionEntries(encryption),
      },
    });
  }
}
function encryptionEntries({ security, permissions, keyBytes }: Encryption) {
  const { owner, user } = security.entries;
  return dictionary({
    Filter: name("Standard"),
    V: integer(keyBytes > SHORT_KEY ? ENCRYPTION.LongKeys : ENCRYPTION.ShortKeys),
    R: integer(ENCRYPTION.Revision),
    Length: integer(keyBytes * BITS_PER_BYTE),
    O: string(owner),
    U: string(user),
    P: integer(permissions),
  });
}
/** A key length from kCGPDFContextEncryptionKeyLength in bytes; the shortest unless it is valid. */
export const keyLength = (bits: number | undefined): number =>
  bits !== undefined && bits % BITS_PER_BYTE === 0
    ? Math.min(LONG_KEY, Math.max(SHORT_KEY, bits / BITS_PER_BYTE))
    : SHORT_KEY;
