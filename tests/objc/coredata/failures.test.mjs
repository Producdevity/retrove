import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {FOLDER, Rule, Type} from './fixture.mjs';
import {library, PATH} from './library.mjs';
import {databaseFile, databaseOf, writeLog} from './apple-store.mjs';

const OTHER = `${FOLDER}/Other.sqlite`;
const save = (x, context) => x.failing(slot => x.send(context, 'save:', slot));
const authors = async (x, owner) => {
  const context = await x.context(owner), request = await x.send(x.cls('NSFetchRequest'), 'fetchRequestWithEntityName:', await x.str('Author'));
  const names = await Promise.all((await x.list(await x.send(context, 'executeFetchRequest:error:', request, 0))).map(author => x.getText(author, 'name')));
  return names.sort();
};
/** What the file at a path holds for a new coordinator. */
const onDisk = async (x, path = PATH) => {
  const db = await databaseOf(await x.readFile(path));
  try { return db.all('SELECT ZNAME FROM ZAUTHOR ORDER BY ZNAME').flat(); } finally { db.close(); }
};

test('can save again after the disk refused a save', async t => {
  const x = await library(t), context = await x.context();
  const mary = await x.add(context, 'Author', {name: 'Mary'});
  await x.save(context);
  await x.set(mary, 'name', await x.str('Mary S.'));
  await x.add(context, 'Author', {name: 'Jane'});
  x.disk.refuses = path => path.includes('Library');
  const [saved, error] = await save(x, context);
  assert.equal(saved, 0);
  assert.equal(await x.code32(error), 512);
  assert.deepEqual(await authors(x, x.owner), ['Mary']);
  assert.equal(await x.send(context, 'hasChanges'), 1);
  x.disk.refuses = () => false;
  await x.save(context);
  assert.deepEqual(await authors(x, x.owner), ['Jane', 'Mary S.']);
  assert.deepEqual(await onDisk(x), ['Jane', 'Mary S.']);
  // The ids given out for the refused save stay taken.
  await x.add(context, 'Author', {name: 'Emily'});
  await x.save(context);
  assert.deepEqual(await onDisk(x), ['Emily', 'Jane', 'Mary S.']);
});
test('saves to all of its stores or to none', async t => {
  const x = await library(t), context = await x.context(), {send} = x;
  const other = await send(x.owner, 'addPersistentStoreWithType:configuration:URL:options:error:', x.symbol('NSSQLiteStoreType'), 0, await x.url(OTHER), 0, 0);
  const add = async (name, store) => { const author = await x.add(context, 'Author', {name}); await send(context, 'assignObject:toPersistentStore:', author, store); return author; };
  const first = await add('Mary', x.store), second = await add('Jane', other);
  await x.save(context);
  await x.set(first, 'name', await x.str('Mary S.'));
  await x.set(second, 'name', await x.str('Jane A.'));
  for (const broken of ['Library', 'Other']) {
    x.disk.refuses = path => path.includes(broken);
    assert.equal((await save(x, context))[0], 0);
    assert.deepEqual(await authors(x, x.owner), ['Jane', 'Mary']);
  }
  assert.deepEqual(await onDisk(x), ['Mary']);
  x.disk.refuses = () => false;
  await x.save(context);
  assert.deepEqual([await onDisk(x), await onDisk(x, OTHER)], [['Mary S.'], ['Jane A.']]);
});
test('refuses to save a relationship to an object that is deleted or was never inserted', async t => {
  const spec = {Pet: {attributes: {name: Type.String}, relationships: {owner: {to: 'Person', rule: Rule.NoAction}, friends: {to: 'Person', many: true}}}, Person: {attributes: {name: Type.String}}};
  const x = await library(t, {spec, classes: {}}), {send} = x, context = await x.context();
  const pet = await x.add(context, 'Pet'), gone = await x.add(context, 'Person');
  await x.set(pet, 'owner', gone);
  await send(context, 'deleteObject:', gone);
  const dangles = async key => {
    const [saved, error] = await save(x, context), info = await send(error, 'userInfo');
    assert.deepEqual([saved, await x.code32(error)], [0, 1550]);
    assert.equal(await x.text(await x.entry(info, 'NSValidationErrorKey')), key);
    assert.ok(await x.entry(info, 'Dangling reference to an invalid object.'));
  };
  await dangles('owner');
  await x.set(pet, 'owner', 0);
  const person = await x.entry(await send(x.model, 'entitiesByName'), 'Person');
  const loose = await x.make('NSManagedObject', 'initWithEntity:insertIntoManagedObjectContext:', person, 0);
  await x.set(pet, 'friends', await send(x.cls('NSSet'), 'setWithObject:', loose));
  await dangles('friends');
  await send(context, 'insertObject:', loose);
  await x.save(context);
  await x.set(pet, 'owner', loose);
  await x.save(context);
  const again = await x.same(await x.context(), pet);
  assert.equal(await x.uri(await x.get(again, 'owner')), await x.uri(loose));
});
test('follows a relationship through mutableSetValueForKey: when the object is refreshed', async t => {
  const x = await library(t), context = await x.context(), {send} = x;
  const author = await x.add(context, 'Author', {name: 'Mary'}), book = await x.add(context, 'Book', {title: 'Frankenstein', author});
  const chapter = await x.add(context, 'Chapter', {title: 'One', book});
  await x.save(context);
  const books = await send(author, 'mutableSetValueForKey:', await x.str('books')), chapters = await send(book, 'mutableOrderedSetValueForKey:', await x.str('chapters'));
  const other = await x.context();
  await x.add(other, 'Book', {title: 'The Last Man', author: await x.same(other, author)});
  await x.add(other, 'Chapter', {title: 'Two', book: await x.same(other, book)});
  await x.save(other);
  await send(context, 'refreshObject:mergeChanges:', author, 0);
  await send(context, 'refreshObject:mergeChanges:', book, 0);
  assert.equal(await send(books, 'count'), 2);
  assert.equal(await send(chapters, 'count'), 2);
  assert.equal(await send(chapters, 'objectAtIndex:', 0), chapter);
  const extra = await x.add(context, 'Book', {title: 'Valperga'});
  await send(books, 'addObject:', extra);
  assert.equal(await x.get(extra, 'author'), author);
  assert.deepEqual((await x.members(books)).sort(), (await x.members(await x.get(author, 'books'))).sort());
  await send(context, 'refreshObject:mergeChanges:', author, 1);
  assert.equal(await send(books, 'count'), 3);
  assert.equal(await send(books, 'containsObject:', extra), 1);
});
test('waits for a save that is being written before it opens the file again', async t => {
  const x = await library(t), context = await x.context();
  for (let i = 0; i < 400; i++) await x.add(context, 'Author', {name: `Author ${i}`.padEnd(300, '.')});
  x.disk.delays = path => path.includes('Library');
  const saving = x.save(context);
  await x.disk.started;
  const {owner} = await x.coordinate();
  await saving;
  assert.equal((await authors(x, owner)).length, 400);
  assert.equal((await onDisk(x)).length, 400);
});
test('leaves a damaged file alone and starts afresh only in an empty one', async t => {
  const x = await library(t), context = await x.context();
  for (let i = 0; i < 100; i++) await x.add(context, 'Author', {name: `Author ${i}`.padEnd(300, '.')});
  await x.save(context);
  const whole = await x.readFile(PATH), part = whole.slice(0, whole.length >> 1);
  await x.writeFile(OTHER, part);
  await assert.rejects(x.coordinate(0, OTHER), /Store: 259/);
  assert.deepEqual(await x.readFile(OTHER), part);
  await x.writeFile(OTHER, new Uint8Array());
  await assert.rejects(x.coordinate(await x.dictionary({NSReadOnlyPersistentStoreOption: await x.numberOf(1)}), OTHER), /Store: 259/);
  assert.equal((await x.readFile(OTHER)).length, 0);
  await x.writeFile(`${OTHER}-wal`, Uint8Array.of(1, 2, 3));
  const {owner} = await x.coordinate(0, OTHER);
  assert.deepEqual(await authors(x, owner), []);
  assert.equal(await x.readFile(`${OTHER}-wal`), undefined);
});
test('leaves no log of an older database beside a store it moves or relabels', async t => {
  const x = await library(t), context = await x.context(), {send} = x;
  await x.add(context, 'Author', {name: 'Mary'});
  await x.save(context);
  const image = await x.readFile(PATH), renamed = await databaseFile([["UPDATE ZAUTHOR SET ZNAME = 'Stale'"]], image);
  const stale = writeLog(image, renamed);
  await x.writeFile(OTHER, image);
  await x.writeFile(`${OTHER}-wal`, stale);
  const moved = await send(x.owner, 'migratePersistentStore:toURL:options:withType:error:', x.store, await x.url(OTHER), 0, x.symbol('NSSQLiteStoreType'), 0);
  assert.ok(moved);
  assert.equal(await x.readFile(`${OTHER}-wal`), undefined);
  assert.deepEqual(await authors(x, (await x.coordinate(0, OTHER)).owner), ['Mary']);
  // The log of the store itself counts, and goes into the file with the new metadata.
  await x.writeFile(PATH, image);
  await x.writeFile(`${PATH}-wal`, stale);
  const url = await x.url(PATH), type = x.symbol('NSSQLiteStoreType');
  const mine = await x.dictionary({mine: await x.str('yes')});
  assert.equal(await send(x.cls('NSPersistentStoreCoordinator'), 'setMetadata:forPersistentStoreOfType:URL:error:', mine, type, url, 0), 1);
  assert.equal(await x.readFile(`${PATH}-wal`), undefined);
  const metadata = await send(x.cls('NSPersistentStoreCoordinator'), 'metadataForPersistentStoreOfType:URL:error:', type, url, 0);
  assert.equal(await x.text(await x.entry(metadata, 'mine')), 'yes');
  assert.deepEqual(await onDisk(x), ['Stale']);
});
