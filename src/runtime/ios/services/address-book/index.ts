import { Argument } from "../../objc/host";
import { AddressBookError } from "./constants";
import type { AddressBookFunctions, AddressBookHost } from "./host";
import { installMultiValues } from "./multi-value";
import { installPeople } from "./person";

export { AddressBookProperties, AddressBookSymbols } from "./constants";
export type { AddressBookHost } from "./host";

const BOOK_CLASS = "ABAddressBook";
/** kABRecordInvalidID. */
const INVALID_RECORD = -1;
/** kABPersonType. */
const PERSON_TYPE = 0;
/** Where the CFError** is in each write function. */
const ErrorArgument = { AddRecord: Argument.Third, Save: Argument.Second } as const;

/** An address book the user has not shared: it opens, holds no people and refuses every change. */
export function addressBookFunctions(host: AddressBookHost): AddressBookFunctions {
  const book = host.hostClass(BOOK_CLASS, "NSObject");
  const multi = installMultiValues(host);
  const people = installPeople(host, multi);
  const none = () => 0;
  const refuse = (errorArgument: number) => (a: (index: number) => number) =>
    people.fail(a(errorArgument), AddressBookError.NotPermittedByUser);
  return {
    _ABAddressBookCreate: () => host.alloc(book),
    _ABAddressBookCopyArrayOfAllPeople: () => host.array([]),
    _ABAddressBookGetPersonCount: none,
    _ABAddressBookGetPersonWithRecordID: none,
    _ABAddressBookAddRecord: refuse(ErrorArgument.AddRecord),
    _ABAddressBookRemoveRecord: refuse(ErrorArgument.AddRecord),
    _ABAddressBookSave: refuse(ErrorArgument.Save),
    _ABRecordGetRecordID: () => INVALID_RECORD,
    _ABRecordGetRecordType: () => PERSON_TYPE,
    _ABPersonHasImageData: none,
    _ABPersonCopyImageData: none,
    ...multi.functions,
    ...people.functions,
  };
}
