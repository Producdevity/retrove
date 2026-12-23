import { encodeText, StringEncoding } from "../foundation/text/encoding";
import type { FrameworkExports, FrameworkHost } from "../frameworks/framework";
import { Argument, type GuestArguments, type HostMethod } from "../objc/host";
import { AttributedText } from "../uikit/text/attributed-model";
import { DOCUMENTS_CLASS } from "../uikit/text/documents";
import { DOCUMENT_STRINGS, DocumentKey, DocumentType } from "./constants";
import { readHtml } from "./html-reader";
import { writeHtml } from "./html-writer";
import type { RichDocument } from "./model";
import { DocumentObjects } from "./objects";
import { byteText, decodeHtml, decodePlain, guessType } from "./plain-text";
import { isRtf, readRtf } from "./rtf-reader";
import { writeRtf } from "./rtf-writer";

const COCOA_ERRORS = "NSCocoaErrorDomain";
const DocumentError = {
  Corrupt: 259,
  ReadEncoding: 261,
  WriteEncoding: 517,
  ReadType: 65_806,
  WriteType: 66_062,
} as const;
class DocumentFailure extends Error {
  constructor(readonly code: number) {
    super(`Text document error ${code}`);
  }
}
interface ReadDocument {
  readonly type: string;
  readonly encoding?: number;
  /** Plain text has no formats of its own. */
  readonly content: string | RichDocument;
}
function parse(bytes: Uint8Array, type: string, encoding: number): ReadDocument {
  switch (type) {
    case DocumentType.Plain: {
      const plain = decodePlain(bytes, encoding);
      if (!plain) throw new DocumentFailure(DocumentError.ReadEncoding);
      return { type, encoding: plain.encoding, content: plain.text };
    }
    case DocumentType.Html: {
      const html = decodeHtml(bytes, encoding);
      if (!html) throw new DocumentFailure(DocumentError.ReadEncoding);
      return { type, encoding: html.encoding, content: readHtml(html.text) };
    }
    case DocumentType.Rtf: {
      const source = byteText(bytes);
      if (!isRtf(source)) throw new DocumentFailure(DocumentError.Corrupt);
      return { type, content: readRtf(source) };
    }
    default:
      throw new DocumentFailure(DocumentError.ReadType);
  }
}

/** Reading and writing attributed strings as plain text, HTML and RTF. */
class Documents {
  readonly #objects: DocumentObjects;
  constructor(private readonly host: FrameworkHost) {
    this.#objects = new DocumentObjects(host);
  }
  get #strings() {
    return this.host.foundation.input.text.strings;
  }
  #bytes = async (data: number): Promise<Uint8Array> => {
    const length = await this.#objects.send(data, "length");
    return this.host.core.memory.bytes(await this.#objects.send(data, "bytes"), length);
  };
  /** Runs `task`; a document that cannot be read or written becomes an NSError. */
  async #reporting(output: number, task: () => Promise<number>): Promise<number> {
    try {
      return await task();
    } catch (error) {
      if (!(error instanceof DocumentFailure)) throw error;
      const { core, service } = this.host;
      if (output) core.memory.write(output, service.error(error.code, COCOA_ERRORS));
      return 0;
    }
  }
  async #options(dictionary: number) {
    const { service } = this.host;
    const get = (key: string) =>
      this.#objects.send(dictionary, "objectForKey:", service.string(key));
    const type = await get(DocumentKey.Type);
    return {
      type: type ? service.text(type) : "",
      encoding: await this.#objects.send(await get(DocumentKey.Encoding), "unsignedIntValue"),
      defaults: await get(DocumentKey.Defaults),
    };
  }

  /** The attributed text in an NSData, whose document attributes go to `output`. */
  async #read(data: number, name: string, options: number, output: number) {
    if (!data) throw new DocumentFailure(DocumentError.Corrupt);
    const bytes = await this.#bytes(data),
      { type, encoding, defaults } = await this.#options(options),
      { tools } = this.#strings;
    const found = parse(bytes, type || guessType(bytes, name), encoding >>> 0),
      base = await tools.readAttributes(defaults);
    if (output) {
      const { service, core } = this.host;
      const attributes = new Map([[DocumentKey.Type, service.string(found.type)]] as [
        string,
        number,
      ][]);
      if (found.encoding)
        attributes.set(
          DocumentKey.Encoding,
          await this.#objects.number("UnsignedInt", found.encoding),
        );
      core.memory.write(output, await tools.dictionary(attributes));
    }
    if (typeof found.content !== "string") return this.#objects.text(found.content, base);
    const plain = new AttributedText({ retain: (pointer) => pointer });
    plain.assign(found.content, base);
    return plain;
  }
  /** The NSData of a file URL and the name of its file. */
  async #file(url: number, output: number): Promise<readonly [number, string]> {
    const { service } = this.host;
    const data = await this.#objects.send(
      service.classNamed("NSData"),
      "dataWithContentsOfURL:options:error:",
      ...[url, 0, output],
    );
    const name = await this.#objects.send(url, "lastPathComponent");
    return [data, name ? service.text(name) : ""];
  }
  #reader(
    fromFile: boolean,
    finish: (self: number, text: AttributedText | undefined) => Promise<number>,
  ): HostMethod {
    return async (self, args) => {
      const [source, options, attributes, output] = [
        args(Argument.First),
        args(Argument.Second),
        args(Argument.Third),
        args(Argument.Fourth),
      ];
      let text: AttributedText | undefined;
      await this.#reporting(output, async () => {
        const [data, name] = fromFile ? await this.#file(source, output) : [source, ""];
        // The reader of the file has reported what went wrong.
        if (data || !fromFile) text = await this.#read(data, name, options, attributes);
        return 1;
      });
      return finish(self, text);
    };
  }
  #initialize = async (self: number, text: AttributedText | undefined): Promise<number> => {
    if (!text) {
      await this.host.service.release(self);
      return 0;
    }
    const model = this.#strings.tools.get(self);
    text.copyInto(model, 0, text.length);
    return self;
  };
  #replace = async (self: number, text: AttributedText | undefined): Promise<number> => {
    if (!text) return 0;
    await this.#objects.send(self, "setAttributedString:", this.#strings.create(text));
    return 1;
  };

  /** An autoreleased NSData with a range of a string. */
  async #write(self: number, args: GuestArguments): Promise<number> {
    const { service, core } = this.host,
      { tools } = this.#strings,
      start = args(Argument.First),
      length = args(Argument.Second),
      source = await tools.source(self);
    tools.checked(source, start, length);
    const part = new AttributedText({ retain: (pointer) => pointer });
    source.copyInto(part, start, length);
    const { type, encoding } = await this.#options(args(Argument.Third));
    const bytes = await this.#encode(part, type, encoding >>> 0);
    return service.autorelease(core.data.archivedData(bytes));
  }
  async #encode(part: AttributedText, type: string, encoding: number): Promise<Uint8Array> {
    const encoded = (text: string, as: number): Uint8Array => {
      const bytes = encodeText(text, as);
      if (!bytes) throw new DocumentFailure(DocumentError.WriteEncoding);
      return bytes;
    };
    switch (type) {
      case DocumentType.Plain:
        return encoded(part.text, encoding || StringEncoding.UTF8);
      case DocumentType.Html:
        return encoded(writeHtml(await this.#objects.document(part)), StringEncoding.UTF8);
      case DocumentType.Rtf:
        return encoded(writeRtf(await this.#objects.document(part)), StringEncoding.ASCII);
      default:
        throw new DocumentFailure(DocumentError.WriteType);
    }
  }
  methods(): ReadonlyMap<string, HostMethod> {
    const { service } = this.host;
    const write: HostMethod = (self, args) =>
      this.#reporting(args(Argument.Fourth), () => this.#write(self, args));
    const options = "options:documentAttributes:error:";
    return new Map<string, HostMethod>([
      [`initWithData:${options}`, this.#reader(false, this.#initialize)],
      [`initWithFileURL:${options}`, this.#reader(true, this.#initialize)],
      [`readFromData:${options}`, this.#reader(false, this.#replace)],
      [`readFromFileURL:${options}`, this.#reader(true, this.#replace)],
      ["dataFromRange:documentAttributes:error:", write],
      [
        "fileWrapperFromRange:documentAttributes:error:",
        async (self, args) => {
          const data = Number(await write(self, args));
          if (!data) return 0;
          const wrapper = await this.#objects.send(service.classNamed("NSFileWrapper"), "alloc");
          return service.autorelease(
            await this.#objects.send(wrapper, "initRegularFileWithContents:", data),
          );
        },
      ],
    ]);
  }
}

export function install(host: FrameworkHost): FrameworkExports {
  host.service.hostClass(DOCUMENTS_CLASS, "NSObject");
  host.foundation.input.text.styles.parts.documents = new Documents(host).methods();
  return { strings: DOCUMENT_STRINGS };
}
