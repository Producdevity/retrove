import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {FOLDER, Rule, Type} from './fixture.mjs';
import {library, PATH} from './library.mjs';
import {databaseFile, databaseOf, logging, writeLog} from './apple-store.mjs';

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
const PETS = {Pet: {attributes: {name: Type.String}, relationships: {owner: {to: 'Person', rule: Rule.NoAction}, friends: {to: 'Person', many: true}}}, Person: {attributes: {name: Type.String}, relationships: {mate: {to: 'Person'}}}};
test('lets go of objects deleted before a relationship was set to them', async t => {
  const x = await library(t, {spec: PETS, classes: {}}), {send} = x, context = await x.context();
  const pet = await x.add(context, 'Pet'), other = await x.add(context, 'Pet'), saved = await x.add(context, 'Person'), kept = new Map([[pet, await x.add(context, 'Person')], [other, await x.add(context, 'Person')]]);
  await x.save(context);
  const fresh = await x.add(context, 'Person');
  for (const person of [saved, fresh]) await send(context, 'deleteObject:', person);
  await x.set(pet, 'owner', saved);
  await x.set(other, 'owner', fresh);
  for (const each of [pet, other]) await x.set(each, 'friends', await send(x.cls('NSSet'), 'setWithObjects:', saved, kept.get(each), 0));
  await x.save(context);
  const later = await x.context();
  await x.add(later, 'Person');
  await x.save(later);
  const reader = await x.context();
  for (const each of [pet, other]) for (const [from, object] of [[context, each], [reader, await x.same(reader, each)]]) {
    assert.equal(await x.get(object, 'owner'), 0);
    assert.deepEqual(await x.members(await x.get(object, 'friends')), [await x.same(from, kept.get(each))]);
  }
});
test('refuses relationships to objects without a context', async t => {
  const x = await library(t, {spec: PETS, classes: {}}), {send} = x, context = await x.context(), pet = await x.add(context, 'Pet');
  const person = await x.entry(await send(x.model, 'entitiesByName'), 'Person');
  const loose = () => x.make('NSManagedObject', 'initWithEntity:insertIntoManagedObjectContext:', person, 0);
  const one = await loose(), two = await loose();
  await x.raises(() => x.set(pet, 'owner', one), /Illegal attempt to establish a relationship 'owner' between objects in different contexts/);
  const friends = await send(x.cls('NSSet'), 'setWithObject:', one);
  await x.raises(() => x.set(pet, 'friends', friends), /Illegal attempt to establish a relationship 'friends' between objects in different contexts/);
  // Two such objects may belong together, but not be saved apart.
  await x.set(one, 'mate', two);
  await send(context, 'insertObject:', one);
  const [saved, error] = await save(x, context), info = await send(error, 'userInfo');
  assert.deepEqual([saved, await x.code32(error)], [0, 1550]);
  assert.equal(await x.text(await x.entry(info, 'NSValidationErrorKey')), 'mate');
  await send(context, 'insertObject:', two);
  await x.save(context);
  assert.equal(await x.uri(await x.get(await x.same(await x.context(), one), 'mate')), await x.uri(two));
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
test('keeps the earlier contents after a refused write', async t => {
  const x = await library(t), context = await x.context(), mary = await x.add(context, 'Author', {name: 'Mary'});
  await x.save(context);
  await x.set(mary, 'name', await x.str('Mary S.'));
  let refused = 0;
  x.disk.refuses = path => path.includes('Library') && !refused++;
  assert.equal((await save(x, context))[0], 0);
  assert.equal(refused, 1);
  assert.deepEqual([await authors(x, x.owner), await onDisk(x)], [['Mary'], ['Mary']]);
});
test('keeps the log of a store it cannot replace', async t => {
  const x = await library(t), context = await x.context(), {send} = x;
  await x.add(context, 'Author', {name: 'Mary'});
  await x.save(context);
  const log = Uint8Array.of(1, 2, 3);
  await x.writeFile(OTHER, await x.readFile(PATH));
  await x.writeFile(`${OTHER}-wal`, log);
  x.disk.refuses = path => path.endsWith('Other.sqlite');
  const [moved, error] = await x.failing(async slot => send(x.owner, 'migratePersistentStore:toURL:options:withType:error:', x.store, await x.url(OTHER), 0, x.symbol('NSSQLiteStoreType'), slot));
  assert.deepEqual([moved, await x.code32(error)], [0, 512]);
  assert.deepEqual(await x.readFile(`${OTHER}-wal`), log);
});
test('leaves a file and its log alone when it cannot open the store', async t => {
  const x = await library(t), plain = await databaseFile([['CREATE TABLE A (B)'], ['INSERT INTO A VALUES (1)']]);
  const image = logging(plain), log = writeLog(image, logging(await databaseFile([['UPDATE A SET B = 2']], plain)));
  await x.writeFile(OTHER, image);
  await x.writeFile(`${OTHER}-wal`, log);
  await assert.rejects(x.coordinate(0, OTHER), /Store: 134100/);
  assert.deepEqual([await x.readFile(OTHER), await x.readFile(`${OTHER}-wal`)], [image, log]);
});
/** A store with Mary and a tag, and at OTHER a copy from before the tag, whose log names its author Jane. */
const logged = async t => {
  const x = await library(t), context = await x.context();
  await x.add(context, 'Author', {name: 'Mary'});
  await x.save(context);
  const plain = await x.readFile(PATH), image = logging(plain), log = writeLog(image, logging(await databaseFile([["UPDATE ZAUTHOR SET ZNAME = 'Jane'"], ['CREATE TABLE EXTRA (B)']], plain)));
  await x.writeFile(OTHER, image);
  await x.writeFile(`${OTHER}-wal`, log);
  await x.add(context, 'Tag', {name: 'new'});
  await x.save(context);
  const url = await x.url(OTHER), type = x.symbol('NSSQLiteStoreType'), coordinator = x.cls('NSPersistentStoreCoordinator');
  const label = async slot => x.send(coordinator, 'setMetadata:forPersistentStoreOfType:URL:error:', await x.dictionary({mine: await x.str('yes')}), type, url, slot);
  return {
    ...x, url, image, log,
    replace: slot => x.send(x.owner, 'migratePersistentStore:toURL:options:withType:error:', x.store, url, 0, type, slot),
    label, destroy: slot => x.send(coordinator, 'removeUbiquitousContentAndPersistentStoreAtURL:options:error:', url, 0, slot),
  };
};
/** What is at OTHER after each write and deletion while `change` runs, opened as after a restart. */
const stops = async (x, change) => {
  const states = [], seen = [];
  x.disk.changed = async path => { if (path.startsWith(OTHER)) states.push([await x.readFile(OTHER), await x.readFile(`${OTHER}-wal`)]); };
  assert.deepEqual((await x.failing(change))[1], 0);
  x.disk.changed = async () => {};
  for (const [index, [file, log]] of states.entries()) {
    const path = `${FOLDER}/Stop${index}.sqlite`;
    if (file) await x.writeFile(path, file);
    if (log) await x.writeFile(`${path}-wal`, log);
    const {owner} = await x.coordinate(0, path);
    seen.push([...await authors(x, owner), await x.send(await x.context(owner), 'countForFetchRequest:error:', await x.send(x.cls('NSFetchRequest'), 'fetchRequestWithEntityName:', await x.str('Tag')), 0)].join());
  }
  return [seen.filter((names, index) => names !== seen[index - 1]), states.at(-1)[1] === undefined];
};
test('holds a whole store wherever the app ends while a store with a log changes', async t => {
  for (const [name, expected] of [['replace', ['Mary,1']], ['label', ['Jane,0']], ['destroy', ['0']]]) {
    const x = await logged(t);
    assert.deepEqual(await stops(x, x[name]), [expected, true], name);
  }
});
test('begins a store without the log another one left', async t => {
  const x = await logged(t);
  await x.destroy(0);
  await x.writeFile(`${OTHER}-wal`, x.log);
  const [seen] = await stops(x, async () => { await x.coordinate(0, OTHER); return 1; });
  assert.deepEqual(seen, ['0']);
});
test('changes nothing in a store whose log it could not fold in', async t => {
  for (const refused of ['Other.sqlite', 'Other.sqlite-wal']) {
    const x = await logged(t);
    for (const change of [x.replace, x.label, async () => x.coordinate(0, OTHER)]) {
      let left = 1;
      x.disk.refuses = path => path.endsWith(refused) && left-- > 0;
      const failure = await x.failing(change).then(([, error]) => x.code32(error), error => Number(/Store: (\d+)/.exec(error.message)[1]));
      assert.deepEqual([failure, left], [512, 0]);
      assert.deepEqual(await x.readFile(`${OTHER}-wal`), x.log);
    }
    assert.deepEqual(await authors(x, (await x.coordinate(0, OTHER)).owner), ['Jane']);
    assert.equal(await x.readFile(`${OTHER}-wal`), undefined);
  }
});
test('reports a store it cannot read', async t => {
  const x = await library(t);
  await assert.rejects(x.coordinate(0, FOLDER), /Store: 256/);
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
  const plain = await x.readFile(PATH), image = logging(plain), renamed = await databaseFile([["UPDATE ZAUTHOR SET ZNAME = 'Stale'"]], plain);
  const stale = writeLog(image, logging(renamed));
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
