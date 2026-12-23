import { Argument } from "../../objc/host";
import { formatAddress } from "./address-format";
import { AddressBookError, PersonProperty, RecordType } from "./constants";
import type { AddressBookFunctions, AddressBookHost } from "./host";
import { localizedLabel, localizedPropertyName } from "./localized-names";
import type { AddressRecords } from "./records";

const { First, Second, Third } = Argument;
/** ABPersonSortOrdering. */
const SortOrdering = { FirstName: 0, LastName: 1 } as const;
const NAME_DELIMITER = " ";
const BOOLEAN_MASK = 0xff;

/** The images of the people that are created in memory. */
export class PersonImages {
  readonly #images = new Map<number, number>();
  constructor(private readonly host: AddressBookHost) {}
  get(person: number): number {
    return this.#images.get(person) ?? 0;
  }
  /** Takes over a reference to the data, or removes the image for 0. */
  async set(person: number, data: number): Promise<void> {
    const before = this.get(person);
    if (data) this.#images.set(person, data);
    else this.#images.delete(person);
    if (before) await this.host.release(before);
  }
}

/** People in the order of the names a list shows. */
export function nameOrder(host: AddressBookHost, records: AddressRecords) {
  const collator = new Intl.Collator("en", { sensitivity: "accent", numeric: true });
  const key = async (person: number, ordering: number): Promise<string> => {
    const part = ({ id }: { readonly id: number }): string => {
      const value = records.value(person, id);
      return value ? host.text(value) : "";
    };
    const names = [part(PersonProperty.FirstName), part(PersonProperty.LastName)];
    if (ordering === SortOrdering.LastName) names.reverse();
    const joined = names.filter(Boolean).join(" ");
    return joined || records.nameOf(person);
  };
  const compare = async (left: number, right: number, ordering: number): Promise<number> =>
    Math.sign(collator.compare(await key(left, ordering), await key(right, ordering)));
  const sorted = async (people: readonly number[], ordering: number): Promise<number[]> => {
    const keyed = await Promise.all(
      people.map(async (person) => ({ person, name: await key(person, ordering) })),
    );
    return keyed
      .toSorted((left, right) => collator.compare(left.name, right.name))
      .map(({ person }) => person);
  };
  return { compare, sorted };
}

export function personFunctions(
  host: AddressBookHost,
  records: AddressRecords,
  images: PersonImages,
): AddressBookFunctions {
  const { compare } = nameOrder(host, records);
  const owned = (text: string): number => host.retain(host.string(text));
  const copyImage = (a: (index: number) => number): number => {
    const image = images.get(a(First));
    return image && host.retain(image);
  };
  return {
    _ABPersonCreateInSource: () => records.create(RecordType.Person),
    _ABPersonCopySource: () => 0,
    _ABPersonCopyArrayOfAllLinkedPeople: (a) => host.array(a(First) ? [a(First)] : []),
    _ABPersonComparePeopleByName: (a) => compare(a(First), a(Second), a(Third)),
    _ABPersonGetSortOrdering: () => SortOrdering.LastName,
    // kABPersonCompositeNameFormatFirstNameFirst, the order composite names have.
    _ABPersonGetCompositeNameFormat: () => 0,
    _ABPersonGetCompositeNameFormatForRecord: () => 0,
    _ABPersonCopyCompositeNameDelimiterForRecord: () => owned(NAME_DELIMITER),
    _ABPersonCopyLocalizedPropertyName: (a) => {
      const name = localizedPropertyName(a(First));
      return name === undefined ? 0 : owned(name);
    },
    _ABAddressBookCopyLocalizedLabel: (a) =>
      a(First) ? owned(localizedLabel(host.text(a(First)))) : 0,
    _ABPersonHasImageData: (a) => Number(images.get(a(First)) !== 0),
    _ABPersonCopyImageData: copyImage,
    // The thumbnail is the image itself: only the address book database makes smaller ones.
    _ABPersonCopyImageDataWithFormat: copyImage,
    _ABPersonSetImageData: async (a) => {
      const [person, data, error] = [a(First), a(Second), a(Third)];
      if (records.typeOf(person) !== RecordType.Person || !host.isKind(data, "NSData"))
        return records.fail(error, AddressBookError.NotPermittedByStore);
      await images.set(person, await host.send(data, "copy", []));
      return 1;
    },
    _ABPersonRemoveImageData: async (a) => {
      if (records.typeOf(a(First)) !== RecordType.Person)
        return records.fail(a(Second), AddressBookError.NotPermittedByStore);
      await images.set(a(First), 0);
      return 1;
    },
    _ABCreateStringWithAddressDictionary: async (a) => {
      const addCountry = Boolean(a(Second) & BOOLEAN_MASK);
      return a(First) ? owned(formatAddress(await host.texts(a(First)), addCountry)) : 0;
    },
  };
}
