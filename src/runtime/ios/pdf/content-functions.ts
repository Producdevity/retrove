import { QuartzTable } from "../../graphics/core-graphics/quartz-table";
import { fieldsOf, type Fields, type PdfObject } from "../../graphics/pdf/file/objects";
import type { GuestArguments } from "../objc/host";
import type { GuestFunctions } from "../objc/runtime-functions";
import { WORD_BYTES } from "../abi/scalars";
import type { Owner } from "./handles";
import type { PdfRuntime } from "./runtime";

export interface ContentStream {
  readonly owner: Owner;
  readonly streams: readonly PdfObject[];
  readonly bytes: () => Uint8Array;
  readonly resources: Fields | undefined;
  /** Where resources are looked for next. */
  readonly parent: ContentStream | undefined;
  /** The page or parent content that has to stay as long as this one. */
  readonly release: () => Promise<void> | void;
}
const StreamArgument = { Stream: 0, Resources: 1, Parent: 2 } as const;
const ResourceArgument = { Content: 0, Category: 1, Name: 2 } as const;

/** The CGPDFContentStreams. */
export const contentTable = (runtime: PdfRuntime): QuartzTable<ContentStream> =>
  new QuartzTable<ContentStream>(runtime.tables, ({ release }) => release());

/** CGPDFContentStream. */
export function contentFunctions(
  runtime: PdfRuntime,
  contents: QuartzTable<ContentStream>,
): GuestFunctions {
  const { handles, memory, host, pages, documents, text } = runtime,
    { guest } = host.core;
  const pageContent = (pointer: number): number => {
    const entry = pages.get(pointer),
      open = entry && documents.get(entry.document);
    if (!entry || !open) return 0;
    pages.retain(pointer);
    const { page } = entry;
    return contents.add({
      owner: open.owner,
      streams: page.streams,
      bytes: () => page.contents,
      resources: page.resources,
      parent: undefined,
      release: () => pages.release(pointer),
    });
  };
  const streamContent = (args: GuestArguments): number => {
    const held = handles.get(args(StreamArgument.Stream)),
      parent = contents.get(args(StreamArgument.Parent));
    if (held?.object.kind !== "stream") return 0;
    const { object, owner } = held;
    contents.retain(args(StreamArgument.Parent));
    return contents.add({
      ...{ owner, parent },
      streams: [object],
      bytes: () => owner.document.data(object)?.bytes ?? new Uint8Array(0),
      resources: fieldsOf(owner.document, handles.get(args(StreamArgument.Resources))?.object),
      release: () => contents.release(args(StreamArgument.Parent)),
    });
  };
  /** An array of pointers that it does not retain. */
  const plainArray = (values: readonly number[]): unknown => {
    const address = guest.heap.zero(Math.max(1, values.length) * WORD_BYTES);
    values.forEach((value, index) => memory.word(address + index * WORD_BYTES, value));
    try {
      return host.foundation.cf.funcs._CFArrayCreate?.(
        (index) => [0, address, values.length][index] ?? 0,
      );
    } finally {
      guest.heap.free(address);
    }
  };
  return {
    _CGPDFContentStreamCreateWithPage: (args) => pageContent(args(0)),
    _CGPDFContentStreamCreateWithStream: streamContent,
    _CGPDFContentStreamRetain: (args) => contents.retain(args(0)),
    _CGPDFContentStreamRelease: (args) => contents.release(args(0)),
    _CGPDFContentStreamGetStreams: (args) => {
      const content = contents.get(args(0));
      return content
        ? plainArray(content.streams.map((stream) => content.owner.pointer(stream)))
        : 0;
    },
    _CGPDFContentStreamGetResource: (args) => {
      if (!args(ResourceArgument.Category) || !args(ResourceArgument.Name)) return 0;
      const category = text(args(ResourceArgument.Category)),
        name = text(args(ResourceArgument.Name));
      let content = contents.get(args(ResourceArgument.Content));
      for (; content; content = content.parent) {
        const found = content.resources?.fields(category)?.entry(name);
        if (found) return content.owner.pointer(content.owner.document.resolve(found));
      }
      return 0;
    },
  };
}
