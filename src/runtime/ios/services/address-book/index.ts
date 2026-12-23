import { Argument } from "../../objc/host";
import { replyLater } from "../host";
import { AddressBookError, AuthorizationStatus, ERROR_DOMAIN } from "./constants";
import type { AddressBookFunctions, AddressBookHost } from "./host";
import { installMultiValues, type MultiValues } from "./multi-value";
import { groupFunctions, GroupMembers } from "./groups";
import { nameOrder, personFunctions, PersonImages } from "./person-functions";
import { installRecords, type AddressRecords } from "./records";
import { cardFunctions } from "./vcards";

const BOOK_CLASS = "ABAddressBook";
/** kABRecordInvalidID. */
const INVALID_RECORD = -1;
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
export function addressBook(host: AddressBookHost): {
  readonly functions: AddressBookFunctions;
  readonly records: AddressRecords;
  readonly multi: MultiValues;
} {
  const book = host.hostClass(BOOK_CLASS, "NSObject");
  const multi = installMultiValues(host);
  const images = new PersonImages(host),
    members = new GroupMembers(host);
  const records = installRecords(host, multi, async (record) => {
    await images.set(record, 0);
    await members.forget(record);
  });
  const empty = () => host.array([]);
  const none = () => 0;
  const refuse = (errorArgument: number) => (a: (index: number) => number) =>
    records.fail(a(errorArgument), AddressBookError.NotPermittedByUser);
  const functions: AddressBookFunctions = {
    _ABAddressBookCreate: () => host.alloc(book),
    _ABAddressBookGetAuthorizationStatus: () => AuthorizationStatus.Denied,
    _ABAddressBookCreateWithOptions: (a) =>
      records.fail(a(ErrorArgument.Create), AddressBookError.NotPermittedByUser),
    _ABAddressBookRequestAccessWithCompletion: (a) =>
      replyLater(host, a(Argument.Second), () => [
        0,
        host.error(AddressBookError.NotPermittedByUser, ERROR_DOMAIN),
      ]),
    _ABAddressBookCopyArrayOfAllPeople: empty,
    _ABAddressBookCopyArrayOfAllPeopleInSource: empty,
    _ABAddressBookCopyArrayOfAllPeopleInSourceWithSortOrdering: empty,
    _ABAddressBookCopyPeopleWithName: empty,
    _ABAddressBookCopyArrayOfAllGroups: empty,
    _ABAddressBookCopyArrayOfAllGroupsInSource: empty,
    _ABAddressBookCopyArrayOfAllSources: empty,
    _ABAddressBookCopyDefaultSource: none,
    _ABAddressBookGetSourceWithRecordID: none,
    _ABAddressBookGetGroupCount: none,
    _ABAddressBookGetGroupWithRecordID: none,
    _ABAddressBookHasUnsavedChanges: none,
    _ABAddressBookRevert: () => undefined,
    // An address book the app cannot see never tells it of a change.
    _ABAddressBookRegisterExternalChangeCallback: () => undefined,
    _ABAddressBookUnregisterExternalChangeCallback: () => undefined,
    _ABAddressBookGetPersonCount: none,
    _ABAddressBookGetPersonWithRecordID: none,
    _ABAddressBookAddRecord: refuse(ErrorArgument.AddRecord),
    _ABAddressBookRemoveRecord: refuse(ErrorArgument.AddRecord),
    _ABAddressBookSave: refuse(ErrorArgument.Save),
    _ABRecordGetRecordID: () => INVALID_RECORD,
    ...multi.functions,
    ...records.functions,
    ...groupFunctions(host, records, members, nameOrder(host, records).sorted),
    ...personFunctions(host, records, images),
    ...cardFunctions(host, {
      records,
      multi,
      image: (person) => {
        const data = images.get(person);
        return data ? host.dataBytes(data) : undefined;
      },
      setImage: (person, bytes) => images.set(person, bytes.length ? host.data(bytes) : 0),
    }),
  };
  return { functions, records, multi };
}
