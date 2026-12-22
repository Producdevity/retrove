import { installURLCache } from "../url-cache/bindings";
import { pointer as objectPointer } from "../operations/host";
import { DEFAULT_HTTP_STATUS, HttpStatusText, UNKNOWN_CONTENT_LENGTH, UrlError } from "./constants";
import { fileMimeType, installResponseFields } from "./response-fields";
import type { FoundationContext } from "./types";

const RESPONSE = "NSURLResponse";
const HTTP_RESPONSE = "NSHTTPURLResponse";
const CONNECTION = "NSURLConnection";

export interface LoadResult {
  data?: number;
  response?: number;
  error?: number;
}

export function installResponses(ctx: FoundationContext): void {
  const { method, hostClass, state, h, string, retain, release, destroy, autorelease } = ctx;
  hostClass(CONNECTION, "NSObject");
  hostClass(RESPONSE, "NSObject");
  method(RESPONSE, false, "copy", retain);
  installURLCache({
    hostClass,
    method,
    alloc: ctx.alloc,
    destroy,
    retain,
    release,
    autorelease,
    text: ctx.text,
    string,
    write: ctx.write,
    send: async (pointer, selector, args) => objectPointer(await ctx.send(pointer, selector, args)),
  });
  method(RESPONSE, false, "URL", (self) => state.responses.get(self)?.url ?? 0);
  method(RESPONSE, false, "expectedContentLength", (self) =>
    BigInt(state.responses.get(self)?.length ?? UNKNOWN_CONTENT_LENGTH),
  );
  hostClass(HTTP_RESPONSE, RESPONSE);
  method(
    HTTP_RESPONSE,
    false,
    "statusCode",
    (self) => state.responses.get(self)?.status ?? DEFAULT_HTTP_STATUS,
  );
  method(
    HTTP_RESPONSE,
    false,
    "allHeaderFields",
    (self) =>
      state.responses.get(self)?.headers ??
      autorelease(h.dictionary(h.classPointer("NSDictionary"), [])),
  );
  installResponseFields(ctx);
  method(HTTP_RESPONSE, true, "localizedStringForStatusCode:", (_, args) =>
    string(HttpStatusText[args(0)] ?? "unknown"),
  );
  method(RESPONSE, false, "dealloc", async (self) => {
    const record = state.responses.get(self);
    state.responses.delete(self);
    if (record?.url) await release(record.url);
    if (record?.headers) await release(record.headers);
    destroy(self);
  });
}

export function createLoader(ctx: FoundationContext): (request: number) => Promise<LoadResult> {
  const { state, h, send, string, autorelease, alloc, retain } = ctx;
  return async (request) => {
    const url = state.requests.get(request);
    const target = url === undefined ? undefined : state.urls.get(url);
    if (url === undefined || target?.protocol !== "file:") {
      return { error: autorelease(h.offlineError(UrlError.Offline, url)) };
    }
    const data = await send(h.classPointer("NSData"), "dataWithContentsOfFile:", [
      string(decodeURIComponent(target.pathname)),
    ]);
    if (typeof data !== "number" || !data) {
      return { error: autorelease(h.offlineError(UrlError.MissingFile, url)) };
    }
    const response = alloc(h.classPointer(RESPONSE));
    const length = await send(data, "length");
    state.responses.set(response, {
      url: retain(url),
      length: typeof length === "number" || typeof length === "bigint" ? length : undefined,
      mimeType: fileMimeType(target.pathname),
    });
    return { data, response: autorelease(response) };
  };
}
