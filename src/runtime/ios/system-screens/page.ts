import { floatBits, floatFromBits } from "../abi/scalars";
import type { FrameworkHost } from "../frameworks/framework";
import { structureSender } from "../objc/structure-send";
import type { ServiceHost } from "../services/host";

const DONE = "_closeSystemScreen:";
const RECT_WORDS = 4;
const BAR_HEIGHT = 44;
const STATUS_BAR_HEIGHT = 20;
const FONT_SIZE = 17;
/** UIViewAutoresizingFlexibleWidth and FlexibleHeight. */
const Flexible = { Width: 2, Height: 16 } as const;
/** UIBarButtonSystemItemDone. */
const SYSTEM_DONE = 0;

export interface SystemPage {
  /** The view under the bar. */
  readonly content: (self: number) => Promise<number>;
  /** What the bar says. */
  readonly title: (self: number) => Promise<string>;
  /** The Done button of a screen that is not in the app's own navigation controller. */
  readonly done: (self: number) => Promise<void>;
}

/** Screens the system supplies: one view, and a bar to close it when it is shown on its own. */
export class SystemPages {
  readonly #host: ServiceHost;
  readonly #selector: (name: string) => number;
  readonly #structure: ReturnType<typeof structureSender>;
  constructor({ core, service }: FrameworkHost) {
    this.#host = service;
    this.#selector = core.registry.selector;
    this.#structure = structureSender(core);
  }
  async make(className: string, initializer = "init", args: number[] = []): Promise<number> {
    const host = this.#host;
    const made = Number(await host.send(host.alloc(host.classNamed(className)), initializer, args));
    return made ? host.autorelease(made) : 0;
  }
  /** Text that can be read but not changed. */
  async text(value: string): Promise<number> {
    const host = this.#host;
    const view = await this.make("UITextView");
    await host.send(view, "setEditable:", [0]);
    const font = await host.send(host.classNamed("UIFont"), "systemFontOfSize:", [
      floatBits(FONT_SIZE),
    ]);
    await host.send(view, "setFont:", [Number(font)]);
    await host.send(view, "setText:", [host.string(value)]);
    return view;
  }
  async #place(view: number, frame: readonly number[], mask: number, parent: number) {
    const host = this.#host;
    await host.send(view, "setFrame:", frame.map(floatBits));
    await host.send(view, "setAutoresizingMask:", [mask]);
    await host.send(parent, "addSubview:", [view]);
  }
  async #fill(self: number, page: SystemPage): Promise<void> {
    const host = this.#host;
    const view = Number(await host.send(self, "view"));
    await host.send(view, "setBackgroundColor:", [
      Number(await host.send(host.classNamed("UIColor"), "whiteColor")),
    ]);
    const bounds = await this.#structure(view, "bounds", [], RECT_WORDS);
    const [, , width = 0, height = 0] = bounds.map(floatFromBits);
    const title = host.string(await page.title(self));
    const inside = Number(await host.send(self, "navigationController"));
    const top = inside ? 0 : STATUS_BAR_HEIGHT + BAR_HEIGHT;
    const both = Flexible.Width | Flexible.Height;
    await this.#place(await page.content(self), [0, top, width, height - top], both, view);
    if (inside) {
      await host.send(self, "setTitle:", [title]);
      return;
    }
    const item = await this.make("UINavigationItem", "initWithTitle:", [title]);
    const button = await this.make(
      "UIBarButtonItem",
      "initWithBarButtonSystemItem:target:action:",
      [SYSTEM_DONE, self, this.#selector(DONE)],
    );
    await host.send(item, "setRightBarButtonItem:", [button]);
    const bar = await this.make("UINavigationBar");
    await this.#place(bar, [0, STATUS_BAR_HEIGHT, width, BAR_HEIGHT], Flexible.Width, view);
    await host.send(bar, "pushNavigationItem:animated:", [item, 0]);
  }
  install(className: string, page: SystemPage): void {
    this.#host.method(className, false, "viewDidLoad", (self) => this.#fill(self, page));
    this.#host.method(className, false, DONE, (self) => page.done(self));
  }
  /** Replaces the view under the bar. */
  async refresh(self: number, page: SystemPage): Promise<void> {
    const host = this.#host;
    if (!(await host.send(self, "isViewLoaded"))) return;
    const old = Number(await host.send(Number(await host.send(self, "view")), "subviews"));
    await host.send(old, "makeObjectsPerformSelector:", [this.#selector("removeFromSuperview")]);
    await this.#fill(self, page);
  }
}
