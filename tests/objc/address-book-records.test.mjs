import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {constant, withFramework} from './framework.mjs';
import {guestValues} from './guest-values.mjs';

const First = 0, Last = 1, Phone = 3, GroupName = 3, Address = 5, Organization = 10, Birthday = 17;
const MultiString = 0x101, MultiDictionary = 0x105;

async function setup(t) {
  const f = await withFramework(await fixture(t), 'AddressBook'), x = {...f, ...guestValues(f)};
  const person = async (first, last) => {
    const record = x.f('_ABPersonCreate');
    if (first) await x.f('_ABRecordSetValue', record, First, await x.str(first), 0);
    if (last) await x.f('_ABRecordSetValue', record, Last, await x.str(last), 0);
    return record;
  };
  return {...x, person, error: x.heap.zero(4)};
}
const names = async (x, array) => Promise.all((await x.list(array)).map(async record => x.text(await x.f('_ABRecordCopyCompositeName', record))));

test('groups in memory hold people once and give them back in name order', async t => {
  const x = await setup(t), group = x.f('_ABGroupCreate');
  assert.equal(x.f('_ABRecordGetRecordType', group), 1);
  assert.equal(await x.f('_ABRecordSetValue', group, GroupName, await x.str('Friends'), 0), 1);
  assert.equal(await x.text(await x.f('_ABRecordCopyCompositeName', group)), 'Friends');
  assert.equal(await x.f('_ABRecordSetValue', group, First, await x.str('x'), 0), 0, 'groups only have a name');
  const ada = await x.person('Ada', 'Lovelace'), alan = await x.person('Zed', 'Turing'), grace = await x.person('Grace', 'Hopper');
  for (const each of [alan, ada, grace]) assert.equal(await x.f('_ABGroupAddMember', group, each, x.error), 1);
  assert.equal(await x.f('_ABGroupAddMember', group, ada, 0), 0, 'already a member');
  assert.equal(await x.f('_ABGroupAddMember', group, group, x.error), 0);
  assert.deepEqual(await names(x, await x.f('_ABGroupCopyArrayOfAllMembers', group)), ['Zed Turing', 'Ada Lovelace', 'Grace Hopper']);
  assert.deepEqual(await names(x, await x.f('_ABGroupCopyArrayOfAllMembersWithSortOrdering', group, 0)), ['Ada Lovelace', 'Grace Hopper', 'Zed Turing']);
  assert.deepEqual(await names(x, await x.f('_ABGroupCopyArrayOfAllMembersWithSortOrdering', group, 1)), ['Grace Hopper', 'Ada Lovelace', 'Zed Turing']);
  assert.equal(await x.f('_ABPersonComparePeopleByName', ada, grace, 0) | 0, -1);
  assert.equal(await x.f('_ABPersonComparePeopleByName', ada, grace, 1) | 0, 1);
  assert.equal(await x.f('_ABGroupRemoveMember', group, ada, 0), 1);
  assert.equal(await x.f('_ABGroupRemoveMember', group, ada, x.error), 0);
  await x.send(grace, 'release');
  assert.equal(x.heap.live.has(grace), true, 'the group and the arrays keep it');
});

test('a book without access has no groups, sources or changes', async t => {
  const x = await setup(t), book = x.f('_ABAddressBookCreate');
  for (const name of ['AllGroups', 'AllSources']) assert.equal(await x.send(await x.f(`_ABAddressBookCopyArrayOf${name}`, book), 'count'), 0);
  assert.equal(await x.send(await x.f('_ABAddressBookCopyPeopleWithName', book, await x.str('Ada')), 'count'), 0);
  for (const name of ['CopyDefaultSource', 'GetGroupCount', 'GetGroupWithRecordID', 'GetSourceWithRecordID', 'HasUnsavedChanges']) assert.equal(await x.f(`_ABAddressBook${name}`, book, 1), 0, name);
});

test('multi-values insert at an index and find values by identifier', async t => {
  const x = await setup(t), list = x.f('_ABMultiValueCreateMutable', MultiString), id = x.heap.zero(4);
  await x.f('_ABMultiValueAddValueAndLabel', list, await x.str('a'), 0, 0);
  await x.f('_ABMultiValueAddValueAndLabel', list, await x.str('b'), 0, 0);
  assert.equal(await x.f('_ABMultiValueInsertValueAndLabelAtIndex', list, await x.str('c'), 0, 1, id), 1);
  assert.equal(await x.f('_ABMultiValueInsertValueAndLabelAtIndex', list, await x.str('d'), 0, 4, id), 0);
  assert.equal(x.read(id), 2);
  assert.deepEqual(await x.texts(await x.f('_ABMultiValueCopyArrayOfAllValues', list)), ['a', 'c', 'b']);
  assert.equal(x.f('_ABMultiValueGetIdentifierAtIndex', list, 2), 1);
  assert.equal(x.f('_ABMultiValueGetIdentifierAtIndex', list, 3) | 0, -1);
  assert.equal(x.f('_ABMultiValueGetIndexForIdentifier', list, 2), 1);
  assert.equal(x.f('_ABMultiValueGetIndexForIdentifier', list, 9) | 0, -1);
  assert.equal(await x.f('_ABMultiValueGetFirstIndexOfValue', list, await x.str('b')), 2);
  assert.equal(await x.f('_ABMultiValueGetFirstIndexOfValue', list, await x.str('z')) | 0, -1);
});

test('labels and properties have words for people', async t => {
  const x = await setup(t);
  const words = async label => x.text(await x.f('_ABAddressBookCopyLocalizedLabel', await x.str(label)));
  assert.equal(await words(await constant(x, '_kABPersonPhoneMobileLabel')), 'mobile');
  assert.equal(await words(await constant(x, '_kABPersonPhoneHomeFAXLabel')), 'home fax');
  assert.equal(await words('Bat Phone'), 'Bat Phone');
  assert.equal(await x.text(await x.f('_ABPersonCopyLocalizedPropertyName', Organization)), 'Company');
  assert.equal(await x.f('_ABPersonCopyLocalizedPropertyName', 999), 0);
  assert.equal(await x.send(x.read(x.objc.resolveData('_kABPersonKindOrganization')), 'intValue'), 1);
});

test('an address is written the way its country does', async t => {
  const x = await setup(t);
  const format = async (entries, country) => {
    const address = await x.send(x.cls('NSMutableDictionary'), 'dictionary');
    for (const [key, value] of Object.entries(entries)) await x.send(address, 'setObject:forKey:', await x.str(value), await x.str(key));
    return x.text(await x.f('_ABCreateStringWithAddressDictionary', address, country));
  };
  const paris = {Street: '5 Avenue Anatole', City: 'Paris', ZIP: '75007', CountryCode: 'fr'};
  assert.equal(await format(paris, 0), '5 Avenue Anatole\n75007 Paris');
  assert.equal(await format(paris, 1), '5 Avenue Anatole\n75007 Paris\nFrance');
  assert.equal(await format({Street: '1 Main St', City: 'Springfield', State: 'IL', ZIP: '62701', Country: 'USA'}, 0), '1 Main St\nSpringfield IL 62701\nUSA');
});

test('people keep their image until it is removed', async t => {
  const x = await setup(t), person = await x.person('Ada');
  const image = await x.send(x.cls('NSData'), 'dataWithBytes:length:', x.heap.string('abc'), 3);
  assert.equal(x.f('_ABPersonHasImageData', person), 0);
  assert.equal(await x.f('_ABPersonSetImageData', person, await x.str('no data'), x.error), 0);
  assert.equal(await x.f('_ABPersonSetImageData', person, image, 0), 1);
  assert.equal(x.f('_ABPersonHasImageData', person), 1);
  assert.equal(await x.send(await x.f('_ABPersonCopyImageDataWithFormat', person, 0), 'isEqual:', image), 1);
  assert.equal(await x.f('_ABPersonRemoveImageData', person, 0), 1);
  assert.equal(await x.f('_ABPersonCopyImageData', person), 0);
});

test('people go through a vCard and back', async t => {
  const x = await setup(t), ada = await x.person('Ada', 'Lovelace; Byron');
  const phones = x.f('_ABMultiValueCreateMutable', MultiString), addresses = x.f('_ABMultiValueCreateMutable', MultiDictionary);
  await x.f('_ABMultiValueAddValueAndLabel', phones, await x.str('555-0100'), await x.str('_$!<Mobile>!$_'), 0);
  await x.f('_ABMultiValueAddValueAndLabel', phones, await x.str('555-0101'), await x.str('Lab'), 0);
  const city = await x.send(x.cls('NSDictionary'), 'dictionaryWithObject:forKey:', await x.str('London'), await x.str('City'));
  await x.f('_ABMultiValueAddValueAndLabel', addresses, city, await x.str('_$!<Home>!$_'), 0);
  await x.f('_ABRecordSetValue', ada, Phone, phones, 0);
  await x.f('_ABRecordSetValue', ada, Address, addresses, 0);
  const image = await x.send(x.cls('NSData'), 'dataWithBytes:length:', x.heap.string('abc'), 3);
  await x.f('_ABPersonSetImageData', ada, image, 0);
  const card = await x.f('_ABPersonCreateVCardRepresentationWithPeople', await x.array([ada]));
  const text = Buffer.from(x.bytes(await x.send(card, 'bytes'), await x.send(card, 'length'))).toString();
  for (const line of ['BEGIN:VCARD', 'VERSION:3.0', 'N:Lovelace\\; Byron;Ada;;;', 'TEL;type=CELL:555-0100', 'item1.TEL:555-0101', 'item1.X-ABLabel:Lab', 'ADR;type=HOME:;;;London;;;', 'PHOTO;ENCODING=b:YWJj', 'END:VCARD'])
    assert.ok(text.split('\r\n').includes(line), `${line} in ${text}`);

  const [copy] = await x.list(await x.f('_ABPersonCreatePeopleInSourceWithVCardRepresentation', 0, card));
  assert.equal(await x.text(await x.f('_ABRecordCopyValue', copy, Last)), 'Lovelace; Byron');
  const read = await x.f('_ABRecordCopyValue', copy, Phone);
  assert.deepEqual(await x.texts(await x.f('_ABMultiValueCopyArrayOfAllValues', read)), ['555-0100', '555-0101']);
  assert.equal(await x.text(await x.f('_ABMultiValueCopyLabelAtIndex', read, 0)), '_$!<Mobile>!$_');
  assert.equal(await x.text(await x.f('_ABMultiValueCopyLabelAtIndex', read, 1)), 'Lab');
  const home = await x.f('_ABMultiValueCopyValueAtIndex', await x.f('_ABRecordCopyValue', copy, Address), 0);
  assert.equal(await x.text(await x.send(home, 'objectForKey:', await x.str('City'))), 'London');
  assert.equal(await x.send(await x.f('_ABPersonCopyImageData', copy), 'isEqual:', image), 1);
});

test('a card with folded lines and a birthday from another program is read', async t => {
  const x = await setup(t);
  const text = 'BEGIN:VCARD\nVERSION:3.0\nFN:Grace Hop\n per\nORG:Navy;Computing\nBDAY:19061209\nTEL;TYPE="work,fax":1\nEND:VCARD\nBEGIN:VCARD\nN:Two;;;;\nEND:VCARD\n';
  const data = await x.send(x.cls('NSData'), 'dataWithBytes:length:', x.heap.string(text), text.length);
  const people = await x.f('_ABPersonCreatePeopleInSourceWithVCardRepresentation', 0, data);
  assert.deepEqual(await names(x, people), ['Grace Hopper', 'Two']);
  const [grace] = await x.list(people);
  assert.equal(await x.text(await x.f('_ABRecordCopyValue', grace, Organization)), 'Navy');
  const day = await x.send(await x.f('_ABRecordCopyValue', grace, Birthday), 'description');
  assert.match(await x.text(day), /^1906-12-09 00:00:00/u);
  assert.equal(await x.text(await x.f('_ABMultiValueCopyLabelAtIndex', await x.f('_ABRecordCopyValue', grace, Phone), 0)), '_$!<WorkFAX>!$_');
});
