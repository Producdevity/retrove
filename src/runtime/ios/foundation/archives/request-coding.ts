import { ArchiveFormatError } from "./graph";
import type { ObjectCoding, ObjectReader } from "./object-coding";
import { urlRequestCoding } from "./url-request-coding";

const pointer = (value: unknown): number => (typeof value === "number" ? value : 0);
/** The URL of a response; Apple's archives number the parts, and those cannot be read. */
async function responseURL(reader: ObjectReader): Promise<number> {
  if (await reader.has("URL")) return reader.object("URL");
  throw new ArchiveFormatError("Archived URL response has an unknown layout");
}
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
        await responseURL(reader),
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
        await responseURL(reader),
        await reader.integer("statusCode"),
        0,
        await reader.object("allHeaderFields"),
      ]),
    ),
};
/** URL requests and responses. */
export const REQUEST_CODINGS: Readonly<Record<string, ObjectCoding>> = {
  NSURLResponse: response,
  NSHTTPURLResponse: httpResponse,
  NSURLRequest: urlRequestCoding,
};
