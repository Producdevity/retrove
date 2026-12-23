import type { AttributedHost } from "./attributed-host";
import type { TextParts } from "./styles";
import { ATTRIBUTED, MUTABLE_ATTRIBUTED, type AttributedTools } from "./attributed-tools";

/** The class that stands for the part with the document readers and writers. */
export const DOCUMENTS_CLASS = "RetroveTextDocuments";
const READERS = [
  "initWithData:options:documentAttributes:error:",
  "initWithFileURL:options:documentAttributes:error:",
  "dataFromRange:documentAttributes:error:",
  "fileWrapperFromRange:documentAttributes:error:",
];
const CHANGERS = [
  "readFromData:options:documentAttributes:error:",
  "readFromFileURL:options:documentAttributes:error:",
];

/** The document methods of attributed strings, which download their part when first used. */
export function installDocuments(
  host: AttributedHost,
  { method }: AttributedTools,
  parts: TextParts,
): void {
  for (const [className, selectors] of [
    [ATTRIBUTED, READERS],
    [MUTABLE_ATTRIBUTED, CHANGERS],
  ] as const)
    for (const selector of selectors)
      method(className, selector, async (self, args) => {
        if (!parts.documents) await host.loadClass(DOCUMENTS_CLASS);
        // Without its download the part reads and writes no document.
        if (!parts.documents) return 0;
        const body = parts.documents.get(selector);
        if (!body) throw new Error(`No ${selector} in the text documents part.`);
        return body(self, args);
      });
}
