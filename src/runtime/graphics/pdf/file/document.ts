import { findLastText, findText } from "./characters";
import { streamData, type StreamData } from "./filters";
import {
  Fields,
  fieldsOf,
  NULL,
  type PdfDictionary,
  type PdfObject,
  type PdfStream,
  type Resolver,
} from "./objects";
import { PdfParser } from "./parser";
import { collectPages, type PdfPage } from "./pages";
import { ALL_PERMISSIONS, Security } from "./security";
import {
  crossReferenceStart,
  headerVersion,
  indirectObject,
  readCrossReferences,
  rebuildCrossReferences,
  type CrossReferences,
} from "./xref";

/** References that lead to references, at most. */
const MAX_HOPS = 16;
const MARKER = "%PDF-";

/** A PDF file: its objects by number, and its pages. */
export class PdfDocument implements Resolver {
  private readonly objects = new Map<number, PdfObject>();
  private readonly opening = new Set<number>();
  private readonly packed = new Map<number, PdfObject[] | undefined>();
  private readonly contents = new WeakMap<PdfStream, StreamData>();
  private references: CrossReferences;
  private rebuilt = false;
  private security: Security | undefined;
  private listed: readonly PdfPage[] | undefined;

  private constructor(private readonly bytes: Uint8Array) {
    this.references = this.crossReferences() ?? this.rebuild();
  }
  /** The document in `bytes`, or undefined when no page tree can be found in them. */
  static open(bytes: Uint8Array): PdfDocument | undefined {
    const start = findText(bytes, MARKER);
    if (start < 0) return undefined;
    const document = new PdfDocument(bytes.subarray(start));
    document.secure();
    if (!document.hasPages && !document.rebuilt) {
      document.references = document.rebuild();
      document.forget();
      document.secure();
    }
    return document.hasPages || document.encrypted ? document : undefined;
  }

  private crossReferences(): CrossReferences | undefined {
    const start = crossReferenceStart(this.bytes, findLastText(this.bytes, "startxref"));
    return start === undefined ? undefined : readCrossReferences(this.bytes, start);
  }
  private rebuild(): CrossReferences {
    this.rebuilt = true;
    return rebuildCrossReferences(this.bytes);
  }
  private forget(): void {
    this.objects.clear();
    this.packed.clear();
    this.listed = undefined;
  }
  private secure(): void {
    this.security = undefined;
    const encrypt = this.trailer.fields("Encrypt");
    if (!encrypt) return;
    this.security = Security.read(encrypt, this.identifier);
    // Strings read so far, such as the ones of /Encrypt itself, were never decrypted.
    this.forget();
  }
  private get identifier(): Uint8Array {
    const first = this.trailer.array("ID")?.[0];
    return first?.kind === "string" ? first.bytes : new Uint8Array(0);
  }
  private get hasPages(): boolean {
    return this.catalog?.fields("Pages") !== undefined;
  }

  get trailer(): Fields {
    return new Fields(this, this.references.trailer);
  }
  get catalog(): Fields | undefined {
    return this.trailer.fields("Root");
  }
  get version(): readonly [number, number] {
    const named = /^(\d+)\.(\d+)$/u.exec(this.catalog?.name("Version") ?? "");
    const [major, minor] = headerVersion(this.bytes);
    if (!named) return [major, minor];
    const [, laterMajor, laterMinor] = named.map(Number);
    return [laterMajor ?? major, laterMinor ?? minor];
  }
  get encrypted(): boolean {
    return this.security !== undefined;
  }
  get unlocked(): boolean {
    return this.security?.unlocked ?? true;
  }
  unlock(password: Uint8Array): boolean {
    if (!this.security) return true;
    if (this.security.unlocked) return true;
    const unlocked = this.security.unlock(password);
    if (unlocked) this.forget();
    return unlocked;
  }
  allows(permission: number): boolean {
    return this.security ? this.security.allows(permission) : Boolean(ALL_PERMISSIONS & permission);
  }
  /** The pages in reading order; none while the document is locked. */
  get pages(): readonly PdfPage[] {
    if (!this.unlocked) return [];
    return (this.listed ??= collectPages(this));
  }

  resolve(object: PdfObject | undefined): PdfObject {
    let found = object ?? NULL;
    for (let hop = 0; found.kind === "reference"; hop++)
      found = hop < MAX_HOPS ? this.load(found.number) : NULL;
    return found;
  }
  /** The decoded bytes of a stream; undefined when a filter is not supported. */
  data(stream: PdfStream): StreamData | undefined {
    const known = this.contents.get(stream);
    if (known) return known;
    const data = streamData(this, stream);
    if (data) this.contents.set(stream, data);
    return data;
  }

  private load(number: number): PdfObject {
    const known = this.objects.get(number);
    if (known) return known;
    if (this.opening.has(number)) return NULL;
    this.opening.add(number);
    try {
      const object = this.read(number);
      this.objects.set(number, object);
      return object;
    } finally {
      this.opening.delete(number);
    }
  }
  private read(number: number): PdfObject {
    const entry = this.references.entries.get(number);
    if (entry?.kind === "packed") return this.unpack(entry.stream)?.[entry.index] ?? NULL;
    if (entry?.kind !== "offset") return NULL;
    const found = indirectObject(this.bytes, entry.offset, this);
    if (found?.number === number) return this.decrypted(found.object, number, found.generation);
    if (this.rebuilt) return NULL;
    // The offsets are wrong, so nothing the table says can be trusted.
    const { trailer } = this.references;
    this.references = { entries: this.rebuild().entries, trailer };
    return this.read(number);
  }
  private unpack(number: number): PdfObject[] | undefined {
    if (this.packed.has(number)) return this.packed.get(number);
    this.packed.set(number, undefined);
    const stream = this.load(number),
      data = stream.kind === "stream" ? this.data(stream)?.bytes : undefined;
    if (stream.kind !== "stream" || !data) return undefined;
    const fields = new Fields(this, stream.dictionary),
      first = fields.number("First") ?? 0,
      header = new PdfParser(data, 0, false),
      objects: PdfObject[] = [];
    for (let index = 0; index < (fields.number("N") ?? 0); index++) {
      const id = header.next(),
        offset = header.next();
      if (id?.kind !== "integer" || offset?.kind !== "integer") break;
      objects.push(new PdfParser(data, first + offset.value).object());
    }
    this.packed.set(number, objects);
    return objects;
  }
  private decrypted(object: PdfObject, number: number, generation: number): PdfObject {
    const { security } = this;
    if (!security?.unlocked) return object;
    const dictionary = (value: PdfDictionary): PdfDictionary => ({
      kind: "dictionary",
      entries: new Map([...value.entries].map(([key, item]) => [key, convert(item)])),
    });
    const convert = (value: PdfObject): PdfObject => {
      switch (value.kind) {
        case "string":
          return {
            kind: "string",
            bytes: security.decrypt(number, generation, value.bytes, "strings"),
          };
        case "array":
          return { kind: "array", items: value.items.map(convert) };
        case "dictionary":
          return dictionary(value);
        case "stream": {
          const plain = fieldsOf(this, value)?.name("Type") === "XRef";
          return {
            kind: "stream",
            dictionary: dictionary(value.dictionary),
            raw: plain ? value.raw : security.decrypt(number, generation, value.raw, "streams"),
          };
        }
        default:
          return value;
      }
    };
    return convert(object);
  }
}
