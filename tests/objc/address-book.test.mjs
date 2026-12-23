import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {withFramework} from './framework.mjs';
import {guestValues} from './guest-values.mjs';

const Property = {first: 0, last: 1, phone: 3, email: 4, address: 5, middle: 6, organization: 10, kind: 15, prefix: 20, suffix: 21};
const MultiString = 0x101, MultiDictionary = 0x105;

async function setup(t) {
  const f = await withFramework(await fixture(t), 'AddressBook'), v = guestValues(f);
  const constant = async name => f.read(f.objc.resolveData(name));
  const error = f.heap.zero(4);
  return {...f, ...v, constant, error};
}

test('address book data symbols carry the iOS 7 property IDs and label strings', async t => {
  const x = await setup(t);
  assert.equal(x.read(x.objc.resolveData('_kABPersonFirstNameProperty')), 0);
  assert.equal(x.read(x.objc.resolveData('_kABPersonPhoneProperty')), 3);
  assert.equal(x.read(x.objc.resolveData('_kABPersonOrganizationProperty')), 10);
  assert.equal(x.read(x.objc.resolveData('_kABPersonURLProperty')), 22);
  assert.equal(await x.text(await x.constant('_kABHomeLabel')), '_$!<Home>!$_');
  assert.equal(await x.text(await x.constant('_kABPersonPhoneIPhoneLabel')), 'iPhone');
  assert.equal(await x.text(await x.constant('_kABPersonAddressZIPKey')), 'ZIP');
  assert.equal(await x.text(await x.constant('_kABPersonInstantMessageUsernameKey')), 'username');
});

test('property types follow the ABPerson reference', async t => {
  const x = await setup(t);
  assert.equal(x.f('_ABPersonGetTypeOfProperty', Property.first), 1);
  assert.equal(x.f('_ABPersonGetTypeOfProperty', Property.phone), MultiString);
  assert.equal(x.f('_ABPersonGetTypeOfProperty', Property.address), MultiDictionary);
  assert.equal(x.f('_ABPersonGetTypeOfProperty', 17), 4);
  assert.equal(x.f('_ABPersonGetTypeOfProperty', 999), 0);
});

test('a person created in memory stores copies of values and builds its composite name', async t => {
  const x = await setup(t);
  const person = x.f('_ABPersonCreate');
  assert.equal(x.f('_ABRecordGetRecordID', person) | 0, -1);
  assert.equal(await x.f('_ABRecordCopyCompositeName', person), 0);
  const first = await x.send(await x.str('Ada'), 'mutableCopy');
  assert.equal(await x.f('_ABRecordSetValue', person, Property.first, first, x.error), 1);
  await x.send(first, 'appendString:', await x.str('!'));
  assert.equal(await x.text(await x.f('_ABRecordCopyValue', person, Property.first)), 'Ada');
  await x.f('_ABRecordSetValue', person, Property.last, await x.str('Lovelace'), 0);
  await x.f('_ABRecordSetValue', person, Property.middle, await x.str('King'), 0);
  assert.equal(await x.text(await x.f('_ABRecordCopyCompositeName', person)), 'Ada King Lovelace');
  await x.f('_ABRecordSetValue', person, Property.prefix, await x.str('Countess'), 0);
  await x.f('_ABRecordSetValue', person, Property.suffix, await x.str('FRS'), 0);
  assert.equal(await x.text(await x.f('_ABRecordCopyCompositeName', person)), 'Countess Ada King Lovelace FRS');
  assert.equal(await x.f('_ABRecordRemoveValue', person, Property.first, 0), 1);
  assert.equal(await x.f('_ABRecordCopyValue', person, Property.first), 0);
  assert.equal(await x.f('_ABRecordRemoveValue', person, Property.first, 0), 1);
});

test('organization names stand in for missing names and lead for organization records', async t => {
  const x = await setup(t);
  const person = x.f('_ABPersonCreate');
  await x.f('_ABRecordSetValue', person, Property.organization, await x.str('Analytical Engines'), 0);
  assert.equal(await x.text(await x.f('_ABRecordCopyCompositeName', person)), 'Analytical Engines');
  await x.f('_ABRecordSetValue', person, Property.first, await x.str('Ada'), 0);
  assert.equal(await x.text(await x.f('_ABRecordCopyCompositeName', person)), 'Ada');
  await x.f('_ABRecordSetValue', person, Property.kind, await x.send(x.cls('NSNumber'), 'numberWithInt:', 1), 0);
  assert.equal(await x.text(await x.f('_ABRecordCopyCompositeName', person)), 'Analytical Engines');
});

test('setting a value of the wrong type or an unknown property fails with a store error', async t => {
  const x = await setup(t);
  const person = x.f('_ABPersonCreate');
  const number = await x.send(x.cls('NSNumber'), 'numberWithInt:', 5);
  assert.equal(await x.f('_ABRecordSetValue', person, Property.first, number, x.error), 0);
  const failure = x.read(x.error);
  assert.equal(await x.text(await x.send(failure, 'domain')), 'ABAddressBookErrorDomain');
  assert.equal(await x.send(failure, 'code'), 0);
  assert.equal(await x.f('_ABRecordSetValue', person, 999, await x.str('x'), 0), 0);
  assert.equal(await x.f('_ABRecordSetValue', person, Property.first, 0, 0), 0);
  assert.equal(await x.f('_ABRecordSetValue', person, Property.phone, await x.str('555'), 0), 0);
  assert.equal(await x.f('_ABRecordSetValue', 0, Property.first, await x.str('x'), 0), 0);
});

test('multi values keep labels, identifiers and independent mutable copies', async t => {
  const x = await setup(t);
  assert.equal(x.f('_ABMultiValueCreateMutable', 1), 0);
  const phones = x.f('_ABMultiValueCreateMutable', MultiString);
  assert.equal(x.f('_ABMultiValueGetPropertyType', phones), MultiString);
  const id = x.heap.zero(4), mobile = await x.constant('_kABPersonPhoneMobileLabel');
  assert.equal(await x.f('_ABMultiValueAddValueAndLabel', phones, await x.str('555-0100'), mobile, id), 1);
  assert.equal(x.read(id), 0);
  assert.equal(await x.f('_ABMultiValueAddValueAndLabel', phones, await x.str('555-0101'), 0, id), 1);
  assert.equal(x.read(id), 1);
  assert.equal(await x.f('_ABMultiValueAddValueAndLabel', phones, await x.number(5), 0, id), 0);
  assert.equal(await x.f('_ABMultiValueAddValueAndLabel', phones, await x.str('x'), await x.number(5), id), 0);
  assert.equal(x.f('_ABMultiValueGetCount', phones), 2);
  assert.equal(await x.text(await x.f('_ABMultiValueCopyLabelAtIndex', phones, 0)), '_$!<Mobile>!$_');
  assert.equal(await x.f('_ABMultiValueCopyLabelAtIndex', phones, 1), 0);
  assert.equal(await x.f('_ABMultiValueCopyValueAtIndex', phones, 2), 0);
  const all = await x.f('_ABMultiValueCopyArrayOfAllValues', phones);
  assert.deepEqual(await x.texts(all), ['555-0100', '555-0101']);
  const person = x.f('_ABPersonCreate');
  assert.equal(await x.f('_ABRecordSetValue', person, Property.phone, phones, x.error), 1);
  assert.equal(await x.f('_ABRecordSetValue', person, Property.email, phones, x.error), 1);
  assert.equal(await x.f('_ABRecordSetValue', person, Property.address, phones, 0), 0);
  assert.equal(await x.f('_ABMultiValueReplaceValueAtIndex', phones, await x.str('555-0199'), 0), 1);
  assert.equal(await x.f('_ABMultiValueRemoveValueAndLabelAtIndex', phones, 1), 1);
  assert.equal(await x.f('_ABMultiValueRemoveValueAndLabelAtIndex', phones, 1), 0);
  assert.equal(await x.f('_ABMultiValueReplaceLabelAtIndex', phones, await x.constant('_kABWorkLabel'), 0), 1);
  const stored = await x.f('_ABRecordCopyValue', person, Property.phone);
  assert.equal(x.f('_ABMultiValueGetCount', stored), 2);
  assert.equal(await x.text(await x.f('_ABMultiValueCopyValueAtIndex', stored, 0)), '555-0100');
  assert.equal(await x.f('_ABMultiValueAddValueAndLabel', stored, await x.str('x'), 0, 0), 0);
  const copy = x.f('_ABMultiValueCreateMutableCopy', stored);
  assert.equal(await x.f('_ABMultiValueAddValueAndLabel', copy, await x.str('555-0102'), 0, id), 1);
  assert.equal(x.read(id), 2);
  assert.equal(x.f('_ABMultiValueGetCount', copy), 3);
  assert.equal(x.f('_ABMultiValueGetCount', stored), 2);
  assert.equal(x.f('_ABMultiValueCreateMutableCopy', 0), 0);
});

test('dictionary multi values store addresses under the exported keys', async t => {
  const x = await setup(t);
  const addresses = x.f('_ABMultiValueCreateMutable', MultiDictionary);
  const city = await x.constant('_kABPersonAddressCityKey');
  const dictionary = await x.send(x.cls('NSDictionary'), 'dictionaryWithObject:forKey:', await x.str('London'), city);
  assert.equal(await x.f('_ABMultiValueAddValueAndLabel', addresses, dictionary, await x.constant('_kABHomeLabel'), 0), 1);
  assert.equal(await x.f('_ABMultiValueAddValueAndLabel', addresses, await x.str('London'), 0, 0), 0);
  const value = await x.f('_ABMultiValueCopyValueAtIndex', addresses, 0);
  assert.equal(await x.text(await x.send(value, 'objectForKey:', city)), 'London');
});

test('without contacts access the book is empty and every change is refused', async t => {
  const x = await setup(t);
  const book = x.f('_ABAddressBookCreate');
  const person = x.f('_ABPersonCreate');
  const refusal = async (name, ...args) => {
    x.write(x.error, 0);
    assert.equal(await x.f(name, ...args, x.error), 0, name);
    const failure = x.read(x.error);
    assert.equal(await x.text(await x.send(failure, 'domain')), 'ABAddressBookErrorDomain', name);
    assert.equal(await x.send(failure, 'code'), 1, name);
  };
  await refusal('_ABAddressBookAddRecord', book, person);
  await refusal('_ABAddressBookRemoveRecord', book, person);
  await refusal('_ABAddressBookSave', book);
  assert.equal(await x.f('_ABAddressBookAddRecord', book, person, 0), 0);
  assert.equal(x.f('_ABAddressBookGetPersonCount', book), 0);
  assert.equal(await x.send(await x.f('_ABAddressBookCopyArrayOfAllPeople', book), 'count'), 0);
});

test('records and multi values release what they hold when freed', async t => {
  const x = await setup(t);
  const person = x.f('_ABPersonCreate');
  const phones = x.f('_ABMultiValueCreateMutable', MultiString);
  const label = await x.send(await x.send(x.cls('NSString'), 'alloc'), 'initWithUTF8String:', x.heap.string('Custom'));
  await x.f('_ABMultiValueAddValueAndLabel', phones, await x.str('555'), label, 0);
  await x.f('_ABRecordSetValue', person, Property.phone, phones, 0);
  await x.send(phones, 'release');
  const copy = await x.f('_ABRecordCopyValue', person, Property.phone);
  await x.send(person, 'release');
  assert.equal(x.heap.live.has(person), false);
  assert.equal(x.f('_ABMultiValueGetCount', copy), 1);
  await x.send(label, 'release');
  await x.send(copy, 'release');
  assert.equal(x.heap.live.has(copy), false);
  assert.equal(x.heap.live.has(label), false);
});
