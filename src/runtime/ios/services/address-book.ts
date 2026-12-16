import type { GuestArguments } from "../objc/host";

const BOOK_CLASS = "ABAddressBook";
/** kABRecordInvalidID. */
const INVALID_RECORD = -1;
/** ABPropertyID values of the person properties. */
export const AddressBookProperties: Readonly<Record<string, number>> = {
  _kABPersonFirstNameProperty: 0,
  _kABPersonLastNameProperty: 1,
  _kABPersonPhoneProperty: 3,
  _kABPersonEmailProperty: 4,
};
interface AddressBookHost {
  hostClass(name: string, parent: string): number;
  alloc(classPointer: number): number;
  /** An empty array the caller owns. */
  emptyArray(): number;
}

/** An address book the user has not shared: it opens, but holds no people. */
export function addressBookFunctions(
  host: AddressBookHost,
): Record<string, (a: GuestArguments) => number> {
  const book = host.hostClass(BOOK_CLASS, "NSObject");
  const none = () => 0;
  return {
    _ABAddressBookCreate: () => host.alloc(book),
    _ABAddressBookCopyArrayOfAllPeople: () => host.emptyArray(),
    _ABAddressBookGetPersonCount: none,
    _ABAddressBookGetPersonWithRecordID: none,
    _ABRecordGetRecordID: () => INVALID_RECORD,
    _ABRecordGetRecordType: none,
    _ABRecordCopyValue: none,
    _ABPersonHasImageData: none,
    _ABPersonCopyImageData: none,
    _ABMultiValueGetCount: none,
    _ABMultiValueCopyArrayOfAllValues: none,
    _ABMultiValueCopyLabelAtIndex: none,
    _ABMultiValueCopyValueAtIndex: none,
  };
}
