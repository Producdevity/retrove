import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {codeModel, coreData, Rule, Type} from './fixture.mjs';
import {comparison, compileModel, modelFolder} from './compiled-model.mjs';

const SPEC = {
  Person: {class: 'Person', attributes: {name: Type.String, age: {type: Type.Integer32, default: x => x.numberOf(18)}}, relationships: {pets: {to: 'Pet', inverse: 'owner', many: true, rule: Rule.Cascade}}},
  Employee: {parent: 'Person', attributes: {salary: Type.Double}},
  Pet: {attributes: {name: {type: Type.String, required: true}}, relationships: {owner: {to: 'Person', inverse: 'pets'}}},
};
const COMPILED = {...SPEC, Person: {...SPEC.Person, attributes: {name: Type.String, age: {type: Type.Integer32, default: 18}}}};
const hash = byte => new Uint8Array(32).fill(byte);
const entity = async (x, model, name) => x.entry(await x.send(model, 'entitiesByName'), name);

async function checkPeople(x, model) {
  const {send, keys, text} = x;
  assert.deepEqual(await keys(await send(model, 'entitiesByName')), ['Employee', 'Person', 'Pet']);
  const person = await entity(x, model, 'Person'), employee = await entity(x, model, 'Employee'), pet = await entity(x, model, 'Pet');
  assert.equal(await text(await send(person, 'managedObjectClassName')), 'Person');
  assert.equal(await text(await send(pet, 'managedObjectClassName')), 'NSManagedObject');
  assert.equal(await send(employee, 'superentity'), person);
  assert.equal(await send(employee, 'isKindOfEntity:', person), 1);
  assert.equal(await send(person, 'isKindOfEntity:', employee), 0);
  assert.deepEqual(await keys(await send(employee, 'attributesByName')), ['age', 'name', 'salary']);
  assert.deepEqual(await keys(await send(employee, 'relationshipsByName')), ['pets']);
  const pets = await x.entry(await send(person, 'relationshipsByName'), 'pets'), owner = await x.entry(await send(pet, 'relationshipsByName'), 'owner');
  assert.equal(await send(pets, 'inverseRelationship'), owner);
  assert.equal(await send(pets, 'destinationEntity'), pet);
  assert.deepEqual([await send(pets, 'isToMany'), await send(owner, 'isToMany'), await send(pets, 'deleteRule')], [1, 0, Rule.Cascade]);
  assert.equal(await x.entry(await send(employee, 'propertiesByName'), 'pets'), pets);
  const age = await x.entry(await send(person, 'attributesByName'), 'age');
  assert.equal(await send(await send(age, 'defaultValue'), 'intValue'), 18);
  assert.equal(await text(await send(age, 'attributeValueClassName')), 'NSNumber');
  const name = await x.entry(await send(pet, 'attributesByName'), 'name');
  assert.equal(await send(name, 'isOptional'), 0);
  assert.equal(await send(name, 'entity'), pet);
}

test('describes a model built in code', async t => {
  const x = await coreData(t);
  await checkPeople(x, await codeModel(x, SPEC));
});
test('opens a compiled model with its current version and hashes', async t => {
  const old = compileModel({Person: {attributes: {name: Type.String}}}), now = compileModel(COMPILED);
  const files = modelFolder('Payload/Test.app/People.momd', {'People': [old, {Person: hash(1)}], 'People 2': [now, {Person: hash(2), Employee: hash(3), Pet: hash(4)}]}, 'People 2');
  const x = await coreData(t, {files});
  const model = await x.make('NSManagedObjectModel', 'initWithContentsOfURL:', await x.url('/Payload/Test.app/People.momd'));
  await checkPeople(x, model);
  assert.deepEqual(await x.bytesOf(await x.entry(await x.send(model, 'entityVersionHashesByName'), 'Pet')), hash(4));
  assert.equal(await x.send(await x.send(model, 'versionIdentifiers'), 'count'), 1);
});
test('merges the models of a bundle and finds the version a store was written with', async t => {
  const old = compileModel({Person: {attributes: {name: Type.String}}}), now = compileModel(COMPILED);
  const files = new Map([...modelFolder('Payload/Test.app/People.momd', {'People': [old, {Person: hash(1)}], 'People 2': [now, {Person: hash(2), Employee: hash(3), Pet: hash(4)}]}, 'People 2'), ['Payload/Test.app/Log.mom', compileModel({Event: {attributes: {time: Type.Date}}})]]);
  const x = await coreData(t, {files});
  const merged = await x.send(x.cls('NSManagedObjectModel'), 'mergedModelFromBundles:', 0);
  assert.deepEqual(await x.keys(await x.send(merged, 'entitiesByName')), ['Employee', 'Event', 'Person', 'Pet']);
  const metadata = await x.dictionary({NSStoreModelVersionHashes: await x.dictionary({Person: await x.data(hash(1))})});
  const found = await x.send(x.cls('NSManagedObjectModel'), 'mergedModelFromBundles:forStoreMetadata:', 0, metadata);
  assert.deepEqual(await x.keys(await x.send(found, 'entitiesByName')), ['Person']);
  assert.equal(await x.send(found, 'isConfiguration:compatibleWithStoreMetadata:', 0, metadata), 1);
  assert.equal(await x.send(merged, 'isConfiguration:compatibleWithStoreMetadata:', 0, metadata), 0);
});
test('reads fetch request templates, configurations and validation predicates', async t => {
  const spec = {Pet: {attributes: {name: {type: Type.String, validate: [comparison('length', 3, 2)]}, age: Type.Integer32}}, Toy: {attributes: {name: Type.String}}};
  const bytes = compileModel(spec, {configurations: {Cloud: ['Pet']}, templates: {older: b => b.object('NSFetchRequest', {NSEntity: b.entities.Pet, NSPredicate: comparison('age', 2, {variable: 'AGE'})(b), NSFetchLimit: 5})}});
  const x = await coreData(t, {files: new Map([['Payload/Test.app/Pets.mom', bytes]])});
  const model = await x.make('NSManagedObjectModel', 'initWithContentsOfURL:', await x.url('/Payload/Test.app/Pets.mom'));
  const name = await x.entry(await x.send(await entity(x, model, 'Pet'), 'attributesByName'), 'name');
  const [rule] = await x.list(await x.send(name, 'validationPredicates'));
  assert.equal(await x.text(await x.send(rule, 'predicateFormat')), 'length >= 2');
  assert.deepEqual(await x.texts(await x.send(model, 'configurations')), ['Cloud']);
  const cloud = await x.list(await x.send(model, 'entitiesForConfiguration:', await x.str('Cloud')));
  assert.deepEqual(cloud, [await entity(x, model, 'Pet')]);
  const request = await x.send(model, 'fetchRequestFromTemplateWithName:substitutionVariables:', await x.str('older'), await x.dictionary({AGE: await x.numberOf(7)}));
  assert.equal(await x.text(await x.send(await x.send(request, 'predicate'), 'predicateFormat')), 'age > 7');
  assert.equal(await x.send(request, 'fetchLimit'), 5);
  assert.equal(await x.text(await x.send(request, 'entityName')), 'Pet');
});
test('copies a model without sharing its entities', async t => {
  const x = await coreData(t), model = await codeModel(x, SPEC);
  const copy = await x.send(model, 'copy');
  await checkPeople(x, copy);
  assert.notEqual(await entity(x, copy, 'Pet'), await entity(x, model, 'Pet'));
  assert.equal(await x.send(copy, 'isEqual:', model), 1);
  await x.send(await entity(x, copy, 'Pet'), 'setVersionHashModifier:', await x.str('2'));
  assert.equal(await x.send(copy, 'isEqual:', model), 0);
});
test('refuses two different entities of one name', async t => {
  const x = await coreData(t);
  const models = await x.array([await codeModel(x, SPEC), await codeModel(x, {Pet: {attributes: {other: Type.String}}})]);
  await x.raises(x.send(x.cls('NSManagedObjectModel'), 'modelByMergingModels:', models), /two different entities named 'Pet'/);
});
test('leaves Core Data out of an app that does not link it', async t => {
  const {fixture} = await import('../fixture.mjs'), {demandedFrameworks} = await import('../../../src/runtime/ios/frameworks/catalog.ts');
  const x = await fixture(t);
  await x.objc.demanded.install(demandedFrameworks([{name: '_OBJC_CLASS_$_UIView', library: '/System/Library/Frameworks/UIKit.framework/UIKit'}]));
  assert.equal(x.objc.resolveData('_NSSQLiteStoreType'), null);
});
