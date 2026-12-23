import { type PdfArray, type PdfDictionary, type PdfObject } from "../../graphics/pdf/file/objects";
import type { GuestArguments } from "../objc/host";
import type { GuestFunctions } from "../objc/runtime-functions";
import type { HeldObject, Owner } from "./handles";
import type { PdfRuntime } from "./runtime";
import { documentDate, documentText } from "./texts";
import { storeValue, TYPED_READS, typeOf } from "./values";

const ReadArgument = { Container: 0, Key: 1, Value: 2 } as const;
const Apply = { Dictionary: 0, Function: 1, Info: 2 } as const;
/** CGPDFDataFormat. */
const DataFormat = { raw: 0, jpeg: 1, jpeg2000: 2 } as const;

/** CGPDFArray and CGPDFDictionary. */
export function containerFunctions(runtime: PdfRuntime): GuestFunctions {
  const { handles, memory, text } = runtime;
  type Found = { readonly object: PdfObject; readonly owner: Owner } | undefined;
  const dictionaryOf = (held: HeldObject | undefined): PdfDictionary | undefined =>
    held?.object.kind === "dictionary" ? held.object : undefined;
  const arrayOf = (held: HeldObject | undefined): PdfArray | undefined =>
    held?.object.kind === "array" ? held.object : undefined;
  const entry = (args: GuestArguments): Found => {
    const held = handles.get(args(ReadArgument.Container)),
      dictionary = dictionaryOf(held),
      found =
        dictionary &&
        args(ReadArgument.Key) &&
        dictionary.entries.get(text(args(ReadArgument.Key)));
    return held && found
      ? { object: held.owner.document.resolve(found), owner: held.owner }
      : undefined;
  };
  const item = (args: GuestArguments): Found => {
    const held = handles.get(args(ReadArgument.Container)),
      found = arrayOf(held)?.items[args(ReadArgument.Key)];
    return held && found
      ? { object: held.owner.document.resolve(found), owner: held.owner }
      : undefined;
  };
  const reads = (prefix: string, find: (args: GuestArguments) => Found): GuestFunctions => ({
    ...Object.fromEntries(
      TYPED_READS.map(([name, type]) => [
        `${prefix}${name}`,
        (args: GuestArguments) => {
          const found = find(args);
          return Number(
            found !== undefined &&
              storeValue(memory, found.owner, found.object, type, args(ReadArgument.Value)),
          );
        },
      ]),
    ),
    [`${prefix}Object`]: (args: GuestArguments) => {
      const found = find(args);
      if (!found) return 0;
      if (args(ReadArgument.Value))
        memory.word(args(ReadArgument.Value), found.owner.pointer(found.object));
      return 1;
    },
  });
  return {
    ...reads("_CGPDFDictionaryGet", entry),
    ...reads("_CGPDFArrayGet", item),
    _CGPDFArrayGetNull: (args) => Number(item(args)?.object.kind === "null"),
    _CGPDFArrayGetCount: (args) => arrayOf(handles.get(args(0)))?.items.length ?? 0,
    _CGPDFDictionaryGetCount: (args) => dictionaryOf(handles.get(args(0)))?.entries.size ?? 0,
    _CGPDFDictionaryApplyFunction: async (args) => {
      const held = handles.get(args(Apply.Dictionary)),
        dictionary = dictionaryOf(held);
      if (!held || !dictionary || !args(Apply.Function)) return;
      const { owner } = held;
      for (const [name, value] of [...dictionary.entries])
        await runtime.callGuest(args(Apply.Function), [
          owner.text(name),
          owner.pointer(owner.document.resolve(value)),
          args(Apply.Info),
        ]);
    },
  };
}

/** CGPDFObject, stream and string. */
export function valueFunctions(runtime: PdfRuntime): GuestFunctions {
  const { handles, memory } = runtime;
  const string = (pointer: number): Uint8Array | undefined => {
    const object = handles.get(pointer)?.object;
    return object?.kind === "string" ? object.bytes : undefined;
  };
  return {
    _CGPDFObjectGetType: (args) => {
      const held = handles.get(args(0));
      return held ? typeOf(held.object) : 0;
    },
    _CGPDFObjectGetValue: (args) => {
      const held = handles.get(args(0));
      return Number(
        held !== undefined &&
          storeValue(memory, held.owner, held.object, args(1), args(ReadArgument.Value)),
      );
    },
    _CGPDFStreamGetDictionary: (args) => {
      const held = handles.get(args(0));
      return held?.object.kind === "stream" ? held.owner.pointer(held.object.dictionary) : 0;
    },
    _CGPDFStreamCopyData: (args) => {
      const held = handles.get(args(0));
      const data =
        held?.object.kind === "stream" ? held.owner.document.data(held.object) : undefined;
      if (!data) return 0;
      if (args(1)) memory.word(args(1), DataFormat[data.format]);
      return runtime.create(data.bytes.slice());
    },
    _CGPDFStringGetLength: (args) => string(args(0))?.length ?? 0,
    _CGPDFStringGetBytePtr: (args) => {
      const held = handles.get(args(0));
      return held?.object.kind === "string" ? held.owner.bytes(held.object.bytes) : 0;
    },
    _CGPDFStringCopyTextString: (args) => {
      const bytes = string(args(0));
      return bytes ? runtime.create(documentText(bytes)) : 0;
    },
    _CGPDFStringCopyDate: (args) => {
      const bytes = string(args(0)),
        date = bytes && documentDate(documentText(bytes));
      return date ? runtime.create(date) : 0;
    },
  };
}
