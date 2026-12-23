import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {library} from './library.mjs';

const TYPES = {1: 'insert', 2: 'delete', 3: 'move', 4: 'update'};
/** A controller over books by author and page count, and a log of what its delegate hears. */
async function controlled(t, {sections = 'author.name', sort = ['author.name', 'pages'], where} = {}) {
  const log = [];
  let x;
  const path = async pointer => pointer ? `${await x.send(pointer, 'section')}.${await x.send(pointer, 'row')}` : null;
  const classes = {Listener: ['NSObject', {
    'controllerWillChangeContent:': [async () => { log.push('will'); }, 'v12@0:4@8'],
    'controllerDidChangeContent:': [async () => { log.push('did'); }, 'v12@0:4@8'],
    'controller:didChangeObject:atIndexPath:forChangeType:newIndexPath:': [async (self, _, controller, object, from, type, to) => { log.push([TYPES[type], await x.getText(object, 'title'), await path(from), await path(to)]); }, 'v28@0:4@8@12@16I20@24'],
    'controller:didChangeSection:atIndex:forChangeType:': [async (self, _, controller, info, index, type) => { log.push([TYPES[type], await x.text(await x.send(info, 'name')), index]); }, 'v24@0:4@8@12I16I20'],
  }]};
  x = await library(t, {classes, spec: {
    Book: {attributes: {title: 700, pages: 200}, relationships: {author: {to: 'Author', inverse: 'books'}}},
    Author: {attributes: {name: 700}, relationships: {books: {to: 'Book', inverse: 'author', many: true}}},
  }});
  const {send} = x, context = await x.context(), named = {};
  for (const name of ['Ada', 'Ben', 'Cleo']) named[name] = await x.add(context, 'Author', {name});
  const add = async (title, pages, author) => { named[title] = await x.add(context, 'Book', {title, pages: await x.numberOf(pages), author: named[author]}); return named[title]; };
  await add('One', 10, 'Ada'); await add('Two', 20, 'Ada'); await add('Three', 30, 'Ada'); await add('Four', 10, 'Ben');
  await x.save(context);
  const request = await send(x.cls('NSFetchRequest'), 'fetchRequestWithEntityName:', await x.str('Book'));
  await send(request, 'setSortDescriptors:', await x.array(await Promise.all(sort.map(key => x.sort(key)))));
  if (where) await send(request, 'setPredicate:', await x.predicate(where));
  const controller = await x.make('NSFetchedResultsController', 'initWithFetchRequest:managedObjectContext:sectionNameKeyPath:cacheName:', request, context, sections ? await x.str(sections) : 0, 0);
  const listener = await x.make('Listener');
  await send(controller, 'setDelegate:', listener);
  const shown = async () => Promise.all((await x.list(await send(controller, 'sections'))).map(async info => { const name = await send(info, 'name'); return [name ? await x.text(name) : null, await Promise.all((await x.list(await send(info, 'objects'))).map(book => x.getText(book, 'title')))]; }));
  const settle = async run => { await run(); await send(context, 'processPendingChanges'); return log.splice(0); };
  return {...x, lib: x, context, named, add, controller, listener, shown, settle, indexPath: async (section, row) => send(x.cls('NSIndexPath'), 'indexPathForRow:inSection:', row, section)};
}
test('groups results into sections', async t => {
  const x = await controlled(t), {send, controller, named} = x;
  assert.equal(await send(controller, 'fetchedObjects'), 0);
  assert.equal(await send(controller, 'performFetch:', 0), 1);
  assert.deepEqual(await x.shown(), [['Ada', ['One', 'Two', 'Three']], ['Ben', ['Four']]]);
  assert.equal(await send(controller, 'objectAtIndexPath:', await x.indexPath(1, 0)), named.Four);
  const place = await send(controller, 'indexPathForObject:', named.Three);
  assert.deepEqual([await send(place, 'section'), await send(place, 'row')], [0, 2]);
  assert.deepEqual(await Promise.all((await x.list(await send(controller, 'sectionIndexTitles'))).map(x.text)), ['A', 'B']);
  assert.equal(await send(controller, 'sectionForSectionIndexTitle:atIndex:', await x.str('B'), 1), 1);
  await x.raises(async () => send(controller, 'objectAtIndexPath:', await x.indexPath(0, 9)), /no object at index 9 in section at index 0/);
});
test('tells its delegate what changed', async t => {
  const x = await controlled(t), {send, controller, named, context, settle} = x;
  await send(controller, 'performFetch:', 0);
  assert.deepEqual(await settle(() => x.add('Half', 15, 'Ada')), ['will', ['insert', 'Half', null, '0.1'], 'did']);
  assert.deepEqual(await settle(() => x.set(x.named.One, 'title', 0)), ['will', ['update', null, '0.0', null], 'did']);
  await x.set(named.One, 'title', await x.str('One'));
  await settle(() => {});
  assert.deepEqual(await settle(async () => x.set(named.One, 'pages', await x.numberOf(99))), ['will', ['move', 'One', '0.0', '0.3'], 'did']);
  assert.deepEqual(await settle(() => send(context, 'deleteObject:', named.Four)), ['will', ['delete', 'Ben', 1], ['delete', 'Four', '1.0', null], 'did']);
  assert.deepEqual(await settle(() => x.set(named.Two, 'author', named.Cleo)), ['will', ['insert', 'Cleo', 1], ['move', 'Two', '0.1', '1.0'], 'did']);
  assert.deepEqual(await x.shown(), [['Ada', ['Half', 'Three', 'One']], ['Cleo', ['Two']]]);
  assert.deepEqual(await settle(async () => x.set(named.Ada, 'name', await x.str('Ada L.'))), []);
});
test('follows objects into and out of its predicate, and saves of other contexts', async t => {
  const x = await controlled(t, {sections: null, sort: ['pages'], where: 'pages < 25'}), {send, controller, named, context, settle} = x;
  await send(controller, 'performFetch:', 0);
  assert.deepEqual(await settle(async () => x.set(named.Three, 'pages', await x.numberOf(5))), ['will', ['insert', 'Three', null, '0.0'], 'did']);
  assert.deepEqual(await settle(async () => x.set(named.Two, 'pages', await x.numberOf(50))), ['will', ['delete', 'Two', '0.3', null], 'did']);
  await x.save(context);
  const other = await x.lib.context();
  let note = 0;
  await send(await send(x.cls('NSNotificationCenter'), 'defaultCenter'), 'addObserverForName:object:queue:usingBlock:', x.symbol('NSManagedObjectContextDidSaveNotification'), other, 0, x.block(async value => { note = await send(value, 'retain'); }));
  await x.lib.add(other, 'Book', {title: 'Elsewhere', pages: await x.numberOf(7)});
  await x.save(other);
  assert.deepEqual(await settle(() => send(context, 'mergeChangesFromContextDidSaveNotification:', note)), ['will', ['insert', 'Elsewhere', null, '0.1'], 'did']);
  await settle(() => x.add('Draft', 6, 'Ada'));
  assert.deepEqual(await settle(() => send(context, 'rollback')), ['will', ['delete', null, '0.1', null], 'did']);
  await send(controller, 'setDelegate:', 0);
  await settle(() => x.add('Silent', 1, 'Ada'));
  assert.equal(await send(await send(controller, 'fetchedObjects'), 'count'), 4);
});
test('shows one empty section without results and refuses unsorted requests', async t => {
  const x = await controlled(t, {sections: null, sort: ['pages'], where: 'pages > 1000'}), {send, controller} = x;
  await send(controller, 'performFetch:', 0);
  assert.deepEqual(await x.shown(), [[null, []]]);
  const request = await send(x.cls('NSFetchRequest'), 'fetchRequestWithEntityName:', await x.str('Book'));
  await x.raises(() => x.make('NSFetchedResultsController', 'initWithFetchRequest:managedObjectContext:sectionNameKeyPath:cacheName:', request, x.context, 0, 0), /requires a fetch request with sort descriptors/);
});
