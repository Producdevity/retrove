import { decodeBase64, encodeBase64 } from "../../foundation/data-base64";
import { Argument } from "../../objc/host";
import { AddressKey, builtInLabel, PersonProperty, RecordType } from "./constants";
import type { AddressBookFunctions, AddressBookHost } from "./host";
import type { MultiValues } from "./multi-value";
import type { AddressRecords } from "./records";
import {
  cardText,
  components,
  escapeText,
  parseCards,
  unescapeText,
  type CardLine,
} from "./vcard-text";

const PRODUCT = "-//Apple Inc.//iOS 7.1//EN";
/** The order of the parts of N, and of ADR behind its post office box and extension. */
const NAME_PARTS = [
  PersonProperty.LastName,
  PersonProperty.FirstName,
  PersonProperty.MiddleName,
  PersonProperty.Prefix,
  PersonProperty.Suffix,
] as const;
const ADDRESS_PARTS = [
  AddressKey.Street,
  AddressKey.City,
  AddressKey.State,
  AddressKey.ZIP,
  AddressKey.Country,
] as const;
const ADDRESS_SKIPPED = 2;
/** Properties of one text each. */
const TEXTS = {
  NICKNAME: PersonProperty.Nickname,
  TITLE: PersonProperty.JobTitle,
  NOTE: PersonProperty.Note,
  "X-PHONETIC-FIRST-NAME": PersonProperty.FirstNamePhonetic,
  "X-PHONETIC-LAST-NAME": PersonProperty.LastNamePhonetic,
} as const;
/** Properties of labelled texts each. */
const LABELLED = {
  EMAIL: PersonProperty.Email,
  TEL: PersonProperty.Phone,
  URL: PersonProperty.URL,
} as const;
const LABEL_LINE = "X-ABLABEL";
/** The types that stand for a built-in label, the more telling ones first. */
const LABEL_TYPES: readonly (readonly [label: string, types: readonly string[]])[] = [
  [builtInLabel("HomeFAX"), ["HOME", "FAX"]],
  [builtInLabel("WorkFAX"), ["WORK", "FAX"]],
  [builtInLabel("OtherFAX"), ["OTHER", "FAX"]],
  ["iPhone", ["IPHONE"]],
  [builtInLabel("Mobile"), ["CELL"]],
  [builtInLabel("Main"), ["MAIN"]],
  [builtInLabel("Pager"), ["PAGER"]],
  [builtInLabel("Home"), ["HOME"]],
  [builtInLabel("Work"), ["WORK"]],
  [builtInLabel("Other"), ["OTHER"]],
];
const DAY_LENGTH = "2000-01-01".length;
const MILLISECONDS_PER_SECOND = 1000;

export interface CardServices {
  readonly records: AddressRecords;
  readonly multi: MultiValues;
  readonly image: (person: number) => Uint8Array | undefined;
  readonly setImage: (person: number, bytes: Uint8Array) => Promise<void>;
}

/** Writes and reads people as vCard 3.0. */
class Cards {
  constructor(
    private readonly host: AddressBookHost,
    private readonly services: CardServices,
  ) {}
  #text(person: number, { id }: { readonly id: number }): string {
    const value = this.services.records.value(person, id);
    return value ? this.host.text(value) : "";
  }
  /** One line for a labelled value, with a second one for a label of the user's own. */
  #labelled(name: string, label: number, value: string, group: () => string): string[] {
    const text = label ? this.host.text(label) : "";
    const types = LABEL_TYPES.find(([known]) => known === text)?.[1];
    if (types) return [`${name};${types.map((type) => `type=${type}`).join(";")}:${value}`];
    if (!text) return [`${name}:${value}`];
    const item = group();
    return [`${item}.${name}:${value}`, `${item}.X-ABLabel:${escapeText(text)}`];
  }
  async write(person: number): Promise<string[]> {
    const { records, multi, image } = this.services;
    const name = NAME_PARTS.map((part) => escapeText(this.#text(person, part))).join(";");
    const lines = ["BEGIN:VCARD", "VERSION:3.0", `PRODID:${PRODUCT}`, `N:${name}`];
    lines.push(`FN:${escapeText(await records.nameOf(person))}`);
    const organization = [PersonProperty.Organization, PersonProperty.Department].map((part) =>
      escapeText(this.#text(person, part)),
    );
    if (organization.some(Boolean)) lines.push(`ORG:${organization.join(";")}`);
    for (const [key, property] of Object.entries(TEXTS)) {
      const text = this.#text(person, property);
      if (text) lines.push(`${key}:${escapeText(text)}`);
    }
    let items = 0;
    const group = (): string => `item${++items}`;
    for (const [key, { id }] of Object.entries(LABELLED))
      for (const { label, value } of multi.entries(records.value(person, id)))
        lines.push(...this.#labelled(key, label, escapeText(this.host.text(value)), group));
    for (const entry of multi.entries(records.value(person, PersonProperty.Address.id))) {
      const address = await this.host.texts(entry.value);
      const parts = ADDRESS_PARTS.map((part) => escapeText(address.get(part) ?? ""));
      lines.push(...this.#labelled("ADR", entry.label, `;;${parts.join(";")}`, group));
    }
    const birthday = records.value(person, PersonProperty.Birthday.id);
    if (birthday) lines.push(`BDAY;value=date:${await this.#day(birthday)}`);
    const photo = image(person);
    if (photo) lines.push(`PHOTO;ENCODING=b:${encodeBase64(photo, 0)}`);
    return [...lines, "END:VCARD"];
  }
  async #day(date: number): Promise<string> {
    const seconds = await this.host.seconds(date);
    return new Date(seconds * MILLISECONDS_PER_SECOND).toISOString().slice(0, DAY_LENGTH);
  }

  async #setText(person: number, { id }: { readonly id: number }, text: string): Promise<void> {
    if (text) await this.services.records.set(person, id, this.host.string(text));
  }
  #labelOf(line: CardLine, card: readonly CardLine[]): number {
    const own = line.group
      ? card.find(({ name, group }) => name === LABEL_LINE && group === line.group)
      : undefined;
    const label =
      own === undefined
        ? LABEL_TYPES.find(([, types]) => types.every((type) => line.types.includes(type)))?.[0]
        : unescapeText(own.value);
    return label ? this.host.string(label) : 0;
  }
  /** Fills a property of labelled values from the lines of one name. */
  async #setLabelled(
    person: number,
    { id, type }: { readonly id: number; readonly type: number },
    card: readonly CardLine[],
    name: string,
    value: (line: CardLine) => number,
  ): Promise<void> {
    const lines = card.filter((line) => line.name === name);
    if (!lines.length) return;
    const { functions } = this.services.multi;
    const call = async (symbol: string, ...words: number[]): Promise<number> =>
      Number((await functions[symbol]?.((index) => words[index] ?? 0)) ?? 0);
    const list = await call("_ABMultiValueCreateMutable", type);
    for (const line of lines)
      await call("_ABMultiValueAddValueAndLabel", list, value(line), this.#labelOf(line, card));
    await this.services.records.set(person, id, list);
    await this.host.release(list);
  }
  #address({ value }: CardLine): number {
    const parts = components(value).slice(ADDRESS_SKIPPED);
    const entries = ADDRESS_PARTS.map((key, index) => [key, parts[index] ?? ""] as const);
    return this.host.dictionary(Object.fromEntries(entries.filter(([, text]) => text)));
  }
  async read(card: readonly CardLine[]): Promise<number> {
    const { host } = this;
    const person = this.services.records.create(RecordType.Person);
    const first = (name: string) => card.find((line) => line.name === name);
    const names = components(first("N")?.value ?? "");
    for (const [index, part] of NAME_PARTS.entries())
      await this.#setText(person, part, names[index] ?? "");
    if (!names.some(Boolean))
      await this.#setText(person, PersonProperty.FirstName, unescapeText(first("FN")?.value ?? ""));
    const [organization = "", department = ""] = components(first("ORG")?.value ?? "");
    await this.#setText(person, PersonProperty.Organization, organization);
    await this.#setText(person, PersonProperty.Department, department);
    for (const [key, property] of Object.entries(TEXTS))
      await this.#setText(person, property, unescapeText(first(key)?.value ?? ""));
    for (const [key, property] of Object.entries(LABELLED))
      await this.#setLabelled(person, property, card, key, (line) =>
        host.string(unescapeText(line.value)),
      );
    await this.#setLabelled(person, PersonProperty.Address, card, "ADR", (line) =>
      this.#address(line),
    );
    const day = /^(\d{4})-?(\d{2})-?(\d{2})/u.exec(first("BDAY")?.value ?? "");
    if (day) {
      const [, year, month, date] = day.map(Number);
      const time = Date.UTC(year ?? 0, (month ?? 1) - 1, date);
      const birthday = host.date(time / MILLISECONDS_PER_SECOND);
      await this.services.records.set(person, PersonProperty.Birthday.id, birthday);
    }
    const photo = first("PHOTO");
    if (photo && /^B/u.test(photo.encoding))
      await this.services.setImage(person, decodeBase64(photo.value.trim(), 0) ?? new Uint8Array());
    return person;
  }
}
export function cardFunctions(host: AddressBookHost, services: CardServices): AddressBookFunctions {
  const cards = new Cards(host, services);
  return {
    _ABPersonCreateVCardRepresentationWithPeople: async (a) => {
      const lines: string[] = [];
      for (const person of a(Argument.First) ? host.items(a(Argument.First)) : [])
        if (services.records.typeOf(person) === RecordType.Person)
          lines.push(...(await cards.write(person)));
      return host.data(new TextEncoder().encode(cardText(lines)));
    },
    _ABPersonCreatePeopleInSourceWithVCardRepresentation: async (a) => {
      const text = a(Argument.Second)
        ? new TextDecoder().decode(host.dataBytes(a(Argument.Second)))
        : "";
      const people: number[] = [];
      for (const card of parseCards(text)) people.push(await cards.read(card));
      const array = host.array(people);
      for (const person of people) await host.release(person);
      return array;
    },
  };
}
