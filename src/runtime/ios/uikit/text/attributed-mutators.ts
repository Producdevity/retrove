import { Argument, type GuestArguments } from "../../objc/host";
import { overridden, type AttributedHost } from "./attributed-host";
import { AttributedText } from "./attributed-model";
import { MUTABLE_ATTRIBUTED, type AttributedTools } from "./attributed-tools";
import { fixAttributes } from "./attribute-fixing";

/** What a mutation touched: `removed` characters at `start` became `added` ones. */
interface Change {
  readonly start: number;
  readonly removed: number;
  readonly added: number;
  /** Whether characters changed, and not only their attributes. */
  readonly characters: boolean;
}
type Mutation = (model: AttributedText, args: GuestArguments) => Change | Promise<Change>;

const characters = (start: number, removed: number, added: number): Change => ({
  ...{ start, removed, added },
  characters: true,
});
const attributes = (start: number, length: number): Change => ({
  ...{ start, removed: length, added: length },
  characters: false,
});
/** NSTextStorage has this method, and its edits all go through the two primitives. */
export const EDITED = "edited:range:changeInLength:";
const REPLACE = "replaceCharactersInRange:withString:";
const SET_ATTRIBUTES = "setAttributes:range:";
const PRIMITIVES: readonly string[] = [REPLACE, SET_ATTRIBUTES];

/** Repeats a mutation on a string that stores its own text, through the methods it overrides. */
async function replay(
  host: AttributedHost,
  tools: AttributedTools,
  self: number,
  mutation: (model: AttributedText) => Change | Promise<Change>,
): Promise<void> {
  const current = await tools.source(self),
    copy = new AttributedText({ retain: (pointer) => host.retain(pointer) });
  current.copyInto(copy, 0, current.length);
  const change = await mutation(copy),
    end = change.start + change.added;
  await host.send(self, "beginEditing");
  if (change.characters)
    await host.send(self, REPLACE, [
      change.start,
      change.removed,
      host.string(copy.text.slice(change.start, end)),
    ]);
  let position = 0;
  for (const run of [...copy.runs]) {
    const from = Math.max(position, change.start),
      to = Math.min(position + run.length, end);
    if (from < to)
      await host.send(self, SET_ATTRIBUTES, [
        await tools.dictionary(run.attributes),
        from,
        to - from,
      ]);
    position += run.length;
  }
  await host.send(self, "endEditing");
  copy.clear();
  await tools.flush(copy);
}

/** The selectors that change an attributed string. */
export function installMutators(host: AttributedHost, tools: AttributedTools): void {
  const { linked, get, flush } = tools;
  const derived = (self: number, selector: string): boolean =>
    !PRIMITIVES.includes(selector) &&
    (overridden(host, self, REPLACE) || host.lookup(host.read(self), EDITED) !== null);
  const mutate = (selector: string, mutation: Mutation) =>
    tools.method(MUTABLE_ATTRIBUTED, selector, async (self, args) => {
      if (derived(self, selector))
        return replay(host, tools, self, (model) => mutation(model, args));
      const model = get(self);
      await mutation(model, args);
      linked.refresh(self);
      await flush(model);
    });
  installCharacterMutators(host, tools, mutate);
  installAttributeMutators(host, tools, mutate);
  for (const selector of ["beginEditing", "endEditing"])
    tools.method(MUTABLE_ATTRIBUTED, selector, () => undefined);
}
type Mutate = (selector: string, mutation: Mutation) => void;

function installCharacterMutators(
  host: AttributedHost,
  { source, checked }: AttributedTools,
  mutate: Mutate,
): void {
  mutate(REPLACE, (model, args) => {
    const start = args(Argument.First),
      length = args(Argument.Second),
      text = args(Argument.Third) ? host.text(args(Argument.Third)) : "";
    checked(model, start, length);
    model.replace(start, length, text);
    return characters(start, length, text.length);
  });
  mutate("replaceCharactersInRange:withAttributedString:", async (model, args) => {
    const start = args(Argument.First),
      length = args(Argument.Second);
    checked(model, start, length);
    const added = await source(args(Argument.Third));
    model.replace(start, length, added.text, added);
    return characters(start, length, added.length);
  });
  mutate("deleteCharactersInRange:", (model, args) => {
    const start = args(Argument.First),
      length = args(Argument.Second);
    checked(model, start, length);
    model.replace(start, length, "");
    return characters(start, length, 0);
  });
  mutate("appendAttributedString:", async (model, args) => {
    const added = await source(args(Argument.First)),
      start = model.length;
    model.replace(start, 0, added.text, added);
    return characters(start, 0, model.length - start);
  });
  mutate("insertAttributedString:atIndex:", async (model, args) => {
    const start = args(Argument.Second);
    checked(model, start, 0);
    const added = await source(args(Argument.First)),
      before = model.length;
    model.replace(start, 0, added.text, added);
    return characters(start, 0, model.length - before);
  });
  mutate("setAttributedString:", async (model, args) => {
    const added = await source(args(Argument.First)),
      before = model.length;
    const copy = new AttributedText({ retain: (pointer) => host.retain(pointer) });
    added.copyInto(copy, 0, added.length);
    model.replace(0, before, copy.text, copy);
    copy.clear();
    model.dropped.push(...copy.takeDropped());
    return characters(0, before, model.length);
  });
}

function installAttributeMutators(
  host: AttributedHost,
  { checked, readAttributes }: AttributedTools,
  mutate: Mutate,
): void {
  mutate(SET_ATTRIBUTES, async (model, args) => {
    const start = args(Argument.Second),
      length = args(Argument.Third);
    checked(model, start, length);
    model.setAttributes(start, length, await readAttributes(args(Argument.First)));
    return attributes(start, length);
  });
  mutate("addAttributes:range:", async (model, args) => {
    const start = args(Argument.Second),
      length = args(Argument.Third);
    checked(model, start, length);
    model.add(start, length, await readAttributes(args(Argument.First)));
    return attributes(start, length);
  });
  mutate("addAttribute:value:range:", (model, args) => {
    const start = args(Argument.Third),
      length = args(Argument.Fourth);
    checked(model, start, length);
    model.add(start, length, new Map([[host.text(args(Argument.First)), args(Argument.Second)]]));
    return attributes(start, length);
  });
  mutate("removeAttribute:range:", (model, args) => {
    const start = args(Argument.Second),
      length = args(Argument.Third);
    checked(model, start, length);
    model.remove(start, length, host.text(args(Argument.First)));
    return attributes(start, length);
  });
  mutate("fixAttributesInRange:", (model, args) => {
    const start = args(Argument.First),
      length = args(Argument.Second);
    checked(model, start, length);
    const [from, to] = fixAttributes(model, start, start + length);
    return attributes(from, to - from);
  });
}
