import { ExceptionName, GuestRaise } from "../exceptions";
import { Argument } from "../../objc/host";
import { readString } from "../../../memory/guest-memory";
import { comparisonOrder, mergeSorted } from "../host/sorting";
import type { FoundationContext } from "../host/types";
import { invokeBlock } from "./members";

const DESCRIPTOR = "NSSortDescriptor";
const DEFAULT_SELECTOR = "compare:";
const ASCENDING_ORDER = 1;
const BOOL_MASK = 0xff;

interface Descriptor {
  readonly key: string | undefined;
  readonly ascending: boolean;
  readonly selector: number;
  readonly comparator: number;
}

/** Orders `list` by the descriptors in turn; ties keep their original order. */
export function sortWithDescriptors(
  ctx: FoundationContext,
  list: readonly number[],
  descriptors: readonly number[],
): Promise<number[]> {
  return mergeSorted(list, async (left, right) => {
    for (const descriptor of descriptors) {
      const order = comparisonOrder(
        await ctx.send(descriptor, "compareObject:toObject:", [left, right]),
      );
      if (order) return order;
    }
    return 0;
  });
}

export function installSortDescriptors(ctx: FoundationContext): void {
  const { method } = ctx;
  ctx.hostClass(DESCRIPTOR, "NSObject");
  const stored = new Map<number, Descriptor>();
  const keyText = (pointer: number) => (pointer ? ctx.text(pointer) : undefined);
  const configure = async (
    self: number,
    key: number,
    ascending: number,
    selector: number,
    comparator: number,
  ): Promise<number> => {
    if (key && !ctx.isKind(key, "NSString"))
      throw new GuestRaise(ExceptionName.InvalidArgument, "key must be a string");
    const copied = comparator ? await ctx.getDispatch()?.copy(comparator) : 0;
    stored.set(self, {
      key: keyText(key),
      ascending: Boolean(ascending & BOOL_MASK),
      selector,
      comparator: copied ?? comparator,
    });
    return self;
  };
  const defaultSelectorPointer = () => ctx.selector(DEFAULT_SELECTOR);
  const variants: [
    string,
    (args: (index: number) => number) => [number, number, number, number],
  ][] = [
    ["WithKey:ascending:", (a) => [a(0), a(1), defaultSelectorPointer(), 0]],
    ["WithKey:ascending:selector:", (a) => [a(0), a(1), a(Argument.Third), 0]],
    [
      "WithKey:ascending:comparator:",
      (a) => [a(0), a(1), defaultSelectorPointer(), a(Argument.Third)],
    ],
  ];
  for (const [suffix, words] of variants) {
    method(DESCRIPTOR, false, "init" + suffix, (self, args) => configure(self, ...words(args)));
    method(DESCRIPTOR, true, "sortDescriptor" + suffix, async (cls, args) => {
      const self = ctx.alloc(cls);
      await configure(self, ...words(args));
      return ctx.autorelease(self);
    });
  }
  installDescriptorMembers(ctx, stored);
}

function installDescriptorMembers(ctx: FoundationContext, stored: Map<number, Descriptor>): void {
  const { method, h } = ctx;
  const field = (self: number): Descriptor => {
    const descriptor = stored.get(self);
    if (!descriptor) throw new Error("NSSortDescriptor was not initialized");
    return descriptor;
  };
  method(DESCRIPTOR, false, "key", (self) => {
    const { key } = field(self);
    return key === undefined ? 0 : ctx.string(key);
  });
  method(DESCRIPTOR, false, "ascending", (self) => Number(field(self).ascending));
  method(DESCRIPTOR, false, "selector", (self) => field(self).selector);
  method(DESCRIPTOR, false, "comparator", (self) => field(self).comparator);
  method(DESCRIPTOR, false, "allowEvaluation", () => undefined);
  method(DESCRIPTOR, false, "reversedSortDescriptor", async (self) => {
    const { key, ascending, selector, comparator } = field(self);
    const copy = ctx.alloc(h.classPointer(DESCRIPTOR));
    stored.set(copy, {
      key,
      ascending: !ascending,
      selector,
      comparator: comparator ? ((await ctx.getDispatch()?.copy(comparator)) ?? comparator) : 0,
    });
    return ctx.autorelease(copy);
  });
  method(DESCRIPTOR, false, "compareObject:toObject:", async (self, args) => {
    const { key, ascending, selector, comparator } = field(self);
    const value = (object: number): Promise<number> =>
      key === undefined
        ? Promise.resolve(object)
        : ctx.send(object, "valueForKeyPath:", [ctx.string(key)]).then(Number);
    const left = await value(args(0)),
      right = await value(args(1));
    const order = comparator
      ? comparisonOrder(await invokeBlock(ctx, comparator, [left, right]))
      : comparisonOrder(await ctx.send(left, readString(ctx.cpu, selector), [right]));
    return Math.sign(order) * (ascending ? ASCENDING_ORDER : -ASCENDING_ORDER);
  });
  method(DESCRIPTOR, false, "dealloc", async (self) => {
    const { comparator } = field(self);
    stored.delete(self);
    if (comparator) await ctx.getDispatch()?.release(comparator);
    ctx.destroy(self);
  });
}
