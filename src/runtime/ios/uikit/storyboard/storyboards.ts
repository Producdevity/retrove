import { ExceptionName, GuestRaise } from "../../foundation/exceptions";
import type { StoryboardIndex } from "../nib/storyboard-files";
import { truthy } from "../gesture/arbitration";
import { objectResult } from "../host";
import { classPointer, type UiContext } from "../touch/context";
import { Key, STORYBOARD_PLACEHOLDER } from "./names";
import { missingSegue, SegueTemplates } from "./template";

const CONTROLLER = "UIViewController";
const STORYBOARD_PROPERTY = "storyboard";
const HEX = 16;

interface Loading {
  readonly storyboard: number;
  readonly directory: string;
}

/** Compiled storyboards, the controllers they instantiate and those controllers' segues. */
export class Storyboards {
  readonly templates: SegueTemplates;
  readonly #indexes = new Map<number, StoryboardIndex>();
  readonly #loading: Loading[] = [];
  readonly #segues = new Map<number, number[]>();
  readonly #externals = new Map<number, ReadonlyMap<string, number>>();
  constructor(private readonly ctx: UiContext) {
    this.templates = new SegueTemplates(ctx);
  }

  register(storyboard: number, index: StoryboardIndex): void {
    this.#indexes.set(storyboard, index);
  }

  unregister(storyboard: number): void {
    this.#indexes.delete(storyboard);
  }

  /** The directory of the storyboard being instantiated, for controllers decoded from it. */
  directory(): string | undefined {
    return this.#loading.at(-1)?.directory;
  }

  /** The objects a controller's view nib refers to by `UpstreamPlaceholder-N`. */
  externals(owner: number): ReadonlyMap<string, number> | undefined {
    return this.#externals.get(owner);
  }

  async instantiateInitial(storyboard: number): Promise<number> {
    const entry = this.#indexes.get(storyboard)?.entry;
    return entry ? this.instantiate(storyboard, entry) : 0;
  }

  async instantiate(storyboard: number, identifier: string): Promise<number> {
    const { ctx } = this;
    const index = this.#indexes.get(storyboard);
    const nib = index?.nibs.get(identifier);
    if (!index || !nib)
      throw new GuestRaise(
        ExceptionName.InvalidArgument,
        `Storyboard (<UIStoryboard: 0x${storyboard.toString(HEX)}>) doesn't contain a view controller with identifier '${identifier}'`,
      );
    this.#loading.push({ storyboard, directory: index.directory });
    try {
      const objects = await ctx
        .nibs()
        .file(`${index.directory}/${nib}.nib`, 0, new Map([[STORYBOARD_PLACEHOLDER, storyboard]]));
      const kind = classPointer(ctx.names, CONTROLLER);
      for (const object of ctx.collections.items(objects))
        if (object && objectResult(await ctx.send(object, "isKindOfClass:", [kind])))
          return ctx.autorelease(ctx.retain(object));
    } finally {
      this.#loading.pop();
    }
    throw new GuestRaise(
      ExceptionName.InternalInconsistency,
      `Storyboard nib '${nib}' contains no view controller.`,
    );
  }

  /** Keeps what a controller decoded from a storyboard: its storyboard, segues and nib objects. */
  async decoded(self: number, coder: number): Promise<void> {
    const { ctx } = this;
    const current = this.#loading.at(-1);
    if (current) await ctx.stored.hold(self, STORYBOARD_PROPERTY, current.storyboard);
    const segues = objectResult(
      await ctx.send(coder, "decodeObjectForKey:", [ctx.string(Key.Templates)]),
    );
    if (segues) this.#segues.set(self, ctx.collections.items(segues).map(ctx.retain));
    const table = objectResult(
      await ctx.send(coder, "decodeObjectForKey:", [ctx.string(Key.ExternalObjects)]),
    );
    if (table) this.#externals.set(self, await this.#table(table));
  }

  async #table(dictionary: number): Promise<ReadonlyMap<string, number>> {
    const { ctx } = this;
    const found = new Map<string, number>();
    const keys = objectResult(await ctx.send(dictionary, "allKeys"));
    for (const key of ctx.collections.items(keys))
      found.set(ctx.text(key), objectResult(await ctx.send(dictionary, "objectForKey:", [key])));
    return found;
  }

  async forget(controller: number): Promise<void> {
    this.#externals.delete(controller);
    const segues = this.#segues.get(controller) ?? [];
    this.#segues.delete(controller);
    for (const segue of segues) await this.ctx.releaseFromHost(segue);
  }

  /** The segue template of `controller` with `identifier`. */
  async template(controller: number, identifier: string): Promise<number> {
    for (const segue of this.#segues.get(controller) ?? []) {
      const name = this.templates.get(segue)?.identifier;
      if (name && this.ctx.text(name) === identifier) return segue;
    }
    throw missingSegue(identifier);
  }

  /** Creates the segue for a template, prepares the source with it and performs it. */
  async perform(controller: number, template: number, sender: number): Promise<void> {
    const { ctx } = this;
    const found = this.templates.get(template);
    const storyboard = ctx.stored.get(controller, STORYBOARD_PROPERTY);
    if (!found || !storyboard || !found.destination)
      throw new GuestRaise(
        ExceptionName.InvalidArgument,
        "Segue cannot be performed: it has no destination view controller.",
      );
    const destination = await this.instantiate(storyboard, found.destination);
    const cls = ctx.names.get(found.segueClass);
    if (!cls)
      throw new GuestRaise(
        ExceptionName.InvalidArgument,
        `Unknown segue class '${found.segueClass}'`,
      );
    const segue = objectResult(
      await ctx.send(ctx.alloc(cls), "initWithIdentifier:source:destination:", [
        found.identifier,
        controller,
        destination,
      ]),
    );
    try {
      await ctx.send(controller, "prepareForSegue:sender:", [segue, sender]);
      await ctx.send(segue, "perform");
    } finally {
      await ctx.releaseFromHost(segue);
    }
  }

  /** A segue fired from a control or the template itself: the source may veto it. */
  async trigger(template: number, sender: number): Promise<void> {
    const found = this.templates.get(template);
    const source = found?.source;
    if (!found || !source) return;
    const allowed = await this.ctx.send(
      source,
      "shouldPerformSegueWithIdentifier:sender:",
      [found.identifier, sender],
      true,
    );
    if (allowed === undefined || truthy(allowed)) await this.perform(source, template, sender);
  }
}
