/** NSTextCheckingType. */
export const CheckingType = {
  Orthography: 1n,
  Spelling: 2n,
  Grammar: 4n,
  Date: 8n,
  Address: 16n,
  Link: 32n,
  Quote: 64n,
  Dash: 128n,
  Replacement: 256n,
  Correction: 512n,
  RegularExpression: 1024n,
  PhoneNumber: 2048n,
  TransitInformation: 4096n,
} as const;
export const ObjectProperty = [
  "URL",
  "phoneNumber",
  "date",
  "timeZone",
  "addressComponents",
  "components",
  "replacementString",
  "orthography",
  "alternativeStrings",
  "grammarDetails",
  "regularExpression",
] as const;
export type ObjectName = (typeof ObjectProperty)[number];
export type CheckingObjects = Readonly<Partial<Record<ObjectName, number>>>;

export interface Factory {
  readonly selector: string;
  readonly type: bigint;
  /** The objects that follow the range argument, in order. */
  readonly objects: readonly ObjectName[];
}
export const FACTORIES: readonly Factory[] = [
  {
    selector: "orthographyCheckingResultWithRange:orthography:",
    type: CheckingType.Orthography,
    objects: ["orthography"],
  },
  { selector: "spellCheckingResultWithRange:", type: CheckingType.Spelling, objects: [] },
  {
    selector: "grammarCheckingResultWithRange:details:",
    type: CheckingType.Grammar,
    objects: ["grammarDetails"],
  },
  { selector: "dateCheckingResultWithRange:date:", type: CheckingType.Date, objects: ["date"] },
  {
    selector: "addressCheckingResultWithRange:components:",
    type: CheckingType.Address,
    objects: ["addressComponents"],
  },
  { selector: "linkCheckingResultWithRange:URL:", type: CheckingType.Link, objects: ["URL"] },
  {
    selector: "quoteCheckingResultWithRange:replacementString:",
    type: CheckingType.Quote,
    objects: ["replacementString"],
  },
  {
    selector: "dashCheckingResultWithRange:replacementString:",
    type: CheckingType.Dash,
    objects: ["replacementString"],
  },
  {
    selector: "replacementCheckingResultWithRange:replacementString:",
    type: CheckingType.Replacement,
    objects: ["replacementString"],
  },
  {
    selector: "correctionCheckingResultWithRange:replacementString:",
    type: CheckingType.Correction,
    objects: ["replacementString"],
  },
  {
    selector: "correctionCheckingResultWithRange:replacementString:alternativeStrings:",
    type: CheckingType.Correction,
    objects: ["replacementString", "alternativeStrings"],
  },
  {
    selector: "phoneNumberCheckingResultWithRange:phoneNumber:",
    type: CheckingType.PhoneNumber,
    objects: ["phoneNumber"],
  },
  {
    selector: "transitInformationCheckingResultWithRange:components:",
    type: CheckingType.TransitInformation,
    objects: ["components"],
  },
];
