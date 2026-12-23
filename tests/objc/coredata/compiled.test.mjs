import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {FOLDER, Rule, Type} from './fixture.mjs';
import {comparison, compileModel, decimalDefault, elementOf, request, strange} from './compiled-model.mjs';
import {databaseFile} from './apple-store.mjs';
import {library} from './library.mjs';
import {GuestExit} from '../../../src/runtime/ios/runtime/fault.ts';

const COMPILED = 'Payload/Test.app/Shop.mom';
const shop = (t, spec, archive = {}, options = {}) => library(t, {
  classes: {}, files: new Map([[COMPILED, compileModel(spec, archive)]]), path: `${FOLDER}/Shop.sqlite`,
  model: async x => x.make('NSManagedObjectModel', 'initWithContentsOfURL:', await x.url(`/${COMPILED}`)), ...options,
});
const TOYS = {
  Box: {attributes: {name: Type.String}, relationships: {toys: {to: 'Toy', inverse: 'box', many: true, ordered: true, rule: Rule.Cascade}}},
  Toy: {attributes: {name: {type: Type.String, required: true}, price: {type: Type.Decimal, default: decimalDefault(1995, -2)}, debt: {type: Type.Decimal, default: decimalDefault(123456789012345678901n, 3, true)}, draft: {type: Type.String, transient: true}, photo: {type: Type.Binary, external: true}}, relationships: {box: {to: 'Box', inverse: 'toys'}}, fetched: {others: request('Toy', comparison('name', 5, 'Bear'))}},
};

test('reads the flags of properties as momc writes them', async t => {
  const x = await shop(t, TOYS), {send} = x;
  const found = {};
  for (const entity of await x.list(await send(x.model, 'entities')))
    for (const property of await x.list(await send(entity, 'properties'))) {
      const flags = ['isOptional', 'isTransient', 'isIndexed', 'isOrdered', 'allowsExternalBinaryDataStorage'];
      const set = [];
      for (const flag of flags) if (await send(property, 'respondsToSelector:', x.sel(flag)) && await send(property, flag)) set.push(flag);
      found[await x.text(await send(property, 'name'))] = set;
    }
  assert.deepEqual(found.toys, ['isOptional', 'isOrdered']);
  assert.deepEqual(found.box, ['isOptional']);
  assert.deepEqual(found.draft, ['isOptional', 'isTransient']);
  assert.deepEqual(found.photo, ['isOptional', 'allowsExternalBinaryDataStorage']);
  assert.deepEqual(found.others, ['isOptional', 'isTransient']);
});
test('reads decimal defaults', async t => {
  const x = await shop(t, TOYS), context = await x.context(), toy = await x.add(context, 'Toy');
  assert.equal(await x.text(await x.send(await x.get(toy, 'price'), 'stringValue')), '19.95');
  assert.equal(await x.text(await x.send(await x.get(toy, 'debt'), 'stringValue')), '-123456789012345678901000');
});
test('reads and writes values kept beside the store', async t => {
  const x = await shop(t, TOYS), {send} = x, context = await x.context();
  await x.add(context, 'Toy', {name: 'Bear', photo: await x.data(Uint8Array.of(1, 2, 3))});
  await x.add(context, 'Toy', {name: 'Kite'});
  await x.save(context);
  await send(x.owner, 'removePersistentStore:error:', x.store, 0);
  const uuid = 'C2E0E3F1-6E0C-4B2E-9A58-4F3A3B1E9A11', path = `${FOLDER}/Shop.sqlite`;
  const image = await databaseFile([['UPDATE ZTOY SET ZPHOTO = ? WHERE ZNAME = ?', [Uint8Array.of(2, ...new TextEncoder().encode(uuid), 0), 'Kite']]], await x.readFile(path));
  await x.writeFile(path, image);
  await send(await send(x.cls('NSFileManager'), 'defaultManager'), 'createDirectoryAtPath:withIntermediateDirectories:attributes:error:', await x.str(`${FOLDER}/.Shop_SUPPORT/_EXTERNAL_DATA`), 1, 0, 0);
  await x.writeFile(`${FOLDER}/.Shop_SUPPORT/_EXTERNAL_DATA/${uuid}`, Uint8Array.of(9, 8, 7));
  const again = await x.context((await x.coordinate()).owner);
  const query = await send(x.cls('NSFetchRequest'), 'fetchRequestWithEntityName:', await x.str('Toy'));
  await send(query, 'setSortDescriptors:', await x.array([await x.sort('name')]));
  const photos = [];
  for (const toy of await x.list(await send(again, 'executeFetchRequest:error:', query, 0))) photos.push([...await x.bytesOf(await x.get(toy, 'photo'))]);
  assert.deepEqual(photos, [[1, 2, 3], [9, 8, 7]]);
});
test('evaluates stored predicates about elements of a collection', async t => {
  const templates = {pair: request('Box', comparison(elementOf('toys', 'SIZE'), 4, 2)), first: request('Box', comparison(elementOf('toys.name', 'FIRST'), 4, 'Bear')), last: request('Box', comparison(elementOf('toys.name', 'LAST'), 4, 'Bear'))};
  const x = await shop(t, TOYS, {templates}), {send} = x, context = await x.context();
  for (const [box, toys] of Object.entries({A: ['Bear', 'Kite'], B: ['Kite', 'Ball', 'Bear'], C: []})) {
    const parent = await x.add(context, 'Box', {name: box});
    for (const name of toys) await x.set(await x.add(context, 'Toy', {name}), 'box', parent);
  }
  await x.save(context);
  const names = async template => {
    const query = await send(x.model, 'fetchRequestFromTemplateWithName:substitutionVariables:', await x.str(template), await x.dictionary({}));
    return Promise.all((await x.list(await send(context, 'executeFetchRequest:error:', query, 0))).map(box => x.getText(box, 'name')));
  };
  assert.deepEqual([await names('pair'), await names('first'), await names('last')], [['A'], ['A'], ['B']]);
});
test('fails only where a stored predicate it cannot evaluate is used', async t => {
  const odd = comparison(strange, 4, 1);
  const spec = {Toy: {attributes: {name: Type.String, code: {type: Type.Integer32, validate: [odd]}}, fetched: {others: request('Toy', odd)}}};
  const x = await shop(t, spec, {templates: {odd: request('Toy', odd), plain: request('Toy', comparison('name', 4, 'Bear'))}}), {send} = x, context = await x.context();
  const toy = await x.add(context, 'Toy', {name: 'Bear'});
  const run = async name => x.list(await send(context, 'executeFetchRequest:error:', await send(x.model, 'fetchRequestTemplateForName:', await x.str(name)), 0));
  assert.deepEqual(await run('plain'), [toy]);
  await x.raises(run('odd'), /NSStrangeExpression are not implemented/);
  await x.raises(x.get(toy, 'others'), /NSStrangeExpression are not implemented/);
  await x.save(context);
  await x.set(toy, 'code', await x.numberOf(3));
  await x.raises(x.save(context), /NSStrangeExpression are not implemented/);
});
for (const [name, failure] of [['the end of the app', new GuestExit(3)], ['an internal fault', new TypeError('no such thing')]]) test(`${name} while a predicate is read is not taken for a predicate`, async t => {
  const odd = comparison(strange, 4, 1), classes = {NSStrangeExpression: ['NSObject', {'initWithCoder:': () => { throw failure; }}]};
  await assert.rejects(shop(t, TOYS, {templates: {odd: request('Toy', odd)}}, {classes}), error => error === failure);
});
