import { read32 } from "../../memory/guest-memory";
import type { GuestImport } from "../libc/guest-imports";
import { wideArgument } from "./delayed-blocks";
import { BlockField } from "./block-runtime";
import { isSource, queueAt, type DispatchContext } from "./dispatch-context";
import { SourceType, type DispatchSource, type SourceHandler } from "./dispatch-source";
import { HandlerSlot, Sources } from "./dispatch-sources";

type Args = (index: number) => number;
const Create = { Type: 0, Handle: 1, Mask: 2, Queue: 3 } as const;
/** The 64-bit times follow one pointer, so each starts on an even word. */
const Timer = { Start: 2, Interval: 4 } as const;
const TYPE_CELL_BYTES = 4;
/** The DISPATCH_SOURCE_TYPE_* symbols; types that need descriptors, signals or processes are absent. */
const TYPE_SYMBOLS: ReadonlyMap<string, SourceType> = new Map([
  ["__dispatch_source_type_timer", SourceType.Timer],
  ["__dispatch_source_type_data_add", SourceType.DataAdd],
  ["__dispatch_source_type_data_or", SourceType.DataOr],
]);

/** The dispatch source imports, the data symbols that name source types and the timer poll. */
export function sourceImports(context: DispatchContext) {
  const { objects, scheduler, blocks, cpu } = context;
  const sources = new Sources(context);
  context.lifetime.onSourceDisposed = (source) => sources.forget(source);
  const data = new Map<string, number>();
  const types = new Map<number, SourceType>();
  for (const [symbol, type] of TYPE_SYMBOLS) {
    const cell = objects.heap.zero(TYPE_CELL_BYTES);
    data.set(symbol, cell);
    types.set(cell, type);
  }
  const sourceAt = (handle: number): DispatchSource => {
    const source = objects.find(handle, isSource);
    if (!source) throw new Error("Invalid guest dispatch source");
    return source;
  };
  const blockHandler = async (block: number): Promise<SourceHandler | undefined> => {
    if (!block) return undefined;
    const fn = read32(cpu, block + BlockField.Invoke);
    if (!fn) throw new Error("Invalid guest dispatch block");
    return { fn, block: await blocks.copy(block) };
  };
  const setBlock = (slot: HandlerSlot) => async (a: Args) =>
    sources.setHandler(sourceAt(a(0)), slot, await blockHandler(a(1)));
  const setFunction = (slot: HandlerSlot) => (a: Args) =>
    sources.setHandler(sourceAt(a(0)), slot, a(1) ? { fn: a(1), block: 0 } : undefined);
  const funcs: Record<string, GuestImport> = {
    _dispatch_source_create: (a) => {
      const type = types.get(a(Create.Type));
      const queue = a(Create.Queue) ? queueAt(context, a(Create.Queue)) : scheduler.defaultQueue;
      if (!type) return 0;
      return sources.create(type, a(Create.Handle), a(Create.Mask), queue).handle;
    },
    _dispatch_source_set_event_handler: setBlock(HandlerSlot.Event),
    _dispatch_source_set_event_handler_f: setFunction(HandlerSlot.Event),
    _dispatch_source_set_cancel_handler: setBlock(HandlerSlot.Cancel),
    _dispatch_source_set_cancel_handler_f: setFunction(HandlerSlot.Cancel),
    _dispatch_source_set_registration_handler: setBlock(HandlerSlot.Registration),
    _dispatch_source_set_registration_handler_f: setFunction(HandlerSlot.Registration),
    _dispatch_source_set_timer: (a) => {
      sources.setTimer(
        sourceAt(a(0)),
        wideArgument(a, Timer.Start),
        wideArgument(a, Timer.Interval),
      );
    },
    _dispatch_source_cancel: (a) => sources.cancel(sourceAt(a(0))),
    _dispatch_source_testcancel: (a) => Number(sourceAt(a(0)).cancelled),
    _dispatch_source_get_data: (a) => sourceAt(a(0)).delivered,
    _dispatch_source_get_handle: (a) => sourceAt(a(0)).sourceHandle,
    _dispatch_source_get_mask: (a) => sourceAt(a(0)).mask,
    _dispatch_source_merge_data: (a) => {
      sources.merge(sourceAt(a(0)), a(1));
    },
  };
  return { funcs, data, sources };
}
