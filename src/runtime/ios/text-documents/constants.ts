/** The document constants, whose values keep the names AppKit gave them. */
export const DocumentType = {
  Plain: "NSPlainText",
  Rtf: "NSRTF",
  Rtfd: "NSRTFD",
  Html: "NSHTML",
} as const;
export const DocumentKey = {
  Type: "DocumentType",
  Encoding: "CharacterEncoding",
  Defaults: "DefaultAttributes",
} as const;

const ATTRIBUTES = `PaperSize PaperMargin ViewSize ViewZoom ViewMode ReadOnly BackgroundColor
HyphenationFactor DefaultTabInterval`.split(/\s+/u);

/** Every exported symbol with its value. */
export const DOCUMENT_STRINGS: ReadonlyMap<string, string> = new Map([
  ["_NSPlainTextDocumentType", DocumentType.Plain],
  ["_NSRTFTextDocumentType", DocumentType.Rtf],
  ["_NSRTFDTextDocumentType", DocumentType.Rtfd],
  ["_NSHTMLTextDocumentType", DocumentType.Html],
  ...[DocumentKey.Encoding, DocumentKey.Defaults, ...ATTRIBUTES].map(
    (key) => [`_NS${key}DocumentAttribute`, key] as const,
  ),
  ["_NSDocumentTypeDocumentAttribute", DocumentKey.Type],
  ["_NSDocumentTypeDocumentOption", DocumentKey.Type],
  ["_NSCharacterEncodingDocumentOption", DocumentKey.Encoding],
  ["_NSDefaultAttributesDocumentOption", DocumentKey.Defaults],
]);
