import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {codeModel, coreData, FOLDER, Type} from './fixture.mjs';
import {appleLibrary, databaseOf, logged} from './apple-store.mjs';

const SPEC = {
  Person: {attributes: {name: Type.String, age: Type.Integer32}, relationships: {pets: {to: 'Pet', inverse: 'owner', many: true}, friends: {to: 'Person', inverse: 'friends', many: true}, tags: {to: 'Tag', inverse: 'people', many: true}}},
  Employee: {parent: 'Person', attributes: {salary: Type.Double}},
  Pet: {attributes: {name: Type.String}, relationships: {owner: {to: 'Person', inverse: 'pets'}}},
  Tag: {attributes: {name: Type.String}, relationships: {people: {to: 'Person', inverse: 'tags', many: true}}},
};
const PATH = `${FOLDER}/People.sqlite`;
const ADD = 'addPersistentStoreWithType:configuration:URL:options:error:';
const symbol = (x, name) => x.read(x.objc.resolveData(`_${name}`));
const coordinator = async (x, model) => x.make('NSPersistentStoreCoordinator', 'initWithManagedObjectModel:', model);
const add = async (x, owner, {type = 'NSSQLiteStoreType', path = PATH, options = 0} = {}) => x.failing(async slot => x.send(owner, ADD, symbol(x, type), 0, path ? await x.url(path) : 0, options, slot));

test('creates a store with the tables and metadata Core Data uses', async t => {
  const x = await coreData(t), owner = await coordinator(x, await codeModel(x, SPEC));
  const changes = await x.observe('NSPersistentStoreCoordinatorStoresDidChangeNotification');
  const [store, error] = await add(x, owner);
  assert.equal(error, 0);
  assert.deepEqual(changes.map(change => change.added.length), [undefined]);
  assert.equal(await x.send(await x.entry(changes[0].info, 'added'), 'count'), 1);
  assert.deepEqual(await x.list(await x.send(owner, 'persistentStores')), [store]);
  assert.equal(await x.send(owner, 'persistentStoreForURL:', await x.url(PATH)), store);
  assert.equal(await x.text(await x.send(store, 'type')), 'SQLite');
  const db = await databaseOf(await x.readFile(PATH));
  t.onTestFinished(() => db.close());
  assert.deepEqual([...db.tables().keys()].sort(), ['ZPERSON', 'ZPET', 'ZTAG', 'Z_1FRIENDS', 'Z_1TAGS', 'Z_METADATA', 'Z_PRIMARYKEY']);
  assert.deepEqual(db.tables().get('ZPERSON'), ['Z_PK', 'Z_ENT', 'Z_OPT', 'ZAGE', 'ZNAME', 'ZSALARY']);
  assert.deepEqual(db.tables().get('ZPET'), ['Z_PK', 'Z_ENT', 'Z_OPT', 'ZNAME', 'ZOWNER', 'Z1_OWNER']);
  assert.deepEqual(db.tables().get('Z_1TAGS'), ['Z_1PEOPLE', 'Z_4TAGS']);
  assert.deepEqual(db.tables().get('Z_1FRIENDS'), ['Z_1FRIENDS', 'REFLEXIVE']);
  assert.deepEqual(db.all('SELECT * FROM Z_PRIMARYKEY ORDER BY Z_ENT'), [[1, 'Person', 0, 0], [2, 'Employee', 1, 0], [3, 'Pet', 0, 0], [4, 'Tag', 0, 0]]);
  const metadata = await x.send(owner, 'metadataForPersistentStore:', store);
  assert.equal(await x.text(await x.entry(metadata, 'NSStoreType')), 'SQLite');
  assert.equal(await x.text(await x.entry(metadata, 'NSStoreUUID')), await x.text(await x.send(store, 'identifier')));
  assert.deepEqual(await x.keys(await x.entry(metadata, 'NSStoreModelVersionHashes')), ['Employee', 'Person', 'Pet', 'Tag']);
});
test('opens the store again with its own metadata, and refuses it to another model', async t => {
  const x = await coreData(t), model = await codeModel(x, SPEC), first = await coordinator(x, model);
  const [store] = await add(x, first), uuid = await x.text(await x.send(store, 'identifier'));
  const metadata = await x.send(x.cls('NSMutableDictionary'), 'dictionaryWithDictionary:', await x.send(store, 'metadata'));
  await x.send(metadata, 'setObject:forKey:', await x.str('yes'), await x.str('imported'));
  await x.send(first, 'setMetadata:forPersistentStore:', metadata, store);
  assert.equal(await x.send(first, 'removePersistentStore:error:', store, 0), 1);
  assert.equal(await x.send(await x.send(first, 'persistentStores'), 'count'), 0);
  const second = await coordinator(x, model), [again, error] = await add(x, second);
  assert.equal(error, 0);
  assert.equal(await x.text(await x.send(again, 'identifier')), uuid);
  assert.equal(await x.send(model, 'isConfiguration:compatibleWithStoreMetadata:', 0, await x.send(again, 'metadata')), 1);
  const other = await codeModel(x, {Person: {attributes: {name: Type.String, email: Type.String}}});
  const [refused, mismatch] = await add(x, await coordinator(x, other));
  assert.equal(refused, 0);
  assert.equal(await x.code32(mismatch), 134100);
  assert.ok(await x.entry(await x.send(mismatch, 'userInfo'), 'metadata'));
  const [read] = await x.failing(async slot => x.send(x.cls('NSPersistentStoreCoordinator'), 'metadataForPersistentStoreOfType:URL:error:', 0, await x.url(PATH), slot));
  assert.equal(await x.text(await x.entry(read, 'NSStoreUUID')), uuid);
});
test('opens in-memory and binary stores and refuses an unknown type', async t => {
  const x = await coreData(t), owner = await coordinator(x, await codeModel(x, SPEC));
  for (const [type, path] of [['NSInMemoryStoreType', null], ['NSBinaryStoreType', `${FOLDER}/People.bin`]]) {
    const [store, error] = await add(x, owner, {type, path});
    assert.equal(error, 0);
    assert.equal(await x.text(await x.send(store, 'type')), type === 'NSBinaryStoreType' ? 'Binary' : 'InMemory');
  }
  const [missing, unknown] = await x.failing(async slot => x.send(owner, ADD, await x.str('Cloud'), 0, await x.url(PATH), 0, slot));
  assert.equal(missing, 0);
  assert.equal(await x.code32(unknown), 134000);
});
test('reports a file that is no store', async t => {
  const x = await coreData(t), owner = await coordinator(x, await codeModel(x, SPEC));
  await x.writeFile(PATH, new TextEncoder().encode('This is a letter, not a database.'));
  const [store, error] = await add(x, owner);
  assert.equal(store, 0);
  assert.equal(await x.code32(error), 259);
  const [none, absent] = await add(x, owner, {path: `${FOLDER}/Gone.sqlite`, options: await x.dictionary({NSReadOnlyPersistentStoreOption: await x.numberOf(1)})});
  assert.equal(none, 0);
  assert.equal(await x.code32(absent), 260);
});
test('opens a file in Apple\'s layout, with its log, and names its records by URI', async t => {
  const x = await coreData(t), {bytes, log, uuid} = await appleLibrary();
  await x.writeFile(PATH, bytes);
  await x.writeFile(`${PATH}-wal`, log);
  const model = await codeModel(x, {Shelf: {attributes: {title: Type.String}, relationships: {books: {to: 'Book', inverse: 'shelf', many: true}}}, Book: {attributes: {title: Type.String}, relationships: {shelf: {to: 'Shelf', inverse: 'books'}}}});
  const owner = await coordinator(x, model), [store, error] = await add(x, owner, {options: await x.dictionary({NSIgnorePersistentStoreVersioningOption: await x.numberOf(1)})});
  assert.equal(error, 0);
  assert.equal(await x.text(await x.send(store, 'identifier')), uuid);
  const url = await x.send(x.cls('NSURL'), 'URLWithString:', await x.str(`x-coredata://${uuid}/Book/p2`));
  const id = await x.send(owner, 'managedObjectIDForURIRepresentation:', url);
  assert.equal(await x.send(id, 'persistentStore'), store);
  assert.equal(await x.send(id, 'isTemporaryID'), 0);
  assert.equal(await x.text(await x.send(await x.send(id, 'URIRepresentation'), 'absoluteString')), `x-coredata://${uuid}/Book/p2`);
  assert.equal(await x.send(owner, 'managedObjectIDForURIRepresentation:', await x.send(x.cls('NSURL'), 'URLWithString:', await x.str('x-coredata://OTHER/Book/p2'))), 0);
  const db = await databaseOf(await x.readFile(PATH));
  t.onTestFinished(() => db.close());
  assert.deepEqual(db.all('SELECT ZTITLE FROM ZBOOK ORDER BY Z_PK'), [['Dune'], ['Emma']]);
  assert.equal(await x.readFile(`${PATH}-wal`), undefined);
});
test('applies only the committed frames of a write-ahead log', async () => {
  const {bytes, log} = await appleLibrary(), {withLog} = await import('../../../src/runtime/ios/coredata/store/wal.ts');
  const titles = async image => { const db = await databaseOf(image); try { return db.all('SELECT ZTITLE FROM ZBOOK ORDER BY Z_PK').flat(); } finally { db.close(); } };
  assert.deepEqual(await titles(withLog(bytes, undefined)), ['Dune']);
  assert.deepEqual(await titles(withLog(bytes, log)), ['Dune', 'Emma']);
  assert.deepEqual(await titles(withLog(bytes, logged(log, {torn: true}))), ['Dune']);
});
test('removing a store that an observer of the removal removes takes no other store', async t => {
  const x = await coreData(t), owner = await coordinator(x, await codeModel(x, SPEC));
  const [first] = await add(x, owner), [second] = await add(x, owner, {type: 'NSInMemoryStoreType', path: null});
  let nested = 0;
  const watcher = x.instance('Watcher', [['leaving:', x.code(async () => { if (!nested++) await x.send(owner, 'removePersistentStore:error:', first, 0); })]]);
  x.install({'__objc_classlist': [watcher]});
  await x.send(await x.send(x.cls('NSNotificationCenter'), 'defaultCenter'), 'addObserver:selector:name:object:', await x.send(watcher, 'new'), x.sel('leaving:'), symbol(x, 'NSPersistentStoreCoordinatorWillRemoveStoreNotification'), 0);
  await x.send(owner, 'removePersistentStore:error:', first, 0);
  assert.equal(nested, 2);
  assert.deepEqual(await x.list(await x.send(owner, 'persistentStores')), [second]);
});
