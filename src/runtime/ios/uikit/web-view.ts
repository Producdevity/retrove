import type { FoundationHost } from "../objc/host";
import { setterName } from "../objc/instance-values";
import { pageSource, WebPage, type PageNavigation } from "./web-page";
const CLASS = "UIWebView";
const LEGACY_PAGE_WIDTH = 980;
interface Presentation {
  scalesPageToFit: boolean;
  node?: HTMLIFrameElement;
  page?: WebPage;
  readonly media: Map<string, number>;
}
/** Media settings and their iPhone defaults. They are only stored: pages cannot play video yet. */
/** UIDataDetectorTypePhoneNumber, the default. Pages are shown as written, without detection. */
const PHONE_NUMBERS = 1;
const DETECTORS = "dataDetectorTypes";
const MEDIA_FLAGS = {
  allowsInlineMediaPlayback: 0,
  mediaPlaybackAllowsAirPlay: 1,
  mediaPlaybackRequiresUserAction: 1,
} as const;
interface WebViewHost extends Pick<FoundationHost, "method" | "hostClass"> {
  readonly document?: Document;
  readonly mount?: HTMLElement;
  layout(pointer: number): Partial<CSSStyleDeclaration> | undefined;
}
export class WebViews {
  private readonly values = new Map<number, Presentation>();
  private readonly connect = (event: MessageEvent<unknown>): void => {
    const [port] = event.ports;
    if (!port) return;
    for (const { node, page } of this.values.values())
      if (node && event.source === node.contentWindow) page?.connect(port);
  };
  constructor(private readonly host: WebViewHost) {
    host.document?.defaultView?.addEventListener("message", this.connect);
    host.hostClass(CLASS, "UIView");
    host.method(CLASS, false, "scalesPageToFit", (self) => Number(this.get(self).scalesPageToFit));
    host.method(CLASS, false, "setScalesPageToFit:", (self, args) => {
      this.get(self).scalesPageToFit = Boolean(args(0));
    });
    for (const [name, initial] of Object.entries(MEDIA_FLAGS)) {
      host.method(CLASS, false, name, (self) => this.get(self).media.get(name) ?? initial);
      host.method(CLASS, false, setterName(name), (self, args) => {
        this.get(self).media.set(name, Number(Boolean(args(0))));
      });
    }
    const detectors = (self: number) => this.get(self).media.get(DETECTORS) ?? PHONE_NUMBERS;
    host.method(CLASS, false, DETECTORS, detectors);
    host.method(CLASS, false, setterName(DETECTORS), (self, args) => {
      this.get(self).media.set(DETECTORS, args(0));
    });
    host.method(CLASS, false, "detectsPhoneNumbers", (self) => detectors(self) & PHONE_NUMBERS);
    host.method(CLASS, false, "setDetectsPhoneNumbers:", (self, args) => {
      const others = detectors(self) & ~PHONE_NUMBERS;
      this.get(self).media.set(DETECTORS, args(0) ? others | PHONE_NUMBERS : others);
    });
    // Each load replaces the page in place, so a web view never has back or forward history.
    for (const direction of ["Back", "Forward"]) {
      host.method(CLASS, false, "canGo" + direction, () => 0);
      host.method(CLASS, false, "go" + direction, () => undefined);
    }
  }
  private get(self: number): Presentation {
    let value = this.values.get(self);
    if (!value) {
      value = { scalesPageToFit: false, media: new Map<string, number>() };
      this.values.set(self, value);
    }
    return value;
  }
  load(
    self: number,
    html: string,
    base: string,
    finished: () => void,
    navigate: (target: PageNavigation) => void,
  ): void {
    const { document, mount } = this.host;
    if (!document || !mount) throw new Error("UIWebView requires a browser document.");
    const value = this.get(self),
      node = document.createElement("iframe");
    value.node?.remove();
    value.page?.close();
    value.node = node;
    value.page = new WebPage(navigate);
    node.sandbox.add("allow-scripts");
    node.style.cssText =
      "position:absolute;border:0;transform-origin:0 0;background:transparent;z-index:1000";
    node.addEventListener(
      "load",
      () => {
        if (this.values.get(self)?.node === node) finished();
      },
      { once: true },
    );
    node.srcdoc = pageSource(html, base);
    mount.append(node);
    this.render();
  }
  render(): void {
    for (const [self, value] of this.values) {
      const node = value.node;
      if (!node) continue;
      const layout = this.host.layout(self);
      node.hidden = !layout;
      if (!layout) continue;
      Object.assign(node.style, layout);
      if (value.scalesPageToFit) {
        const width = Number.parseFloat(layout.width ?? "0"),
          height = Number.parseFloat(layout.height ?? "0");
        if (width > 0) {
          const scale = width / LEGACY_PAGE_WIDTH;
          node.style.width = LEGACY_PAGE_WIDTH + "px";
          node.style.height = height / scale + "px";
          node.style.transform = (layout.transform ?? "") + ` scale(${scale})`;
        }
      }
    }
  }
  /** The result of a script in the view's page, or undefined while it has none. */
  evaluate(self: number, code: string): Promise<string> | undefined {
    return this.values.get(self)?.page?.evaluate(code);
  }
  remove(self: number): void {
    const value = this.values.get(self);
    value?.node?.remove();
    value?.page?.close();
    this.values.delete(self);
  }
  close(): void {
    this.host.document?.defaultView?.removeEventListener("message", this.connect);
    for (const value of this.values.values()) {
      value.node?.remove();
      value.page?.close();
    }
    this.values.clear();
  }
}
