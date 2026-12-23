import { doubleFromBigInt, doubleWords } from "../../abi/scalars";
import { RequestClass } from "../url-request";
import { ArchiveFormatError } from "./graph";
import type { ObjectCoding, ObjectReader, ObjectWriter } from "./object-coding";

// The parts have no names, only an order. It was measured on a current macOS, not on iOS 7.
const FORMAT = 2;
const LAYOUT = 9;
/** How many parts follow the three leading integers, without and with those of HTTP. */
const PartCount = { Plain: 16, HTTP: 22 } as const;
/** What the app has set itself; a plain request that never could be changed has only the first. */
const Flag = {
  Fixed: 1,
  Changeable: 4,
  Cookies: 2,
  Cellular: 8,
  Pipelining: 64,
  /** Two bits, one each, which Apple sets together when a request is made with both. */
  PolicyAndTimeout: 384,
} as const;
const DEFAULT_TIMEOUT = 60;
const DEFAULT_METHOD = "GET";
const UNKNOWN_LENGTH = -1;
const HTTP_FORMAT = 2;
/** Apple's list of the original header names, which is no header. */
const HEADER_NAMES_KEY = "__hhaa__";
const NONE = 0;

const pointer = (value: unknown): number => (typeof value === "number" ? value : 0);

/** Writes the parts one after the other, each number as an object. */
class PartWriter {
  constructor(private readonly writer: ObjectWriter) {}
  async objects(...objects: readonly number[]): Promise<void> {
    for (const object of objects) await this.writer.next(object);
  }
  private async number(selector: string, words: readonly number[]): Promise<void> {
    const { host } = this.writer;
    await this.objects(pointer(await host.send(host.classNamed("NSNumber"), selector, [...words])));
  }
  integer(value: number): Promise<void> {
    return this.number("numberWithInt:", [value]);
  }
  flag(value: boolean): Promise<void> {
    return this.number("numberWithBool:", [Number(value)]);
  }
  double(value: number): Promise<void> {
    return this.number("numberWithDouble:", doubleWords(value));
  }
}
/** How many parts of unknown meaning stand before each known one. */
const Unknown = { BeforeCellular: 2, BeforeService: 4, BeforeHTTP: 2 } as const;
/** Reads them in the same order; a part that is missing or of another class is refused. */
class PartReader {
  constructor(private readonly reader: ObjectReader) {}
  async object(className: string): Promise<number> {
    const object = await this.reader.next();
    if (!object || this.reader.host.isKind(object, className)) return object;
    throw new ArchiveFormatError(`Archived NSURLRequest has a part that is not an ${className}`);
  }
  private async number(getter: string) {
    const object = await this.object("NSNumber");
    if (!object) throw new ArchiveFormatError("Archived NSURLRequest lacks a number");
    return this.reader.host.send(object, getter);
  }
  async integer(): Promise<number> {
    return pointer(await this.number("intValue"));
  }
  async flag(): Promise<boolean> {
    return Boolean(await this.number("boolValue"));
  }
  async double(): Promise<number> {
    const value = await this.number("doubleValue");
    return typeof value === "bigint" ? doubleFromBigInt(value) : 0;
  }
  async skip(count: number): Promise<void> {
    for (let part = 0; part < count; part++) await this.reader.next();
  }
}

async function encode(self: number, writer: ObjectWriter): Promise<void> {
  const { host } = writer,
    parts = new PartWriter(writer);
  const get = async (name: string): Promise<number> => pointer(await host.send(self, name));
  const flagged = async (name: string): Promise<boolean> => Boolean(await get(name));
  const interval = await host.send(self, "timeoutInterval"),
    timeout = typeof interval === "bigint" ? doubleFromBigInt(interval) : DEFAULT_TIMEOUT,
    policy = await get("cachePolicy"),
    cookies = await flagged("HTTPShouldHandleCookies"),
    cellular = await flagged("allowsCellularAccess"),
    mutable = host.isKind(self, RequestClass.Mutable);
  const method = await get("HTTPMethod"),
    headers = await get("allHTTPHeaderFields"),
    body = await get("HTTPBody");
  const http =
    body !== NONE ||
    (method !== NONE && host.text(method) !== DEFAULT_METHOD) ||
    (headers !== NONE && Number(await host.send(headers, "count")) > 0);
  for (const value of [FORMAT, LAYOUT, http ? PartCount.HTTP : PartCount.Plain])
    await writer.nextInteger(value);
  await parts.flag(mutable);
  await parts.objects(await get("URL"));
  await parts.double(timeout);
  await parts.integer(policy);
  await parts.objects(await get("mainDocumentURL"));
  await parts.flag(cookies);
  await parts.integer(
    (mutable ? Flag.Changeable : Flag.Fixed) |
      (cookies ? 0 : Flag.Cookies) |
      (cellular ? 0 : Flag.Cellular) |
      ((await flagged("HTTPShouldUsePipelining")) ? Flag.Pipelining : 0) |
      (policy || timeout !== DEFAULT_TIMEOUT ? Flag.PolicyAndTimeout : 0),
  );
  await parts.objects(NONE, NONE);
  await parts.flag(cellular);
  await parts.flag(false);
  await parts.integer(0);
  await parts.double(0);
  await parts.double(0);
  await parts.integer(await get("networkServiceType"));
  await parts.integer(UNKNOWN_LENGTH);
  await parts.objects(NONE);
  if (!http) return;
  await parts.integer(HTTP_FORMAT);
  await parts.objects(method, headers || host.values.property({}), body, NONE, NONE);
}

async function decode(self: number, reader: ObjectReader): Promise<number> {
  const { host } = reader,
    parts = new PartReader(reader);
  await reader.nextInteger();
  const layout = await reader.nextInteger(),
    count = await reader.nextInteger();
  if (layout !== LAYOUT || count < PartCount.Plain)
    throw new ArchiveFormatError(
      `Archived NSURLRequest has the unknown layout ${layout} with ${count} parts`,
    );
  await parts.flag();
  const url = await parts.object("NSURL"),
    timeout = await parts.double(),
    policy = await parts.integer(),
    mainDocument = await parts.object("NSURL"),
    cookies = await parts.flag(),
    flags = await parts.integer();
  await parts.skip(Unknown.BeforeCellular);
  const cellular = await parts.flag();
  await parts.skip(Unknown.BeforeService);
  const service = await parts.integer();
  await parts.skip(Unknown.BeforeHTTP);
  // Only the mutable class has setters, so an immutable request is a copy of one that has them.
  const mutable = host.isKind(self, RequestClass.Mutable);
  const target = mutable ? self : host.alloc(host.classNamed(RequestClass.Mutable));
  await host.send(target, "initWithURL:cachePolicy:timeoutInterval:", [
    url,
    policy,
    ...doubleWords(timeout),
  ]);
  for (const [setter, value] of [
    ["setMainDocumentURL:", mainDocument],
    ["setHTTPShouldHandleCookies:", Number(cookies)],
    ["setHTTPShouldUsePipelining:", Number((flags & Flag.Pipelining) !== 0)],
    ["setAllowsCellularAccess:", Number(cellular)],
    ["setNetworkServiceType:", service],
  ] as const)
    await host.send(target, setter, [value]);
  if (count >= PartCount.HTTP) await decodeHTTP(target, reader, parts);
  return mutable ? target : reader.replace(self, await host.send(host.autorelease(target), "copy"));
}
async function decodeHTTP(
  target: number,
  { host }: ObjectReader,
  parts: PartReader,
): Promise<void> {
  await parts.skip(1);
  const method = await parts.object("NSString"),
    headers = await parts.object("NSDictionary"),
    body = await parts.object("NSData");
  if (method) await host.send(target, "setHTTPMethod:", [method]);
  if (headers) {
    const fields = host.autorelease(pointer(await host.send(headers, "mutableCopy")));
    await host.send(fields, "removeObjectForKey:", [host.string(HEADER_NAMES_KEY)]);
    await host.send(target, "setAllHTTPHeaderFields:", [fields]);
  }
  if (body) await host.send(target, "setHTTPBody:", [body]);
}
/** A request, whose body stream cannot be archived. */
export const urlRequestCoding: ObjectCoding = { encode, decode };
