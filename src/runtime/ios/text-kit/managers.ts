import { styledRuns } from "../uikit/text/styling";
import { AttributedText } from "../uikit/text/attributed-model";
import { floatBits, floatFromBits } from "../abi/scalars";
import { Argument } from "../objc/host";
import { PROPOSED, type Containers } from "./containers";
import { Class, type Box, type GuestRange, type TextKitHost } from "./host";
import type { Links } from "./links";
import { plainRoom, type AskRoom, type LaidContainer } from "./rooms";
import { TextLayout } from "./text-layout";

const INVALIDATED = "layoutManagerDidInvalidateLayout:";
const COMPLETED = "layoutManager:didCompleteLayoutForTextContainer:atEnd:";
const BOX_WORDS = 4;
/** NSWritingDirectionNatural. */
const NATURAL = -1;

interface Laid {
  readonly layout: TextLayout;
  /** The attribute values the layout still needs for drawing. */
  readonly model: AttributedText;
}
/** NSLayoutManager's link to its text and containers, and the layout it keeps until they change. */
export class Managers {
  readonly #laid = new Map<number, Laid>();
  /** What stands for the text and containers that threads are laying out, until those change. */
  readonly #laying = new Map<number, symbol>();
  readonly #delegates = new Map<number, number>();
  readonly #settings = new Map<number, Map<string, number>>();
  constructor(
    readonly host: TextKitHost,
    readonly links: Links,
    private readonly containers: Containers,
  ) {
    host.service.hostClass(Class.Manager, "NSObject");
    this.#installLinks();
    this.#installInvalidation();
  }

  /** The current layout, made when it is first asked for. */
  async layout(self: number): Promise<TextLayout> {
    const known = this.#laid.get(self);
    if (known) return known.layout;
    // A thread that asks while another one's container waits cannot wait for that one's layout.
    const laying = this.#laying.get(self) ?? Symbol(Class.Manager);
    this.#laying.set(self, laying);
    const laid = await this.#lay(self);
    if (this.#laying.get(self) === laying) {
      this.#laying.delete(self);
      this.#laid.set(self, laid);
      await this.#announce(self, laid.layout);
      return laid.layout;
    }
    await this.#drop(laid);
    return (this.#laid.get(self) ?? laid).layout;
  }
  async #drop({ model }: Laid): Promise<void> {
    model.clear();
    await this.host.text.strings.release(model);
  }
  async #announce(self: number, layout: TextLayout): Promise<void> {
    const delegate = this.#delegates.get(self),
      containers = this.links.containersOf(self);
    if (!delegate) return;
    for (const container of containers) {
      const lines = layout.linesIn(container);
      if (!lines.length) break;
      const [start, length] = layout.rangeOf(lines),
        done = Number(start + length >= layout.length);
      await this.host.service.send(delegate, COMPLETED, [self, container, done], true);
    }
  }
  async #lay(self: number): Promise<Laid> {
    const { host, links } = this,
      { service, text } = host;
    const storage = links.storageOf(self),
      model = new AttributedText({ retain: (pointer) => service.retain(pointer) });
    const source = storage ? await text.strings.source(storage) : undefined;
    source?.copyInto(model, 0, source.length);
    const runs = await styledRuns(
      {
        read: host.read,
        send: (receiver, selector, args) => service.send(receiver, selector, args),
      },
      text.fonts,
      text.styles,
      model,
    );
    const containers = links
      .containersOf(self)
      .map((pointer): LaidContainer => ({ pointer, state: this.containers.get(pointer) }));
    const make = (ask: AskRoom) => new TextLayout(model.text, runs, containers, text.measure, ask);
    const asking = containers.some(({ pointer }) => host.overridden(pointer, PROPOSED));
    if (!asking) return { model, layout: make(plainRoom) };
    // Another thread may take a container away while it is asked.
    for (const { pointer } of containers) service.retain(pointer);
    try {
      return { model, layout: await this.#asked(make) };
    } finally {
      for (const { pointer } of containers) await service.release(pointer);
    }
  }
  /**
   * Containers of the app say where lines go one question at a time, so the layout runs again
   * with each answer until it has them all.
   */
  async #asked(make: (ask: AskRoom) => TextLayout): Promise<TextLayout> {
    const { host } = this,
      answers = new Map<string, readonly [Box, Box]>();
    for (;;) {
      let question: Parameters<AskRoom> | undefined;
      const layout = make((container, proposed, character) => {
        if (!host.overridden(container.pointer, PROPOSED))
          return plainRoom(container, proposed, character);
        const answer = answers.get([container.pointer, ...proposed, character].join());
        if (!answer) question ??= [container, proposed, character];
        return answer;
      });
      if (!question) return layout;
      const [container, proposed, character] = question;
      const answer = await host.withWords(BOX_WORDS, async (remaining): Promise<[Box, Box]> => {
        const [x = 0, y = 0, width = 0, height = 0] = await host.sendFloats(
          container.pointer,
          PROPOSED,
          [...proposed.map(floatBits), character, NATURAL, remaining],
          BOX_WORDS,
        );
        const word = (index: number) =>
          floatFromBits(host.read(remaining + index * Uint32Array.BYTES_PER_ELEMENT));
        return [
          [x, y, width, height],
          [word(0), word(1), word(1 + 1), word(BOX_WORDS - 1)],
        ];
      });
      answers.set([container.pointer, ...proposed, character].join(), answer);
    }
  }
  async invalidate(self: number): Promise<void> {
    const laid = this.#laid.get(self),
      laying = this.#laying.delete(self);
    if (!laid && !laying) return;
    this.#laid.delete(self);
    if (laid) await this.#drop(laid);
    const delegate = this.#delegates.get(self);
    if (delegate) await this.host.service.send(delegate, INVALIDATED, [self], true);
  }

  #installLinks(): void {
    const { host, links } = this,
      { service } = host;
    host.method(Class.Manager, "init", (self) => self);
    host.method(Class.Manager, "textStorage", (self) => links.storageOf(self));
    host.method(Class.Manager, "setTextStorage:", async (self, args) => {
      links.setStorage(self, args(Argument.First));
      await this.invalidate(self);
    });
    host.method(Class.Manager, "delegate", (self) => this.#delegates.get(self) ?? 0);
    host.method(Class.Manager, "setDelegate:", (self, args) => {
      this.#delegates.set(self, args(Argument.First));
    });
    host.method(Class.Manager, "textContainers", (self) => service.array(links.containersOf(self)));
    host.method(Class.Manager, "addTextContainer:", async (self, args) => {
      links.addContainer(self, args(Argument.First));
      await this.invalidate(self);
    });
    host.method(Class.Manager, "insertTextContainer:atIndex:", async (self, args) => {
      links.addContainer(self, args(Argument.First), args(Argument.Second));
      await this.invalidate(self);
    });
    host.method(Class.Manager, "removeTextContainerAtIndex:", async (self, args) => {
      const container = links.containersOf(self)[args(Argument.First)];
      if (container) await links.removeContainer(self, container);
      await this.invalidate(self);
    });
    host.method(Class.Manager, "dealloc", async (self) => {
      this.#delegates.delete(self);
      this.#settings.delete(self);
      await this.invalidate(self);
      await links.dropManager(self);
      service.destroy(self);
    });
  }

  /** Anything that changes lays the whole text out again, with the next question about it. */
  #installInvalidation(): void {
    const { host } = this;
    for (const selector of [
      "textContainerChangedGeometry:",
      "processEditingForTextStorage:edited:range:changeInLength:invalidatedRange:",
    ])
      host.method(Class.Manager, selector, (self) => this.invalidate(self));
    host.method(
      Class.Manager,
      "invalidateGlyphsForCharacterRange:changeInLength:actualCharacterRange:",
      async (self, args) => {
        host.storeRange(args(Argument.Fourth), [args(Argument.First), args(Argument.Second)]);
        await this.invalidate(self);
      },
    );
    host.method(
      Class.Manager,
      "invalidateLayoutForCharacterRange:actualCharacterRange:",
      async (self, args) => {
        host.storeRange(args(Argument.Third), [args(Argument.First), args(Argument.Second)]);
        await this.invalidate(self);
      },
    );
    for (const selector of [
      "ensureGlyphsForCharacterRange:",
      "ensureGlyphsForGlyphRange:",
      "ensureLayoutForCharacterRange:",
      "ensureLayoutForGlyphRange:",
      "ensureLayoutForTextContainer:",
      "ensureLayoutForBoundingRect:inTextContainer:",
    ])
      host.method(Class.Manager, selector, async (self) => {
        await this.layout(self);
      });
  }

  /** A property that only stores its value. */
  setting(getter: string, setter: string, initial: number): void {
    this.host.method(
      Class.Manager,
      getter,
      (self) => this.#settings.get(self)?.get(getter) ?? initial,
    );
    this.host.method(Class.Manager, setter, (self, args) => {
      const values = this.#settings.get(self) ?? new Map<string, number>();
      this.#settings.set(self, values.set(getter, args(Argument.First)));
    });
  }
  /** Defines a method that answers from the layout. */
  query(
    selector: string,
    answer: (
      layout: TextLayout,
      args: (index: number) => number,
      self: number,
    ) => number | bigint | void | Promise<number | void>,
  ): void {
    this.host.method(Class.Manager, selector, async (self, args) =>
      answer(await this.layout(self), args, self),
    );
  }
  queryBox(
    selector: string,
    answer: (
      layout: TextLayout,
      args: (index: number) => number,
      self: number,
    ) => readonly number[],
  ): void {
    this.host.floats(Class.Manager, selector, async (self, args) =>
      answer(await this.layout(self), args, self),
    );
  }
  queryRange(
    selector: string,
    answer: (layout: TextLayout, args: (index: number) => number, self: number) => GuestRange,
  ): void {
    this.host.range(Class.Manager, selector, async (self, args) =>
      answer(await this.layout(self), args, self),
    );
  }
}
