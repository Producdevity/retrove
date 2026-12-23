import { Argument } from "../objc/host";
import { delegateAccessors } from "../services/host";
import { fixAttributes } from "../uikit/text/attribute-fixing";
import { EDITED } from "../uikit/text/attributed-mutators";
import { AttributedText } from "../uikit/text/attributed-model";
import { MUTABLE_ATTRIBUTED } from "../uikit/text/attributed-tools";
import { Class, NOT_FOUND, type GuestRange, type TextKitHost } from "./host";
import type { Links } from "./links";

/** NSTextStorageEditActions. */
const Edited = { Attributes: 1, Characters: 2 } as const;
const REPLACE = "replaceCharactersInRange:withString:";
const SET_ATTRIBUTES = "setAttributes:range:";
const FIX = "fixAttributesInRange:";
export const StorageNotification = {
  Will: "NSTextStorageWillProcessEditingNotification",
  Did: "NSTextStorageDidProcessEditingNotification",
} as const;

interface Editing {
  /** How many beginEditing calls wait for their endEditing. */
  depth: number;
  mask: number;
  start: number;
  length: number;
  delta: number;
  processing: boolean;
}
const newEditing = (): Editing => ({
  ...{ depth: 0, mask: 0, start: 0, length: 0, delta: 0 },
  processing: false,
});

/** NSTextStorage: edits are collected, announced and passed on to the layout managers. */
export class Storages {
  readonly #editing = new Map<number, Editing>();
  readonly #delegates = new Map<number, number>();
  constructor(
    private readonly host: TextKitHost,
    private readonly links: Links,
  ) {
    host.service.hostClass(Class.Storage, MUTABLE_ATTRIBUTED);
    this.#installPrimitives();
    this.#installEditing();
    this.#installFixing();
    links.installStorage();
    delegateAccessors(host.service, Class.Storage, this.#delegates);
    host.method(Class.Storage, "dealloc", async (self) => {
      this.#editing.delete(self);
      this.#delegates.delete(self);
      await links.dropStorage(self);
      await host.service.deallocAs(MUTABLE_ATTRIBUTED, self);
    });
    host.text.strings.tools.linked.edited = (attributed, change) => {
      if (host.service.classNamed(Class.Storage) && this.#knows(attributed))
        this.#editedString(attributed, change);
    };
  }
  #state(self: number): Editing {
    let state = this.#editing.get(self);
    if (!state) this.#editing.set(self, (state = newEditing()));
    return state;
  }
  #knows(self: number): boolean {
    return this.#editing.has(self) || this.links.managersOf(self).length > 0;
  }
  /** Editing the mutable string cannot wait, so what follows from it comes with the next turn. */
  #editedString(self: number, change: { start: number; length: number; text: string }): void {
    const state = this.#state(self),
      delta = change.text.length - change.length;
    this.#record(state, Edited.Characters, [change.start, change.length], delta);
    this.host.service.retain(self);
    this.host.service.later(async () => {
      await this.#process(self);
      await this.host.service.release(self);
    });
  }
  /** Joins an edit with the ones before it; ranges are those of the text after the edits. */
  #record(state: Editing, mask: number, [start, length]: GuestRange, delta: number): void {
    const end = start + length + delta;
    if (state.mask) {
      const from = Math.min(state.start, start),
        to = Math.max(state.start + state.length + delta, end);
      state.start = from;
      state.length = to - from;
    } else {
      state.start = start;
      state.length = end - start;
    }
    state.mask |= mask;
    state.delta += delta;
  }
  async #process(self: number): Promise<void> {
    const state = this.#state(self);
    if (!state.mask || state.depth || state.processing) return;
    state.processing = true;
    try {
      await this.host.service.send(self, "processEditing");
    } finally {
      this.#editing.set(self, { ...newEditing(), depth: state.depth });
    }
    await this.host.text.styles.parts.edited?.(self);
  }

  #installPrimitives(): void {
    const { host } = this;
    host.method(Class.Storage, REPLACE, async (self, args) => {
      const words = [args(Argument.First), args(Argument.Second), args(Argument.Third)];
      const [start = 0, length = 0, string = 0] = words;
      await host.callHost(MUTABLE_ATTRIBUTED, REPLACE, self, words);
      const delta = (string ? host.service.text(string).length : 0) - length;
      await host.service.send(self, EDITED, [Edited.Characters, start, length, delta]);
    });
    host.method(Class.Storage, SET_ATTRIBUTES, async (self, args) => {
      const words = [args(Argument.First), args(Argument.Second), args(Argument.Third)];
      const [, start = 0, length = 0] = words;
      await host.callHost(MUTABLE_ATTRIBUTED, SET_ATTRIBUTES, self, words);
      await host.service.send(self, EDITED, [Edited.Attributes, start, length, 0]);
    });
  }

  #installEditing(): void {
    const { host } = this,
      { service } = host;
    host.method(Class.Storage, "beginEditing", (self) => {
      this.#state(self).depth++;
    });
    host.method(Class.Storage, "endEditing", async (self) => {
      const state = this.#state(self);
      if (state.depth) state.depth--;
      await this.#process(self);
    });
    host.method(Class.Storage, EDITED, async (self, args) => {
      this.#record(
        this.#state(self),
        args(Argument.First),
        [args(Argument.Second), args(Argument.Third)],
        args(Argument.Fourth) | 0,
      );
      await this.#process(self);
    });
    host.method(Class.Storage, "editedMask", (self) => this.#state(self).mask);
    host.method(Class.Storage, "changeInLength", (self) => this.#state(self).delta);
    host.range(Class.Storage, "editedRange", (self) => this.#range(self));
    host.method(Class.Storage, "processEditing", async (self) => {
      const tell = async (selector: string) => {
        const delegate = this.#delegates.get(self),
          { mask, delta } = this.#state(self);
        if (delegate)
          await service.send(delegate, selector, [self, mask, ...this.#range(self), delta], true);
      };
      await service.post(StorageNotification.Will, self);
      await tell("textStorage:willProcessEditing:range:changeInLength:");
      const [start, length] = this.#range(self);
      await service.send(self, "invalidateAttributesInRange:", [start, length]);
      await service.post(StorageNotification.Did, self);
      await tell("textStorage:didProcessEditing:range:changeInLength:");
      const { mask, delta } = this.#state(self),
        edited = this.#range(self);
      for (const manager of [...this.links.managersOf(self)])
        await service.send(
          manager,
          "processEditingForTextStorage:edited:range:changeInLength:invalidatedRange:",
          [self, mask, ...edited, delta, ...edited],
        );
    });
  }
  #range(self: number): GuestRange {
    const { mask, start, length } = this.#state(self);
    return mask ? [start, length] : [NOT_FOUND, 0];
  }

  /** Attributes are fixed as soon as they are invalidated. */
  #installFixing(): void {
    const { host } = this,
      { service, text } = host;
    host.method(Class.Storage, "fixesAttributesLazily", () => 0);
    host.method(Class.Storage, "ensureAttributesAreFixedInRange:", () => undefined);
    host.method(Class.Storage, "invalidateAttributesInRange:", async (self, args) => {
      const start = args(Argument.First),
        length = args(Argument.Second),
        model = await text.strings.source(self);
      if (!model || start >= NOT_FOUND || start + length > model.length) return;
      // Fixing goes through the app's primitives, so it only happens when something is wrong.
      const copy = new AttributedText({ retain: (pointer) => pointer });
      model.copyInto(copy, 0, model.length);
      fixAttributes(copy, start, start + length);
      if (!host.overridden(self, FIX) && copy.equals(model)) return;
      await service.send(self, FIX, [start, length]);
    });
  }
}
