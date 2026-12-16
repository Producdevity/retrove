import { read32, write32, type GuestMemory, type Heap } from "../../../memory/guest-memory";
import { WORD_BYTES } from "../../abi/scalars";
import type { CallGuest } from "../../libc/system/types";
import type { GuestArguments } from "../../objc/host";
import { xmlEvents } from "./dom";
import type { XMLBackend } from "./host";
import { XMLError, XMLLimit, XMLParseFailure, type XMLEvent, type XMLName } from "./types";

/** Callback positions in xmlSAXHandler, in words. */
type ParserHeap = Pick<Heap, "alloc" | "free" | "string" | "zero">;
const Sax = {
  StartDocument: 12,
  EndDocument: 13,
  StartElement: 14,
  EndElement: 15,
  Characters: 17,
  Instruction: 19,
  Comment: 20,
  Error: 22,
  CDATA: 25,
  Initialized: 27,
  StartElementNs: 29,
  EndElementNs: 30,
} as const;
/** XML_SAX2_MAGIC marks a handler table whose namespace callbacks are valid. */
const SAX2_MAGIC = 0xdeedbeaf;
/** The first xmlParserCtxt fields; the rest stays zero. */
const Context = { Sax: 0, UserData: 4, WellFormed: 12, Bytes: 512 } as const;
const Create = { Sax: 0, User: 1, Chunk: 2, Size: 3 } as const;
const Chunk = { Context: 0, Bytes: 1, Size: 2, Terminate: 3 } as const;
/** Local name, prefix, URI, value start and value end. */
const ATTRIBUTE_WORDS = 5;

interface PushParser {
  readonly sax: number;
  readonly user: number;
  readonly names: Map<string, number>;
  chunks: Uint8Array[];
  length: number;
  finished: boolean;
}
type Scope = { readonly prefix: string; readonly uri: string };
type Callback = (index: number, args: readonly number[]) => Promise<void>;

const XML_NAMESPACE = "http://www.w3.org/XML/1998/namespace";
const encoder = new TextEncoder();

function splitName(qualified: string): { prefix: string; local: string } {
  const colon = qualified.indexOf(":");
  return colon < 0
    ? { prefix: "", local: qualified }
    : { prefix: qualified.slice(0, colon), local: qualified.slice(colon + 1) };
}

/** Delivers one document's events to a guest SAX handler. */
class SaxDelivery {
  private readonly scopes: Scope[] = [{ prefix: "xml", uri: XML_NAMESPACE }];
  private declared: Scope[] = [];
  private readonly temporary: number[] = [];
  constructor(
    private readonly cpu: GuestMemory,
    private readonly heap: Pick<Heap, "alloc" | "free" | "string">,
    private readonly parser: PushParser,
    private readonly callback: Callback,
  ) {}

  async deliver(event: XMLEvent): Promise<void> {
    try {
      await this.send(event);
    } finally {
      for (const pointer of this.temporary.splice(0)) this.heap.free(pointer);
    }
  }
  private async send(event: XMLEvent): Promise<void> {
    switch (event.kind) {
      case "namespaceStart":
        this.declared.push({ prefix: event.prefix, uri: event.uri });
        this.scopes.push({ prefix: event.prefix, uri: event.uri });
        return;
      case "namespaceEnd":
        this.scopes.pop();
        return;
      case "start":
        return this.start(event.element, event.attributes);
      case "end":
        return this.end(event.element);
      case "text":
        return this.characters(Sax.Characters, event.value);
      case "cdata":
        return this.characters(this.has(Sax.CDATA) ? Sax.CDATA : Sax.Characters, event.value);
      case "comment":
        return this.callback(Sax.Comment, [this.text(event.value)]);
      case "instruction":
        return this.callback(Sax.Instruction, [
          this.name(event.target),
          event.data ? this.text(event.data) : 0,
        ]);
    }
  }
  private has(index: number): boolean {
    return read32(this.cpu, this.parser.sax + index * WORD_BYTES) !== 0;
  }
  private get namespaces(): boolean {
    return (
      read32(this.cpu, this.parser.sax + Sax.Initialized * WORD_BYTES) === SAX2_MAGIC &&
      (this.has(Sax.StartElementNs) || this.has(Sax.EndElementNs))
    );
  }
  /** Names live as long as the parser, like libxml2's dictionary strings. */
  private name(value: string): number {
    let pointer = this.parser.names.get(value);
    if (pointer === undefined) {
      pointer = this.heap.string(value);
      this.parser.names.set(value, pointer);
    }
    return pointer;
  }
  private optionalName(value: string | null): number {
    return value ? this.name(value) : 0;
  }
  private text(value: string): number {
    const pointer = this.heap.string(value);
    this.temporary.push(pointer);
    return pointer;
  }
  private words(values: readonly number[]): number {
    if (!values.length) return 0;
    const pointer = this.heap.alloc(values.length * WORD_BYTES);
    this.temporary.push(pointer);
    values.forEach((value, index) => write32(this.cpu, pointer + index * WORD_BYTES, value));
    return pointer;
  }
  private uri(prefix: string): string {
    return this.scopes.findLast((scope) => scope.prefix === prefix)?.uri ?? "";
  }
  private characters(index: number, value: string): Promise<void> {
    return this.callback(index, [this.text(value), encoder.encode(value).length]);
  }
  private start(element: XMLName, attributes: Readonly<Record<string, string>>): Promise<void> {
    const declared = this.declared,
      entries = Object.entries(attributes);
    this.declared = [];
    const qualified = element.qualified ?? element.name;
    if (!this.namespaces) {
      const all = [
        ...declared.map(({ prefix, uri }) => [prefix ? `xmlns:${prefix}` : "xmlns", uri] as const),
        ...entries,
      ].flatMap(([key, value]) => [this.name(key), this.text(value)]);
      return this.callback(Sax.StartElement, [
        this.name(qualified),
        all.length ? this.words([...all, 0]) : 0,
      ]);
    }
    const values = entries.flatMap(([key, value]) => {
      const { prefix, local } = splitName(key),
        start = this.text(value);
      return [
        this.name(local),
        this.optionalName(prefix),
        prefix ? this.optionalName(this.uri(prefix)) : 0,
        start,
        start + encoder.encode(value).length,
      ];
    });
    return this.callback(Sax.StartElementNs, [
      ...this.elementName(element),
      declared.length,
      this.words(
        declared.flatMap(({ prefix, uri }) => [this.optionalName(prefix), this.name(uri)]),
      ),
      values.length / ATTRIBUTE_WORDS,
      0,
      this.words(values),
    ]);
  }
  private end(element: XMLName): Promise<void> {
    return this.namespaces
      ? this.callback(Sax.EndElementNs, this.elementName(element))
      : this.callback(Sax.EndElement, [this.name(element.qualified ?? element.name)]);
  }
  private elementName(element: XMLName): readonly number[] {
    const { prefix } = splitName(element.qualified ?? element.name);
    return [
      this.name(element.name),
      this.optionalName(prefix),
      this.optionalName(element.namespace),
    ];
  }
}

/** Parses the collected document, calls the SAX handlers and returns the libxml2 error code. */
async function finish(
  cpu: GuestMemory,
  heap: ParserHeap,
  callGuest: CallGuest,
  backend: XMLBackend,
  parser: PushParser,
): Promise<number> {
  const callback: Callback = async (index, args) => {
    const implementation = read32(cpu, parser.sax + index * WORD_BYTES);
    if (implementation) await callGuest(implementation, [parser.user, ...args]);
  };
  const bytes = new Uint8Array(parser.length);
  let offset = 0;
  for (const chunk of parser.chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  parser.chunks = [];
  const delivery = new SaxDelivery(cpu, heap, parser, callback);
  let started = false;
  try {
    const settings = { namespaces: true, prefixes: true, externalEntities: false };
    for (const event of backend(bytes, settings)) {
      if (!started) await callback(Sax.StartDocument, []);
      started = true;
      await delivery.deliver(event);
    }
    await callback(Sax.EndDocument, []);
    return 0;
  } catch (error) {
    if (!(error instanceof XMLParseFailure)) throw error;
    const format = heap.string("%s"),
      message = heap.string(error.message);
    await callback(Sax.Error, [format, message]);
    heap.free(format);
    heap.free(message);
    return error.code;
  }
}

/**
 * libxml2's push parser. Chunks are kept until the terminating call, so a malformed document
 * reports its error without any earlier element callbacks.
 */
export function pushParserImports(
  cpu: GuestMemory,
  heap: ParserHeap,
  callGuest: CallGuest,
  backend: XMLBackend = xmlEvents,
): Record<string, (a: GuestArguments) => number | void | Promise<number>> {
  const parsers = new Map<number, PushParser>();
  const append = (parser: PushParser, pointer: number, size: number): boolean => {
    if (!pointer || size <= 0) return true;
    parser.length += size;
    if (parser.length > XMLLimit.Bytes) return false;
    parser.chunks.push(cpu.read(pointer, size).slice());
    return true;
  };
  return {
    _xmlCreatePushParserCtxt: (a) => {
      const sax = a(Create.Sax);
      if (!sax) return 0;
      const context = heap.zero(Context.Bytes),
        user = a(Create.User) || context;
      write32(cpu, context + Context.Sax, sax);
      write32(cpu, context + Context.UserData, user);
      write32(cpu, context + Context.WellFormed, 1);
      const parser: PushParser = {
        sax,
        user,
        names: new Map(),
        chunks: [],
        length: 0,
        finished: false,
      };
      append(parser, a(Create.Chunk), a(Create.Size) | 0);
      parsers.set(context, parser);
      return context;
    },
    _xmlParseChunk: async (a) => {
      const context = a(Chunk.Context),
        parser = parsers.get(context);
      if (!parser || parser.finished) return XMLError.Internal;
      const fits = append(parser, a(Chunk.Bytes), a(Chunk.Size) | 0);
      if (fits && !a(Chunk.Terminate)) return 0;
      parser.finished = true;
      const code = fits ? await finish(cpu, heap, callGuest, backend, parser) : XMLError.Internal;
      if (code) write32(cpu, context + Context.WellFormed, 0);
      return code;
    },
    _xmlFreeParserCtxt: (a) => {
      const parser = parsers.get(a(0));
      if (!parser) return;
      parsers.delete(a(0));
      for (const pointer of parser.names.values()) heap.free(pointer);
      heap.free(a(0));
    },
  };
}
