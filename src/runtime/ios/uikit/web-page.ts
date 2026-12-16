import { isRecord } from "../../../domain/validation";

export interface PageNavigation {
  readonly url: string;
  /** Whether the user tapped a link, as opposed to a script changing the location. */
  readonly clicked: boolean;
}
const EVALUATION_TIMEOUT_MS = 3000;
const LOCATION = "retroveLocation";
// The page's origin is opaque, so its scripts run by message. Assigning `location` would replace
// the page before the app is asked, and nothing can observe it from outside.
const BOOTSTRAP = `(() => {
  const { port1: port, port2 } = new MessageChannel();
  const run = (code) => (0, eval)(code);
  const go = (value, clicked) => {
    const target = String(value).trim();
    if (target.startsWith("#")) location.hash = target;
    else if (/^javascript:/i.test(target)) run(decodeURIComponent(target.slice(11)));
    else if (URL.canParse(target, document.baseURI))
      port.postMessage({ url: new URL(target, document.baseURI).href, clicked });
  };
  window.${LOCATION} = {
    get href() { return document.baseURI; },
    set href(value) { go(value, false); },
    assign: (value) => go(value, false),
    replace: (value) => go(value, false),
  };
  addEventListener("click", (event) => {
    const link = event.target instanceof Element && event.target.closest("a[href]");
    if (!link || event.defaultPrevented) return;
    event.preventDefault();
    go(link.getAttribute("href"), true);
  });
  let pressed = false;
  const touch = (type, event) => {
    const point = { identifier: 0, target: event.target, clientX: event.clientX,
      clientY: event.clientY, pageX: event.pageX, pageY: event.pageY };
    const sent = new Event(type, { bubbles: true, cancelable: true });
    const touches = type === "touchend" ? [] : [point];
    Object.assign(sent, { touches, targetTouches: touches, changedTouches: [point] });
    event.target.dispatchEvent(sent);
  };
  const mouse = (name, type, held, next) => addEventListener(name, (event) => {
    if (event.pointerType !== "mouse" || pressed !== held) return;
    pressed = next;
    touch(type, event);
  }, true);
  mouse("pointerdown", "touchstart", false, true);
  mouse("pointermove", "touchmove", true, true);
  mouse("pointerup", "touchend", true, false);
  port.onmessage = ({ data }) => {
    let result = "";
    try {
      const value = run(data.code);
      if (["string", "number", "boolean"].includes(typeof value)) result = String(value);
    } catch {}
    port.postMessage({ id: data.id, result });
  };
  parent.postMessage("retrove-page", "*", [port2]);
})();`;
const ASSIGNED =
  /(?<![\w.$-])(?:(?:window|document|self|top|parent)\.)?location(?:\.href)?(?=\s*=(?!=))/g;
const CALLED =
  /(?<![\w.$-])(?:(?:window|document|self|top|parent)\.)?location(?=\.(?:assign|replace)\()/g;

/** Sends the page's own navigation through the bridge, so the app can answer it. */
export function bridgeNavigation(source: string): string {
  return source.replace(ASSIGNED, `${LOCATION}.href`).replace(CALLED, LOCATION);
}
export function pageSource(html: string, base: string): string {
  const escaped = base.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;");
  return `<base href="${escaped}"><script>${BOOTSTRAP}</script>${bridgeNavigation(html)}`;
}

/** Runs scripts in one sandboxed page and reports where it wants to go. */
export class WebPage {
  private readonly unsent: { id: number; code: string }[] = [];
  private readonly waiting = new Map<number, (result: string) => void>();
  private port: MessagePort | undefined;
  private nextId = 1;
  private closed = false;
  constructor(private readonly navigate: (target: PageNavigation) => void) {}

  connect(port: MessagePort): void {
    if (this.port || this.closed) return;
    this.port = port;
    port.onmessage = (event: MessageEvent<unknown>) => this.receive(event.data);
    for (const script of this.unsent.splice(0)) port.postMessage(script);
  }
  private receive(data: unknown): void {
    if (!isRecord(data) || this.closed) return;
    const { id, result, url, clicked } = data;
    if (typeof url === "string") this.navigate({ url, clicked: clicked === true });
    if (typeof id === "number" && typeof result === "string") this.waiting.get(id)?.(result);
  }
  /** The script's result as text: empty when it fails, returns no plain value or never answers. */
  evaluate(source: string): Promise<string> {
    if (this.closed) return Promise.resolve("");
    const script = { id: this.nextId++, code: bridgeNavigation(source) };
    return new Promise((resolve) => {
      const finish = (result: string) => {
        clearTimeout(timeout);
        this.waiting.delete(script.id);
        resolve(result);
      };
      const timeout = setTimeout(() => finish(""), EVALUATION_TIMEOUT_MS);
      this.waiting.set(script.id, finish);
      if (this.port) this.port.postMessage(script);
      else this.unsent.push(script);
    });
  }
  close(): void {
    this.closed = true;
    this.port?.close();
    for (const finish of [...this.waiting.values()]) finish("");
  }
}
