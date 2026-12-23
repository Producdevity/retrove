import { PdfDocument } from "../../graphics/pdf/file/document";
import { Permission } from "../../graphics/pdf/file/security";
import { quartzTypeId } from "../abi/type-ids";
import type { GuestArguments } from "../objc/host";
import type { GuestFunctions } from "../objc/runtime-functions";
import type { OpenDocument, PdfRuntime } from "./runtime";

export function openPdf(runtime: PdfRuntime, bytes: Uint8Array | undefined): number {
  if (!bytes) return 0;
  try {
    return runtime.open(PdfDocument.open(bytes));
  } catch {
    // A damaged file is no document.
    return 0;
  }
}
/** CGPDFDocument. */
export function documentFunctions(runtime: PdfRuntime): GuestFunctions {
  const { documents, pages, memory, host } = runtime;
  const read =
    <T>(use: (open: OpenDocument, args: GuestArguments) => T, missing: T) =>
    (args: GuestArguments): T => {
      const open = documents.get(args(0));
      return open ? use(open, args) : missing;
    };
  const dictionary = ({ document, owner }: OpenDocument, name: string) => {
    const fields = document.trailer.fields(name);
    return fields && document.unlocked ? owner.pointer(fields.dictionary) : 0;
  };
  const password = (address: number) => host.core.memory.cStringBytes(address);
  return {
    _CGPDFDocumentCreateWithURL: async (args) => {
      const { parts } = runtime,
        path = parts && args(0) ? await parts.urlPath(args(0)) : null;
      return openPdf(runtime, path === null ? undefined : await parts?.readFile(path));
    },
    _CGPDFDocumentCreateWithProvider: (args) =>
      openPdf(runtime, runtime.parts?.providerBytes(args(0))),
    _CGPDFDocumentRetain: (args) => documents.retain(args(0)),
    _CGPDFDocumentRelease: (args) => documents.release(args(0)),
    _CGPDFDocumentGetTypeID: () => quartzTypeId("CGPDFDocument"),
    _CGPDFDocumentGetVersion: read(({ document }, args) => {
      document.version.forEach((part, index) => {
        if (args(index + 1)) memory.word(args(index + 1), part);
      });
    }, undefined),
    _CGPDFDocumentIsEncrypted: read(({ document }) => Number(document.encrypted), 0),
    _CGPDFDocumentIsUnlocked: read(({ document }) => Number(document.unlocked), 0),
    _CGPDFDocumentUnlockWithPassword: read(
      ({ document }, args) =>
        Number(args(1) ? document.unlock(password(args(1))) : document.unlocked),
      0,
    ),
    _CGPDFDocumentAllowsPrinting: read(
      ({ document }) => Number(document.allows(Permission.Print)),
      0,
    ),
    _CGPDFDocumentAllowsCopying: read(
      ({ document }) => Number(document.allows(Permission.Copy)),
      0,
    ),
    _CGPDFDocumentGetNumberOfPages: read(({ document }) => document.pages.length, 0),
    _CGPDFDocumentGetPage: read((open, args) => {
      const number = args(1),
        known = open.pages.get(number);
      if (known) return known;
      const page = open.document.pages[number - 1];
      if (!page) return 0;
      const pointer = pages.add(page, args(0));
      open.pages.set(number, pointer);
      return pointer;
    }, 0),
    _CGPDFDocumentGetCatalog: read((open) => dictionary(open, "Root"), 0),
    _CGPDFDocumentGetInfo: read((open) => dictionary(open, "Info"), 0),
    _CGPDFDocumentGetID: read(({ document, owner }) => {
      const identifier = document.trailer.get("ID");
      return identifier.kind === "array" ? owner.pointer(identifier) : 0;
    }, 0),
  };
}
