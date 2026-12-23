import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {databaseOf} from './apple-store.mjs';
import {compileModel, modelFolder} from './compiled-model.mjs';
import {FOLDER, Type} from './fixture.mjs';
import {library} from './library.mjs';

const hash = byte => new Uint8Array(32).fill(byte);
const STORE = `${FOLDER}/Shop.sqlite`, COPY = `${FOLDER}/Copy.sqlite`;
const OLD = {
  Person: {attributes: {name: Type.String, age: Type.Integer32, gone: Type.String}, relationships: {pets: {to: 'Pet', inverse: 'owner', many: true}, best: {to: 'Pet', inverse: 'admirer'}}},
  Pet: {attributes: {name: Type.String}, relationships: {owner: {to: 'Person', inverse: 'pets'}, admirer: {to: 'Person', inverse: 'best'}}},
  Unused: {attributes: {note: Type.String}},
};
const NEW = {
  Being: {abstract: true, attributes: {name: Type.String}},
  Human: {parent: 'Being', renaming: 'Person', attributes: {years: {type: Type.Integer32, renaming: 'age'}, level: {type: Type.Integer16, required: true, default: 7}}, relationships: {animals: {to: 'Pet', inverse: 'owners', many: true, renaming: 'pets'}, best: {to: 'Pet', inverse: 'admirer'}}},
  Pet: {parent: 'Being', relationships: {owners: {to: 'Human', inverse: 'animals', many: true, renaming: 'owner'}, admirer: {to: 'Human', inverse: 'best'}}},
  Shop: {attributes: {title: Type.String}},
};
/** An app with both versions of its model and a store of the first. */
async function shop(t, next = NEW, options = {}) {
  const hashes = (spec, first) => Object.fromEntries(Object.keys(spec).map((name, index) => [name, hash(first + index)]));
  const files = new Map([...modelFolder('Payload/Test.app/Shop.momd', {Shop: [compileModel(OLD), hashes(OLD, 1)], 'Shop 2': [compileModel(next), hashes(next, 20)]}, 'Shop 2'), ...(options.files ?? [])]);
  const x = await library(t, {files}), {send} = x;
  const versions = [await x.make('NSManagedObjectModel', 'initWithContentsOfURL:', await x.url('/Payload/Test.app/Shop.momd/Shop.mom')), await x.make('NSManagedObjectModel', 'initWithContentsOfURL:', await x.url('/Payload/Test.app/Shop.momd'))];
  x.model = versions[0];
  const {owner, store} = await x.coordinate(0, STORE), context = await x.context(owner);
  await send(store, 'setMetadata:', await x.dictionary({Mine: await x.str('kept')}));
  const ada = await x.add(context, 'Person', {name: 'Ada', age: await x.numberOf(36), gone: 'x'});
  const [rex, tom] = [await x.add(context, 'Pet', {name: 'Rex', owner: ada}), await x.add(context, 'Pet', {name: 'Tom', owner: ada})];
  await x.set(ada, 'best', tom);
  await x.add(context, 'Unused', {note: 'dropped'});
  await x.save(context);
  const uuid = await x.text(await send(store, 'identifier'));
  await send(owner, 'removePersistentStore:error:', store, 0);
  const yes = await x.numberOf(1);
  return {...x, lib: x, versions, uuid, rex, tom, automatic: await x.dictionary({NSMigratePersistentStoresAutomaticallyOption: yes, NSInferMappingModelAutomaticallyOption: yes}), migrateOnly: await x.dictionary({NSMigratePersistentStoresAutomaticallyOption: yes})};
}
async function checkMigrated(x, path, options = 0) {
  const {send} = x;
  x.lib.model = x.versions[1];
  const {owner, store} = await x.lib.coordinate(options, path), context = await x.context(owner);
  const all = async entity => x.list(await send(context, 'executeFetchRequest:error:', await send(x.cls('NSFetchRequest'), 'fetchRequestWithEntityName:', await x.str(entity)), 0));
  const [ada] = await all('Human'), pets = await all('Pet');
  assert.deepEqual([await x.getText(ada, 'name'), await x.getNumber(ada, 'years'), await x.getNumber(ada, 'level')], ['Ada', 36, 7]);
  assert.deepEqual((await Promise.all(pets.map(pet => x.getText(pet, 'name')))).sort(), ['Rex', 'Tom']);
  assert.deepEqual((await x.members(await x.get(ada, 'animals'))).sort(), [...pets].sort());
  assert.equal(await x.getText(await x.get(ada, 'best'), 'name'), 'Tom');
  assert.deepEqual(await x.members(await x.get(pets[0], 'owners')), [ada]);
  assert.equal((await all('Being')).length, 3);
  assert.equal(await x.text(await send(store, 'identifier')), x.uuid);
  assert.equal(await x.text(await x.entry(await send(store, 'metadata'), 'Mine')), 'kept');
  await x.add(context, 'Shop', {title: 'New'});
  await x.save(context);
  return {owner, store};
}
test('migrates a store to the next version of its model', async t => {
  const x = await shop(t);
  await checkMigrated(x, STORE, x.automatic);
  const db = await databaseOf(await x.readFile(STORE));
  t.onTestFinished(() => db.close());
  assert.deepEqual(db.all('SELECT Z_NAME FROM Z_PRIMARYKEY ORDER BY Z_ENT').flat(), ['Being', 'Human', 'Pet', 'Shop']);
  await checkMigrated(x, STORE);
});
test('refuses a store of another version unless told to migrate and to infer', async t => {
  const x = await shop(t), before = await x.readFile(STORE);
  x.lib.model = x.versions[1];
  await x.raises(x.lib.coordinate(0, STORE), /Store: 134100/);
  await x.raises(x.lib.coordinate(x.migrateOnly, STORE), /Store: 134140/);
  assert.deepEqual(await x.readFile(STORE), before);
});
test('leaves the store alone when inference is not enough', async t => {
  const x = await shop(t, {Person: {attributes: {name: Type.Date}}}), before = await x.readFile(STORE);
  x.lib.model = x.versions[1];
  await x.raises(x.lib.coordinate(x.automatic, STORE), /Store: 134190/);
  assert.deepEqual(await x.readFile(STORE), before);
});
test('stops at a mapping model made in Xcode', async t => {
  const x = await shop(t, NEW, {files: [['Payload/Test.app/Shop.cdm', new Uint8Array([1])]]});
  x.lib.model = x.versions[1];
  await x.raises(x.lib.coordinate(x.automatic, STORE), /\.cdm files are not implemented/);
});
test('migrates into another file with a migration manager', async t => {
  const x = await shop(t), {send} = x, [source, destination] = x.versions;
  const mapping = await send(x.cls('NSMappingModel'), 'inferredMappingModelForSourceModel:destinationModel:error:', source, destination, 0);
  assert.deepEqual(await x.keys(await send(mapping, 'entityMappingsByName')), ['IEM_Add_Being', 'IEM_Add_Shop', 'IEM_Remove_Unused', 'IEM_Transform_Human', 'IEM_Transform_Pet']);
  const manager = await x.make('NSMigrationManager', 'initWithSourceModel:destinationModel:', source, destination), type = x.symbol('NSSQLiteStoreType');
  assert.equal(await send(manager, 'migrateStoreFromURL:type:options:withMappingModel:toDestinationURL:destinationType:destinationOptions:error:', await x.url(STORE), type, 0, mapping, await x.url(COPY), type, 0, 0), 1);
  await checkMigrated(x, COPY);
  x.lib.model = source;
  await x.lib.coordinate(0, STORE);
});
