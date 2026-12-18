import { DataField, NavigationType, UrlError } from "./constants";
import { Argument } from "../../objc/host";
import { dataURL, embedFiles } from "../page-resources";
import type { PageNavigation } from "../../uikit/web-page";
import { installWebViewExtras } from "./install-web-view-extras";
import type { FoundationContext } from "./types";

const WEB_VIEW = "UIWebView";
const SHOULD_START = "webView:shouldStartLoadWithRequest:navigationType:";
/** A data object as the HTML that shows it: markup as it is, anything else embedded. */
function documentPage(bytes: Uint8Array, type: string, encoding: string): string {
  if (!type || type === "text/html" || type === "application/xhtml+xml") {
    let decoder: TextDecoder;
    try {
      decoder = new TextDecoder(encoding || "utf-8");
    } catch {
      decoder = new TextDecoder();
    }
    return decoder.decode(bytes);
  }
  const source = dataURL(bytes, type);
  return type.startsWith("image/")
    ? `<img src="${source}">`
    : `<embed src="${source}" width="100%" height="100%">`;
}
interface WebLoad {
  req: number;
  loading: boolean;
  cancelled?: boolean;
}

export function installWebViews(ctx: FoundationContext): void {
  const { method, hostClass, state, text, send, h } = ctx;
  hostClass(WEB_VIEW, "UIView");
  const delegates = new Map<number, number>();
  const loads = new Map<number, WebLoad>();
  const delegateOf = (self: number) => delegates.get(self) ?? 0;
  method(WEB_VIEW, false, "setDelegate:", (self, args) => void delegates.set(self, args(0)));
  method(WEB_VIEW, false, "delegate", delegateOf);
  method(WEB_VIEW, false, "request", (self) => loads.get(self)?.req ?? 0);
  method(WEB_VIEW, false, "stopLoading", (self) => {
    const load = loads.get(self);
    if (load) load.cancelled = true;
  });
  method(WEB_VIEW, false, "isLoading", (self) => Number(!!loads.get(self)?.loading));
  const begin = (self: number, request: number): WebLoad => {
    const previous = loads.get(self);
    if (previous) previous.cancelled = true;
    const item: WebLoad = { req: request, loading: true };
    loads.set(self, item);
    return item;
  };
  const follow = async (self: number, target: PageNavigation) => {
    const request = await send(h.classPointer("NSURLRequest"), "requestWithURL:", [
      h.url(new URL(target.url)),
    ]);
    const type = target.clicked ? NavigationType.LinkClicked : NavigationType.Other;
    if (await mayStart(ctx, delegateOf(self), self, Number(request), type))
      await startRequest(ctx, delegateOf(self), self, begin(self, ctx.retain(Number(request))));
  };
  const replays = new Map<number, () => void>();
  const loadPage = (self: number, html: string, baseURL: number) => {
    replays.set(self, () => loadPage(self, html, baseURL));
    const base = state.urls.get(baseURL)?.href ?? `applewebdata://${crypto.randomUUID()}/`;
    const item = begin(self, 0);
    state.mainRequests.push(async () => {
      if (item.cancelled) return;
      await send(delegateOf(self), "webViewDidStartLoad:", [self], true);
      const finished = () => {
        state.mainRequests.push(async () => {
          if (item.cancelled) return;
          item.loading = false;
          await send(delegateOf(self), "webViewDidFinishLoad:", [self], true);
        });
      };
      const page = await embedFiles(html, base, (path) => readFile(ctx, path));
      if (item.cancelled) return;
      ctx.webViews.load(self, page, base, finished, (target) => {
        state.mainRequests.push(() => follow(self, target));
      });
    });
  };
  method(WEB_VIEW, false, "loadHTMLString:baseURL:", (self, args) =>
    loadPage(self, text(args(0)), args(1)),
  );
  method(WEB_VIEW, false, "loadData:MIMEType:textEncodingName:baseURL:", (self, args) =>
    loadPage(
      self,
      documentPage(
        ctx.cpu.read(
          ctx.read(args(Argument.First) + DataField.Bytes),
          ctx.read(args(Argument.First) + DataField.Length),
        ),
        args(Argument.Second) ? text(args(Argument.Second)) : "",
        args(Argument.Third) ? text(args(Argument.Third)) : "",
      ),
      args(Argument.Fourth),
    ),
  );
  method(WEB_VIEW, false, "loadRequest:", (self, args) => {
    const item = begin(self, ctx.retain(args(0)));
    replays.set(self, () => void send(self, "loadRequest:", [item.req]));
    state.mainRequests.push(async () => {
      if (item.cancelled) return;
      if (await mayStart(ctx, delegateOf(self), self, item.req, NavigationType.Other))
        await startRequest(ctx, delegateOf(self), self, item);
      else item.loading = false;
    });
  });
  installScripts(ctx, (self) => replays.get(self)?.());
}
async function readFile(
  { send, string, h, read, cpu }: FoundationContext,
  path: string,
): Promise<Uint8Array<ArrayBuffer> | undefined> {
  const data = Number(
    await send(h.classPointer("NSData"), "dataWithContentsOfFile:", [string(path)]),
  );
  return data
    ? Uint8Array.from(cpu.read(read(data + DataField.Bytes), read(data + DataField.Length)))
    : undefined;
}
function installScripts(ctx: FoundationContext, reload: (self: number) => void): void {
  const { method, text, string, h, webViews } = ctx;
  installWebViewExtras(ctx, reload);
  method(WEB_VIEW, false, "stringByEvaluatingJavaScriptFromString:", async (self, args) => {
    const source = text(args(0));
    const result = await webViews.evaluate(self, source);
    if (result !== undefined) return string(result);
    const expression = source
      .trim()
      .replace(/;$/, "")
      .replace(/^window\./, "");
    if (expression === "navigator.userAgent") return string(globalThis.navigator?.userAgent ?? "");
    if (expression === "navigator.language") return string(h.primaryLanguage());
    return string("");
  });
}
function mayStart(
  { lookup, read, send }: FoundationContext,
  delegate: number,
  view: number,
  request: number,
  type: number,
): Promise<boolean> {
  if (!delegate || !lookup(read(delegate), SHOULD_START)) return Promise.resolve(true);
  return send(delegate, SHOULD_START, [view, request, type]).then(Boolean);
}
async function startRequest(
  ctx: FoundationContext,
  delegate: number,
  view: number,
  item: WebLoad,
): Promise<void> {
  const { state, send } = ctx;
  const target = state.requests.get(item.req);
  const url = target === undefined ? undefined : state.urls.get(target);
  await send(delegate, "webViewDidStartLoad:", [view], true);
  item.loading = false;
  if (!url || url.href === "about:blank") {
    await send(delegate, "webViewDidFinishLoad:", [view], true);
    return;
  }
  const error = ctx.h.offlineError(UrlError.Offline, target);
  try {
    await send(delegate, "webView:didFailLoadWithError:", [view, error], true);
  } finally {
    await ctx.release(error);
  }
}
