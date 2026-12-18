import { Argument } from "../../objc/host";
import { replyLater } from "../host";
import { AddressBookError, AuthorizationStatus, ERROR_DOMAIN } from "./constants";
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
const ErrorArgument = {
  AddRecord: Argument.Third,
  Save: Argument.Second,
  Create: Argument.Second,
} as const;

/**
 * An address book the user has not shared: the authorization status is denied, the book opens
 * empty and refuses every change, and an access request is answered with a denial.
 */
export function addressBookFunctions(host: AddressBookHost): AddressBookFunctions {
  const book = host.hostClass(BOOK_CLASS, "NSObject");
  const multi = installMultiValues(host);
  const people = installPeople(host, multi);
  const none = () => 0;
  const refuse = (errorArgument: number) => (a: (index: number) => number) =>
    people.fail(a(errorArgument), AddressBookError.NotPermittedByUser);
  return {
    _ABAddressBookCreate: () => host.alloc(book),
    _ABAddressBookGetAuthorizationStatus: () => AuthorizationStatus.Denied,
    _ABAddressBookCreateWithOptions: (a) =>
      people.fail(a(ErrorArgument.Create), AddressBookError.NotPermittedByUser),
    _ABAddressBookRequestAccessWithCompletion: (a) =>
      replyLater(host, a(Argument.Second), () => [
        0,
        host.error(AddressBookError.NotPermittedByUser, ERROR_DOMAIN),
      ]),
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
