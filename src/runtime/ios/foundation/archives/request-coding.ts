import { propertyCoding, type ObjectCoding, type ObjectReader } from "./object-coding";

const pointer = (value: unknown): number => (typeof value === "number" ? value : 0);
/** The parts of a response that its initializers take. */
const response: ObjectCoding = {
  async encode(self, writer) {
    for (const name of ["URL", "MIMEType", "textEncodingName"])
      await writer.property(self, name, "object");
    await writer.property(self, "expectedContentLength", "long");
  },
  async decode(self, reader) {
    const [length = 0] = await reader.words("long", "expectedContentLength");
    return pointer(
      await reader.host.send(self, "initWithURL:MIMEType:expectedContentLength:textEncodingName:", [
        await reader.object("URL"),
        await reader.object("MIMEType"),
        length,
        await reader.object("textEncodingName"),
      ]),
    );
  },
};
const httpResponse: ObjectCoding = {
  async encode(self, writer) {
    await writer.property(self, "URL", "object");
    await writer.property(self, "statusCode", "integer");
    await writer.property(self, "allHeaderFields", "object");
  },
  decode: async (self, reader) =>
    pointer(
      await reader.host.send(self, "initWithURL:statusCode:HTTPVersion:headerFields:", [
        await reader.object("URL"),
        await reader.integer("statusCode"),
        0,
        await reader.object("allHeaderFields"),
      ]),
    ),
};
const request = propertyCoding(
  {
    object: "URL mainDocumentURL HTTPMethod allHTTPHeaderFields HTTPBody",
    integer: "cachePolicy networkServiceType",
    flag: "HTTPShouldHandleCookies HTTPShouldUsePipelining allowsCellularAccess",
    double: "timeoutInterval",
  },
  async (_self, { host }) =>
    pointer(
      await host.send(
        pointer(await host.send(host.classNamed("NSMutableURLRequest"), "alloc")),
        "init",
      ),
    ),
);
/** Only the mutable class has setters, so both are read into one and an immutable one is a copy. */
const readRequest = async (self: number, reader: ObjectReader): Promise<number> => {
  const { host } = reader;
  const mutable = await request.decode(self, reader);
  const cls = await host.send(self, "class");
  await host.release(self);
  if (cls !== host.classNamed("NSURLRequest")) return mutable;
  const copy = pointer(await host.send(mutable, "copy"));
  await host.release(mutable);
  return copy;
};

/** URL requests and responses. */
export const REQUEST_CODINGS: Readonly<Record<string, ObjectCoding>> = {
  NSURLResponse: response,
  NSHTTPURLResponse: httpResponse,
  NSURLRequest: { encode: (self, writer) => request.encode(self, writer), decode: readRequest },
};
