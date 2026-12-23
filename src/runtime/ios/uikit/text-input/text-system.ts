import { floatBits, floatFromBits } from "../../abi/scalars";
import { objectResult, type UIKitHost } from "../host";
import type { TextParts } from "../text/styles";
import { RECT_WORDS } from "./constants";
import type { InputStates } from "./state";

const CONTAINER = "NSTextContainer";
const MANAGER = "NSLayoutManager";
const STORAGE = "NSTextStorage";
/** CGFLOAT_MAX on 32-bit iOS, where CGFloat is a float. */
const FLOAT_MAX = 3.4028234663852886e38;
const SIZE_WORDS = 2;

/** What a text view tells its text system. */
export interface TextSystemOwner {
  contentWidth(self: number): number;
}
/** The TextKit classes, which load when they are first used. */
export interface TextSystemHost {
  loadClass(name: string): number | Promise<number>;
  sendStructure(self: number, selector: string, args: number[], words: number): Promise<number[]>;
  readonly parts: TextParts;
  readonly onTextSet: (follow: (self: number) => Promise<void>) => void;
}

/** The storage, layout manager and container behind a UITextView; its text and theirs stay equal. */
export class TextSystem {
  /** The view of each storage. */
  readonly #views = new Map<number, number>();
  /** Views whose text is being passed on, so that it does not come back. */
  readonly #passing = new Set<number>();
  constructor(
    private readonly host: UIKitHost,
    private readonly states: InputStates,
    private readonly kit: TextSystemHost,
  ) {
    kit.onTextSet((self) => this.#toStorage(self));
  }
  forget(self: number): void {
    for (const [storage, view] of this.#views) if (view === self) this.#views.delete(storage);
  }

  async #create(className: string, selector: string, args: number[] = []): Promise<number> {
    const { host, kit } = this;
    return objectResult(
      await host.send(host.alloc(await kit.loadClass(className)), selector, args),
    );
  }
  #watch(storage: number, self: number): void {
    this.#views.set(storage, self);
    this.kit.parts.edited = (edited) => this.#toView(edited);
  }
  /** The view's text system, made on first use and wired as UIKit wires it. */
  async #system(self: number, owner: TextSystemOwner) {
    const { host, states } = this;
    const { objects } = states.get(self);
    if (!objects.storage) {
      const storage = await this.#create(STORAGE, "init");
      const madeManager = !objects.layoutManager,
        madeContainer = !objects.container;
      const manager = objects.layoutManager || (await this.#create(MANAGER, "init"));
      const container =
        objects.container ||
        (await this.#create(
          CONTAINER,
          "initWithSize:",
          [owner.contentWidth(self), FLOAT_MAX].map(floatBits),
        ));
      if (madeContainer) await host.send(container, "setWidthTracksTextView:", [1]);
      await host.send(storage, "addLayoutManager:", [manager]);
      await host.send(manager, "addTextContainer:", [container]);
      await states.hold(self, "storage", storage);
      await states.hold(self, "layoutManager", manager);
      await states.hold(self, "container", container);
      for (const created of [storage, madeManager ? manager : 0, madeContainer ? container : 0])
        if (created) await host.release(created);
      this.#watch(storage, self);
      await this.#toStorage(self);
    }
    return objects;
  }
  async #pass(self: number, move: () => Promise<void>): Promise<void> {
    if (this.#passing.has(self)) return;
    this.#passing.add(self);
    try {
      await move();
    } finally {
      this.#passing.delete(self);
    }
  }
  /** Puts new text of the view into its storage, whose highlighting then shows in the view. */
  async #toStorage(self: number): Promise<void> {
    const { host, states } = this;
    const storage = states.peek(self)?.objects.storage;
    if (!storage) return;
    const same = async (text: number) =>
      Boolean(await host.send(text, "isEqualToAttributedString:", [storage]));
    await this.#pass(self, async () => {
      const text = objectResult(await host.send(self, "attributedText"));
      if (!(await same(text))) await host.send(storage, "setAttributedString:", [text]);
      if (!(await same(text))) await this.#show(self, storage);
    });
  }
  async #show(self: number, storage: number): Promise<void> {
    const { host } = this;
    const copy = objectResult(await host.send(storage, "copy"));
    await host.send(self, "setAttributedText:", [copy]);
    await host.release(copy);
  }
  async #toView(storage: number): Promise<void> {
    const self = this.#views.get(storage);
    if (self) await this.#pass(self, () => this.#show(self, storage));
  }

  /** Adopts a container an app made, with the manager and storage behind it. */
  async #adopt(self: number, container: number): Promise<void> {
    const { states, host } = this;
    await states.hold(self, "container", container);
    const manager = objectResult(await host.send(container, "layoutManager"));
    if (!manager) return;
    await states.hold(self, "layoutManager", manager);
    const storage = objectResult(await host.send(manager, "textStorage"));
    if (!storage) return;
    await states.hold(self, "storage", storage);
    this.#watch(storage, self);
    await this.#toView(storage);
  }

  installView(className: string, owner: TextSystemOwner): void {
    const { host } = this;
    host.method(className, false, "textContainer", async (self) => {
      const { container } = await this.#system(self, owner);
      if (!(await host.send(container, "widthTracksTextView"))) return container;
      const [, height = 0] = await this.kit.sendStructure(container, "size", [], SIZE_WORDS);
      await host.send(
        container,
        "setSize:",
        [owner.contentWidth(self), floatFromBits(height)].map(floatBits),
      );
      return container;
    });
    host.method(className, false, "layoutManager", async (self) => {
      return (await this.#system(self, owner)).layoutManager;
    });
    host.method(className, false, "textStorage", async (self) => {
      return (await this.#system(self, owner)).storage;
    });
    host.method(className, false, "initWithFrame:textContainer:", async (self, args) => {
      const container = args(RECT_WORDS);
      await host.send(
        self,
        "initWithFrame:",
        Array.from({ length: RECT_WORDS }, (_, index) => args(index)),
      );
      if (container) await this.#adopt(self, container);
      return self;
    });
  }
}
