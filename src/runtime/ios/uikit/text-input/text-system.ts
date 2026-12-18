import { objectResult, type UIKitHost } from "../host";
import { RECT_WORDS } from "./constants";
import type { InputStates } from "./state";
import { CONTAINER, FLOAT_MAX, MANAGER, STORAGE, TextKit } from "./text-kit";

/** What a text view tells its text system. */
export interface TextSystemOwner {
  text(self: number): string;
  contentWidth(self: number): number;
}

/**
 * A minimal TextKit for UITextView: a storage that mirrors the view's text, a layout manager that
 * links storage and containers, and a container that has a size. Nothing here lays text out, and
 * edits made to the storage do not flow back into the view.
 */
export class TextSystem {
  private readonly kit: TextKit;
  constructor(
    private readonly host: UIKitHost,
    private readonly states: InputStates,
    superDealloc: (self: number) => unknown,
  ) {
    this.kit = new TextKit(host, superDealloc);
  }
  /** The view's text system, made on first use and wired as UIKit wires it. */
  private async system(self: number, owner: TextSystemOwner) {
    const { host, states } = this;
    const state = states.get(self);
    if (!state.objects.storage) {
      const text = host.string(owner.text(self));
      const storage = await this.kit.create(STORAGE, "initWithString:", [text]);
      const madeManager = !state.objects.layoutManager;
      const madeContainer = !state.objects.container;
      const manager = state.objects.layoutManager || (await this.kit.create(MANAGER, "init"));
      const container =
        state.objects.container || (await this.kit.create(CONTAINER, "initWithSize:", [0, 0]));
      if (madeContainer) {
        const settings = this.kit.container(container);
        settings.tracksWidth = true;
        settings.size = [owner.contentWidth(self), FLOAT_MAX];
      }
      await host.send(storage, "addLayoutManager:", [manager]);
      this.kit.attach(manager, container);
      await states.hold(self, "storage", storage);
      await states.hold(self, "layoutManager", manager);
      await states.hold(self, "container", container);
      for (const created of [storage, madeManager ? manager : 0, madeContainer ? container : 0])
        if (created) await host.release(created);
    }
    return state.objects;
  }

  /** Adopts a container an app made, with the manager and storage behind it. */
  async adopt(self: number, container: number): Promise<void> {
    const { states, host } = this;
    await states.hold(self, "container", container);
    const manager = this.kit.container(container).manager;
    if (!manager) return;
    await states.hold(self, "layoutManager", manager);
    const storage = this.kit.manager(manager).storage;
    if (storage) await states.hold(self, "storage", storage);
    if (!storage) return;
    await host.send(self, "setText:", [objectResult(await host.send(storage, "string"))]);
  }

  installView(className: string, owner: TextSystemOwner): void {
    const { host } = this;
    host.method(className, false, "textContainer", async (self) => {
      const { container } = await this.system(self, owner);
      const settings = this.kit.container(container);
      if (settings.tracksWidth) settings.size = [owner.contentWidth(self), settings.size[1]];
      return container;
    });
    host.method(className, false, "layoutManager", async (self) => {
      return (await this.system(self, owner)).layoutManager;
    });
    host.method(className, false, "textStorage", async (self) => {
      const { storage } = await this.system(self, owner);
      const text = owner.text(self);
      const current = objectResult(await host.send(storage, "string"));
      if (host.text(current) !== text) {
        const length = Number(await host.send(storage, "length"));
        await host.send(storage, "replaceCharactersInRange:withString:", [
          0,
          length,
          host.string(text),
        ]);
      }
      return storage;
    });
    host.method(className, false, "initWithFrame:textContainer:", async (self, args) => {
      const container = args(RECT_WORDS);
      await host.send(
        self,
        "initWithFrame:",
        Array.from({ length: RECT_WORDS }, (_, index) => args(index)),
      );
      if (container) await this.adopt(self, container);
      return self;
    });
  }
}
