import { Argument, FoundationClass, type FoundationHost } from "../objc/host";
import { CharacterSet, UNICODE_CHARACTER_LIMIT } from "./character-set";
const MUTABLE_CHARACTER_SET = "NSMutableCharacterSet";
export const URL_USER_EXTRA = "!$&'()*+,-.;=_~";
export const URL_HOST_EXTRA = "!$&'()*+,-.:;=[]_~";
export const URL_PATH_EXTRA = "!$&'()*+,-./:=@_~";
export const URL_QUERY_EXTRA = "!$&'()*+,-./:;=?@_~";
/** NSData conversion for the bitmap representation. */
export interface CharacterSetData {
  /** An autoreleased NSData holding the bytes. */
  create(bytes: Uint8Array): number;
  bytes(pointer: number): Uint8Array;
}
export interface CharacterSets {
  get(pointer: number): CharacterSet;
  create(set: CharacterSet): number;
  /** Gives an allocated object its characters. */
  assign(pointer: number, set: CharacterSet): void;
}
class CharacterSetObjects {
  private readonly sets = new Map<number, CharacterSet>();
  readonly base: number;
  readonly mutable: number;
  constructor(private readonly host: FoundationHost) {
    this.base = host.hostClass(FoundationClass.CharacterSet, FoundationClass.Object);
    this.mutable = host.hostClass(MUTABLE_CHARACTER_SET, FoundationClass.CharacterSet);
  }
  create(set: CharacterSet, cls = this.base): number {
    const pointer = this.host.alloc(cls);
    this.sets.set(pointer, set);
    return pointer;
  }
  get(pointer: number): CharacterSet {
    if (!pointer) return CharacterSet.empty();
    const set = this.sets.get(pointer);
    if (!set) throw new Error("Expected an NSCharacterSet.");
    return set;
  }
  replace(pointer: number, set: CharacterSet): void {
    this.sets.set(pointer, set);
  }
  destroy(pointer: number): void {
    this.sets.delete(pointer);
    this.host.destroy(pointer);
  }
}
/** Registered on both classes so a mutable receiver yields a mutable set. */
function installFactories(
  host: FoundationHost,
  objects: CharacterSetObjects,
  data: CharacterSetData,
): void {
  for (const cls of [FoundationClass.CharacterSet, MUTABLE_CHARACTER_SET]) {
    for (const [selector, make] of [
      ["decimalDigitCharacterSet", () => CharacterSet.decimal()],
      ["whitespaceCharacterSet", () => CharacterSet.whitespace()],
      ["whitespaceAndNewlineCharacterSet", () => CharacterSet.whitespaceAndNewline()],
      ["newlineCharacterSet", () => CharacterSet.newline()],
      ["controlCharacterSet", () => CharacterSet.control()],
      ["alphanumericCharacterSet", () => CharacterSet.alphanumeric()],
      ["letterCharacterSet", () => CharacterSet.letters()],
      ["punctuationCharacterSet", () => CharacterSet.punctuation()],
      ["capitalizedLetterCharacterSet", () => CharacterSet.capitalized()],
      ["lowercaseLetterCharacterSet", () => CharacterSet.lowercase()],
      ["uppercaseLetterCharacterSet", () => CharacterSet.uppercase()],
      ["symbolCharacterSet", () => CharacterSet.symbols()],
      ["illegalCharacterSet", () => CharacterSet.illegal()],
      ["nonBaseCharacterSet", () => CharacterSet.nonBase()],
      ["decomposableCharacterSet", () => CharacterSet.decomposable()],
      ["URLUserAllowedCharacterSet", () => CharacterSet.urlComponent(URL_USER_EXTRA)],
      ["URLPasswordAllowedCharacterSet", () => CharacterSet.urlComponent(URL_USER_EXTRA)],
      ["URLHostAllowedCharacterSet", () => CharacterSet.urlComponent(URL_HOST_EXTRA)],
      ["URLPathAllowedCharacterSet", () => CharacterSet.urlComponent(URL_PATH_EXTRA)],
      ["URLQueryAllowedCharacterSet", () => CharacterSet.urlComponent(URL_QUERY_EXTRA)],
      ["URLFragmentAllowedCharacterSet", () => CharacterSet.urlComponent(URL_QUERY_EXTRA)],
    ] as const)
      host.method(cls, true, selector, (self) => host.autorelease(objects.create(make(), self)));
    host.method(cls, true, "characterSetWithCharactersInString:", (self, args) =>
      host.autorelease(objects.create(CharacterSet.characters(host.text(args(0))), self)),
    );
    host.method(cls, true, "characterSetWithBitmapRepresentation:", (self, args) =>
      host.autorelease(objects.create(CharacterSet.fromBitmap(data.bytes(args(0))), self)),
    );
    host.method(cls, true, "characterSetWithRange:", (self, args) =>
      host.autorelease(objects.create(CharacterSet.range(args(0), args(1)), self)),
    );
  }
}
function installMutableMethods(host: FoundationHost, objects: CharacterSetObjects): void {
  for (const remove of [false, true]) {
    host.method(
      MUTABLE_CHARACTER_SET,
      false,
      (remove ? "remove" : "add") + "CharactersInString:",
      (self, args) => {
        const next = CharacterSet.characters(host.text(args(0))),
          previous = objects.get(self);
        objects.replace(self, remove ? previous.subtract(next) : previous.union(next));
      },
    );
    host.method(
      MUTABLE_CHARACTER_SET,
      false,
      (remove ? "remove" : "add") + "CharactersInRange:",
      (self, args) => {
        const next = CharacterSet.range(args(0), args(1)),
          previous = objects.get(self);
        objects.replace(self, remove ? previous.subtract(next) : previous.union(next));
      },
    );
  }
  for (const [selector, combine] of [
    ["formUnionWithCharacterSet:", (a: CharacterSet, b: CharacterSet) => a.union(b)],
    ["formIntersectionWithCharacterSet:", (a: CharacterSet, b: CharacterSet) => a.intersection(b)],
  ] as const)
    host.method(MUTABLE_CHARACTER_SET, false, selector, (self, args) =>
      objects.replace(self, combine(objects.get(self), objects.get(args(0)))),
    );
  host.method(MUTABLE_CHARACTER_SET, false, "invert", (self) =>
    objects.replace(self, objects.get(self).inverted()),
  );
  host.method(MUTABLE_CHARACTER_SET, false, "copy", (self) => objects.create(objects.get(self)));
}
export function installCharacterSets(host: FoundationHost, data: CharacterSetData): CharacterSets {
  const objects = new CharacterSetObjects(host);
  installFactories(host, objects, data);
  host.method(FoundationClass.CharacterSet, false, "bitmapRepresentation", (self) =>
    data.create(objects.get(self).bitmapRepresentation()),
  );
  installMutableMethods(host, objects);
  host.method(FoundationClass.CharacterSet, false, "init", (self) => {
    objects.replace(self, CharacterSet.empty());
    return self;
  });
  host.method(FoundationClass.CharacterSet, false, "characterIsMember:", (self, args) =>
    Number(objects.get(self).contains(String.fromCharCode(args(Argument.First)))),
  );
  host.method(FoundationClass.CharacterSet, false, "longCharacterIsMember:", (self, args) => {
    const code = args(0);
    return Number(
      code < UNICODE_CHARACTER_LIMIT && objects.get(self).contains(String.fromCodePoint(code)),
    );
  });
  host.method(FoundationClass.CharacterSet, false, "isSupersetOfSet:", (self, args) =>
    Number(objects.get(self).isSupersetOf(objects.get(args(0)))),
  );
  host.method(FoundationClass.CharacterSet, false, "hasMemberInPlane:", (self, args) =>
    Number(objects.get(self).hasMemberInPlane(args(0))),
  );
  host.method(FoundationClass.CharacterSet, false, "invertedSet", (self) =>
    host.autorelease(objects.create(objects.get(self).inverted())),
  );
  host.method(FoundationClass.CharacterSet, false, "copy", (self) => host.retain(self));
  host.method(FoundationClass.CharacterSet, false, "mutableCopy", (self) =>
    objects.create(objects.get(self), objects.mutable),
  );
  host.method(FoundationClass.CharacterSet, false, "dealloc", (self) => objects.destroy(self));
  return {
    create: (set) => objects.create(set),
    get: (pointer) => objects.get(pointer),
    assign: (pointer, set) => objects.replace(pointer, set),
  };
}
