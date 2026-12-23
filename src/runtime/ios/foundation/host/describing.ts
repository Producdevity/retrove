import { formatDarwin } from "../../libc/format";
import type { Eventually } from "../../libc/files/eventually";
import { describeCollection, type Describer } from "../collections/descriptions";
import { HEX_RADIX } from "./constants";
import type { FoundationBase, Helpers } from "./types";

const ROOT = "NSObject";
type Leaf = (pointer: number) => string;
type Describing = Pick<Helpers, "description" | "described" | "formatted" | "objectDescription">;

/** Object texts for NSLog, "%@" and -description, asking each object for its own. */
export function createDescribing(
  base: FoundationBase,
  entries: Helpers["entries"],
  numberText: Helpers["numberText"],
): Describing {
  const { state, isKind, text, items, cpu, utf8 } = base;
  /** What a value or collection reads as; undefined for an object that has to be asked. */
  const known = (pointer: number, leaf: Leaf): string | undefined => {
    if (state.numbers.has(pointer)) return numberText(pointer);
    if (isKind(pointer, "NSString")) return text(pointer);
    if (isKind(pointer, "NSURL")) return state.urls.get(pointer)?.href ?? "";
    const describer: Describer = {
      isKind,
      items,
      entries,
      text,
      leaf: (member) => known(member, leaf) ?? leaf(member),
    };
    return describeCollection(describer, pointer);
  };
  const plain: Leaf = (pointer) => {
    const { name, isClass } = base.identify(pointer);
    return isClass ? name : `<${name}: 0x${pointer.toString(HEX_RADIX)}>`;
  };
  const implementation = (cls: number) => base.lookup(cls, "description");
  /** Whether an object has only the description every object has, which needs no message. */
  const isPlain = (pointer: number): boolean => {
    const found = implementation(base.read(pointer));
    return typeof found === "function" && found === implementation(base.names.get(ROOT) ?? 0);
  };
  /** Renders once, and again when objects had to be asked for their text first. */
  const settle = (render: (leaf: Leaf) => string): Eventually<string> => {
    const texts = new Map<number, string>();
    const waiting = new Set<number>();
    const rendered = render((pointer) => {
      if (isPlain(pointer)) return plain(pointer);
      waiting.add(pointer);
      return "";
    });
    if (!waiting.size) return rendered;
    return (async () => {
      for (const pointer of waiting) {
        const value = await base.send(pointer, "description");
        texts.set(pointer, typeof value === "number" && value ? text(value) : "(null)");
      }
      return render((pointer) => texts.get(pointer) ?? plain(pointer));
    })();
  };
  return {
    description: (pointer) => known(pointer, plain) ?? plain(pointer),
    described: (pointer) => settle((leaf) => known(pointer, leaf) ?? leaf(pointer)),
    objectDescription: (pointer) => settle((leaf) => known(pointer, leaf) ?? plain(pointer)),
    formatted: (template, word) =>
      settle((leaf) => {
        const bytes = formatDarwin(
          cpu,
          utf8(template),
          word,
          (pointer) => known(pointer, leaf) ?? leaf(pointer),
        );
        return new TextDecoder().decode(Uint8Array.from(bytes, (char) => char.charCodeAt(0)));
      }),
  };
}
