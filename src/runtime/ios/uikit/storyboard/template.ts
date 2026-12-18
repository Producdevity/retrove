import { ExceptionName, GuestRaise } from "../../foundation/exceptions";
import { Argument } from "../../objc/host";
import { objectResult } from "../host";
import type { UiContext } from "../touch/context";
import { ACTION_SEGUES, Key, StoryboardClass, TEMPLATE_SEGUES } from "./names";

/** A segue as the compiled storyboard stores it, before it has a source and a destination. */
export interface SegueTemplate {
  /** The segue's identifier, or nil. */
  readonly identifier: number;
  /** The storyboard identifier of the destination controller. */
  readonly destination: string;
  readonly segueClass: string;
  /** The controller the segue starts from. */
  source: number;
}

/** The templates of a storyboard and the segue class each one creates. */
export class SegueTemplates {
  readonly #templates = new Map<number, SegueTemplate>();
  constructor(private readonly ctx: UiContext) {}

  get(template: number): SegueTemplate | undefined {
    return this.#templates.get(template);
  }

  async #string(coder: number, key: string): Promise<string> {
    const { ctx } = this;
    const value = objectResult(await ctx.send(coder, "decodeObjectForKey:", [ctx.string(key)]));
    return value ? ctx.text(value) : "";
  }

  async decode(self: number, coder: number): Promise<void> {
    const { ctx } = this;
    const action = await this.#string(coder, Key.Action);
    const named = await this.#string(coder, Key.SegueClass);
    const identifier = objectResult(
      await ctx.send(coder, "decodeObjectForKey:", [ctx.string(Key.Identifier)]),
    );
    this.#templates.set(self, {
      identifier: identifier ? ctx.retain(identifier) : 0,
      destination: await this.#string(coder, Key.Destination),
      segueClass:
        named || ACTION_SEGUES.get(action) || TEMPLATE_SEGUES.get(ctx.className(self)) || "",
      source: 0,
    });
  }

  async release(self: number): Promise<void> {
    const template = this.#templates.get(self);
    this.#templates.delete(self);
    if (template?.identifier) await this.ctx.releaseFromHost(template.identifier);
  }
}

export function installTemplateClasses(
  ctx: UiContext,
  templates: SegueTemplates,
  perform: (template: number, sender: number) => Promise<void>,
): void {
  const { method, hostClass } = ctx;
  const BASE = StoryboardClass.Template;
  hostClass(BASE, "NSObject");
  for (const name of TEMPLATE_SEGUES.keys()) hostClass(name, BASE);
  method(BASE, false, "initWithCoder:", async (self, args) => {
    await templates.decode(self, args(Argument.First));
    return self;
  });
  method(BASE, false, "identifier", (self) => templates.get(self)?.identifier ?? 0);
  method(BASE, false, "viewController", (self) => templates.get(self)?.source ?? 0);
  method(BASE, false, "setViewController:", (self, args) => {
    const template = templates.get(self);
    if (template) template.source = args(Argument.First);
  });
  method(BASE, false, "perform:", (self, args) => perform(self, args(Argument.First)));
  method(BASE, false, "dealloc", async (self) => {
    await templates.release(self);
    return ctx.deallocObject(self);
  });
}

export function missingSegue(identifier: string): GuestRaise {
  return new GuestRaise(
    ExceptionName.InvalidArgument,
    `Receiver has no segue with identifier '${identifier}'`,
  );
}
