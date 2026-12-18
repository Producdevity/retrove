import { DataField } from "../data";
import { allocatorDenied } from "./allocator";
import { bridge, type Bridge } from "./bridge";
import { Argument, type CoreFoundationFunction, type CoreFoundationHost } from "./types";

const SERIALIZATION = "NSPropertyListSerialization";
const COCOA_DOMAIN = "NSCocoaErrorDomain";
/** NSPropertyListMutabilityOptions: immutable, mutable containers, mutable containers and leaves. */
const MUTABILITY_COUNT = 3;
const WRITE_STREAM_ERROR = 3851;
const STREAM_CHUNK = 4096;
const WRITE_FAILED_TEXT = "The property list could not be written to the stream.";
const XML_FORMAT = 100;
const MODERN_PARSE = "propertyListWithData:options:format:error:";
const LEGACY_PARSE = "propertyListFromData:mutabilityOption:format:errorDescription:";

/** Stack-passed arguments of the stream and error variants. */
const Slot = { Fifth: Argument.Fifth, Sixth: Argument.Sixth } as const;
type Arguments = (index: number) => number;

function signed(value: unknown): number {
  return typeof value === "number" ? value | 0 : -1;
}

class PropertyLists {
  readonly #tools: Bridge;
  constructor(private readonly host: CoreFoundationHost) {
    this.#tools = bridge(host);
  }
  /** Sends to NSPropertyListSerialization and returns the result under the Create rule. */
  private create(selector: string, args: number[]): Promise<number> {
    return this.#tools.copy(this.#tools.cls(SERIALIZATION), selector, args);
  }
  /** Zeroes an out-parameter, runs the call and retains a written error the Create rule hands over. */
  private async guarded(out: number, run: () => Promise<number>): Promise<number> {
    if (out) this.host.write(out, 0);
    const result = await run();
    if (out && this.host.read(out)) this.host.retain(this.host.read(out));
    return result;
  }
  data(a: Arguments): Promise<number> {
    return this.guarded(a(Argument.Fifth), () =>
      this.create("dataWithPropertyList:format:options:error:", [
        a(Argument.Second),
        a(Argument.Third),
        a(Argument.Fourth),
        a(Argument.Fifth),
      ]),
    );
  }
  withData(a: Arguments): Promise<number> {
    return this.guarded(a(Argument.Fifth), () =>
      this.create(MODERN_PARSE, [
        a(Argument.Second),
        a(Argument.Third),
        a(Argument.Fourth),
        a(Argument.Fifth),
      ]),
    );
  }
  fromXML(a: Arguments): Promise<number> {
    return this.create(LEGACY_PARSE, [
      a(Argument.Second),
      a(Argument.Third),
      0,
      a(Argument.Fourth),
    ]);
  }
  xml(a: Arguments): Promise<number> {
    return this.create("dataFromPropertyList:format:errorDescription:", [
      a(Argument.Second),
      XML_FORMAT,
      0,
    ]);
  }
  async valid(a: Arguments): Promise<number> {
    return Number(
      await this.host.send(this.#tools.cls(SERIALIZATION), "propertyList:isValidForFormat:", [
        a(0),
        a(Argument.Second),
      ]),
    );
  }
  async deepCopy(a: Arguments): Promise<number> {
    const mutability = a(Argument.Third);
    if (allocatorDenied(this.host, a(0)) || mutability >= MUTABILITY_COUNT || !a(Argument.Second))
      return 0;
    try {
      const value = this.host.foundation.plist(a(Argument.Second));
      return this.host.retain(this.host.foundation.property(value, mutability));
    } catch {
      return 0;
    }
  }
  private async failure(): Promise<number> {
    const domain = this.host.makeString(COCOA_DOMAIN);
    const error = this.#tools.pointer(
      await this.host.send(this.#tools.cls("NSError"), "errorWithDomain:code:userInfo:", [
        domain,
        WRITE_STREAM_ERROR,
        0,
      ]),
    );
    await this.host.release(domain);
    return error ? this.host.retain(error) : 0;
  }
  private async readStream(stream: number, limit: number): Promise<Uint8Array | undefined> {
    const { host } = this;
    const chunks: Uint8Array[] = [];
    const buffer = host.heap.alloc(STREAM_CHUNK);
    try {
      for (let remaining = limit > 0 ? limit : Number.POSITIVE_INFINITY; remaining > 0;) {
        const count = signed(
          await host.send(stream, "read:maxLength:", [buffer, Math.min(STREAM_CHUNK, remaining)]),
        );
        if (count < 0) return undefined;
        if (!count) break;
        chunks.push(host.cpu.read(buffer, count).slice());
        remaining -= count;
      }
    } finally {
      host.heap.free(buffer);
    }
    const bytes = new Uint8Array(chunks.reduce((total, chunk) => total + chunk.length, 0));
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.length;
    }
    return bytes;
  }
  private async writeStream(stream: number, bytes: Uint8Array): Promise<boolean> {
    const { host } = this;
    const buffer = host.heap.alloc(Math.max(1, bytes.length));
    try {
      host.cpu.write(buffer, bytes);
      for (let written = 0; written < bytes.length;) {
        const count = signed(
          await host.send(stream, "write:maxLength:", [buffer + written, bytes.length - written]),
        );
        if (count <= 0) return false;
        written += count;
      }
      return true;
    } finally {
      host.heap.free(buffer);
    }
  }
  private async dataObject(bytes: Uint8Array): Promise<number> {
    const { host } = this;
    const buffer = host.heap.alloc(Math.max(1, bytes.length));
    try {
      host.cpu.write(buffer, bytes);
      return this.#tools.pointer(
        await host.send(this.#tools.cls("NSData"), "dataWithBytes:length:", [buffer, bytes.length]),
      );
    } finally {
      host.heap.free(buffer);
    }
  }
  /** Writes the property list to the stream; `report` receives the failure of the stream itself. */
  private async write(
    stream: number,
    serialize: () => Promise<number>,
    report: () => Promise<void>,
  ): Promise<number> {
    const data = await serialize();
    if (!data) return 0;
    const { host } = this;
    const bytes = host.cpu
      .read(host.read(data + DataField.Bytes), host.read(data + DataField.Length))
      .slice();
    await host.release(data);
    if (await this.writeStream(stream, bytes)) return bytes.length;
    await report();
    return 0;
  }
  writeStreamData(a: Arguments): Promise<number> {
    const out = a(Slot.Fifth);
    return this.write(
      a(Argument.Second),
      () =>
        this.guarded(out, () =>
          this.create("dataWithPropertyList:format:options:error:", [
            a(0),
            a(Argument.Third),
            a(Argument.Fourth),
            out,
          ]),
        ),
      async () => {
        if (out) this.host.write(out, await this.failure());
      },
    );
  }
  writeToStream(a: Arguments): Promise<number> {
    const out = a(Argument.Fourth);
    return this.write(
      a(Argument.Second),
      () =>
        this.create("dataFromPropertyList:format:errorDescription:", [
          a(0),
          a(Argument.Third),
          out,
        ]),
      async () => {
        if (out) this.host.write(out, this.host.makeString(WRITE_FAILED_TEXT));
      },
    );
  }
  /** Reads the stream into an NSData and parses it with the selector of the data variant. */
  async fromStream(a: Arguments, selector: string): Promise<number> {
    if (allocatorDenied(this.host, a(0))) return 0;
    const bytes = await this.readStream(a(Argument.Second), a(Argument.Third));
    if (!bytes) return 0;
    const data = await this.dataObject(bytes);
    if (!data) return 0;
    const out = a(Slot.Sixth);
    const args = [data, a(Argument.Fourth), a(Slot.Fifth), out];
    return selector === LEGACY_PARSE
      ? this.create(selector, args)
      : this.guarded(out, () => this.create(selector, args));
  }
}

export function propertyListFunctions(
  host: CoreFoundationHost,
): Record<string, CoreFoundationFunction> {
  const lists = new PropertyLists(host);
  return {
    _CFPropertyListCreateData: (a) =>
      allocatorDenied(host, a(0)) ? Promise.resolve(0) : lists.data(a),
    _CFPropertyListCreateWithData: (a) =>
      allocatorDenied(host, a(0)) ? Promise.resolve(0) : lists.withData(a),
    _CFPropertyListCreateFromXMLData: (a) =>
      allocatorDenied(host, a(0)) ? Promise.resolve(0) : lists.fromXML(a),
    _CFPropertyListCreateXMLData: (a) =>
      allocatorDenied(host, a(0)) ? Promise.resolve(0) : lists.xml(a),
    _CFPropertyListIsValid: (a) => lists.valid(a),
    _CFPropertyListCreateDeepCopy: (a) => lists.deepCopy(a),
    _CFPropertyListWrite: (a) => lists.writeStreamData(a),
    _CFPropertyListWriteToStream: (a) => lists.writeToStream(a),
    _CFPropertyListCreateWithStream: (a) => lists.fromStream(a, MODERN_PARSE),
    _CFPropertyListCreateFromStream: (a) => lists.fromStream(a, LEGACY_PARSE),
  };
}
