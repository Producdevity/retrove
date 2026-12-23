export interface PdfName {
  readonly kind: "name";
  /** One character per byte. */
  readonly value: string;
}
export interface PdfString {
  readonly kind: "string";
  readonly bytes: Uint8Array;
}
export interface PdfArray {
  readonly kind: "array";
  readonly items: readonly PdfObject[];
}
export type PdfEntries = Map<string, PdfObject>;
export interface PdfDictionary {
  readonly kind: "dictionary";
  readonly entries: PdfEntries;
}
export interface PdfStream {
  readonly kind: "stream";
  readonly dictionary: PdfDictionary;
  /** The bytes as the file has them, already decrypted. */
  readonly raw: Uint8Array;
}
export interface PdfReference {
  readonly kind: "reference";
  readonly number: number;
  readonly generation: number;
}
export type PdfNumber =
  | { readonly kind: "integer"; readonly value: number }
  | { readonly kind: "real"; readonly value: number };
export type PdfObject =
  | { readonly kind: "null" }
  | { readonly kind: "boolean"; readonly value: boolean }
  | PdfNumber
  | PdfName
  | PdfString
  | PdfArray
  | PdfDictionary
  | PdfStream
  | PdfReference;
/** Bare words: the operators of content streams and the structure of files. */
export interface PdfOperator {
  readonly kind: "operator";
  readonly value: string;
}
export const NULL: PdfObject = { kind: "null" };

/** Follows references to the objects of one file. */
export interface Resolver {
  resolve(object: PdfObject | undefined): PdfObject;
}

export const pdfName = (value: string): PdfName => ({ kind: "name", value });
export const emptyDictionary = (): PdfDictionary => ({ kind: "dictionary", entries: new Map() });

const isNumber = (object: PdfObject): object is PdfNumber =>
  object.kind === "integer" || object.kind === "real";
export const numberValue = (object: PdfObject | undefined): number | undefined =>
  object && isNumber(object) ? object.value : undefined;

/** Reads the entries of a dictionary, following references. */
export class Fields {
  constructor(
    readonly resolver: Resolver,
    readonly dictionary: PdfDictionary,
  ) {}
  /** The unresolved entry. */
  entry(...names: string[]): PdfObject | undefined {
    for (const name of names) {
      const found = this.dictionary.entries.get(name);
      if (found) return found;
    }
    return undefined;
  }
  get(...names: string[]): PdfObject {
    return this.resolver.resolve(this.entry(...names));
  }
  number(...names: string[]): number | undefined {
    return numberValue(this.get(...names));
  }
  name(...names: string[]): string | undefined {
    const object = this.get(...names);
    return object.kind === "name" ? object.value : undefined;
  }
  flag(...names: string[]): boolean {
    const object = this.get(...names);
    return object.kind === "boolean" && object.value;
  }
  bytes(...names: string[]): Uint8Array | undefined {
    const object = this.get(...names);
    return object.kind === "string" ? object.bytes : undefined;
  }
  array(...names: string[]): PdfObject[] | undefined {
    return arrayItems(this.resolver, this.get(...names));
  }
  /** The numbers of an array, or undefined when it is missing or holds something else. */
  numbers(...names: string[]): number[] | undefined {
    return numberItems(this.resolver, this.get(...names));
  }
  fields(...names: string[]): Fields | undefined {
    return fieldsOf(this.resolver, this.get(...names));
  }
  stream(...names: string[]): PdfStream | undefined {
    const object = this.get(...names);
    return object.kind === "stream" ? object : undefined;
  }
}

export function arrayItems(resolver: Resolver, object: PdfObject): PdfObject[] | undefined {
  return object.kind === "array" ? object.items.map((item) => resolver.resolve(item)) : undefined;
}
export function numberItems(resolver: Resolver, object: PdfObject): number[] | undefined {
  const items = arrayItems(resolver, object)?.map(numberValue);
  const values = items?.filter((value) => value !== undefined);
  return values && values.length === items?.length ? values : undefined;
}
/** The fields of a dictionary or of a stream's dictionary. */
export function fieldsOf(resolver: Resolver, object: PdfObject | undefined): Fields | undefined {
  const found = resolver.resolve(object);
  if (found.kind === "dictionary") return new Fields(resolver, found);
  return found.kind === "stream" ? new Fields(resolver, found.dictionary) : undefined;
}
