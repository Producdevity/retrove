import { Argument } from "../../objc/host";
import type { FoundationContext, ResponseRecord } from "./types";

const RESPONSE = "NSURLResponse";
const HTTP_RESPONSE = "NSHTTPURLResponse";
const UNKNOWN_FILENAME = "Unknown";
const CONTENT_TYPE = "content-type";
const CHARSET = "charset=";
const DEFAULT_MIME = "application/octet-stream";
/** The types iOS reports for local files, by extension. */
const FILE_TYPES: Readonly<Record<string, string>> = {
  txt: "text/plain",
  html: "text/html",
  htm: "text/html",
  xml: "text/xml",
  plist: "application/x-plist",
  json: "application/json",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  pdf: "application/pdf",
  mp3: "audio/mpeg",
  mp4: "video/mp4",
  m4v: "video/x-m4v",
  caf: "audio/x-caf",
  wav: "audio/wav",
  zip: "application/zip",
};

export function fileMimeType(path: string): string {
  const name = path.slice(path.lastIndexOf("/") + 1);
  const dot = name.lastIndexOf(".");
  return (dot < 0 ? undefined : FILE_TYPES[name.slice(dot + 1).toLowerCase()]) ?? DEFAULT_MIME;
}
function contentType(value: string): Pick<ResponseRecord, "mimeType" | "encoding"> {
  const [mime = "", ...parameters] = value.split(";").map((part) => part.trim());
  const charset = parameters.find((part) => part.toLowerCase().startsWith(CHARSET));
  return {
    mimeType: mime || undefined,
    encoding: charset?.slice(CHARSET.length).replace(/"/g, "") || undefined,
  };
}

/** NSURLResponse's MIME type, encoding and file name, and the public initializers. */
export function installResponseFields(ctx: FoundationContext): void {
  const { method, state, string, text, h, retain, send } = ctx;
  const optional = (value: string | undefined) => (value === undefined ? 0 : string(value));
  method(RESPONSE, false, "MIMEType", (self) => optional(state.responses.get(self)?.mimeType));
  method(RESPONSE, false, "textEncodingName", (self) =>
    optional(state.responses.get(self)?.encoding),
  );
  method(RESPONSE, false, "suggestedFilename", async (self) => {
    const url = state.responses.get(self)?.url ?? 0;
    const name = url ? await send(url, "lastPathComponent") : 0;
    const value = typeof name === "number" && name ? text(name) : "";
    return string(value && value !== "/" ? value : UNKNOWN_FILENAME);
  });
  method(
    RESPONSE,
    false,
    "initWithURL:MIMEType:expectedContentLength:textEncodingName:",
    (self, args) => {
      const url = args(Argument.First);
      const mime = args(Argument.Second);
      const encoding = args(Argument.Fourth);
      state.responses.set(self, {
        url: url && retain(url),
        length: args(Argument.Third) | 0,
        mimeType: mime ? text(mime) : undefined,
        encoding: encoding ? text(encoding) : undefined,
      });
      return self;
    },
  );
  method(HTTP_RESPONSE, false, "initWithURL:statusCode:HTTPVersion:headerFields:", (self, args) => {
    const url = args(Argument.First);
    const headers = args(Argument.Fourth);
    const type = (headers ? h.entries(headers) : []).find(
      ([key]) => text(key).toLowerCase() === CONTENT_TYPE,
    );
    state.responses.set(self, {
      url: url && retain(url),
      length: undefined,
      status: args(Argument.Second),
      headers: headers && retain(headers),
      ...(type ? contentType(text(type[1])) : {}),
    });
    return self;
  });
}
