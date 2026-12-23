import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {library, LIBRARY} from './library.mjs';
import {Type} from './fixture.mjs';

/** A saved library with three authors, six books, tags and chapters. */
async function shelves(t, options) {
  const x = await library(t, options), {send} = x, context = await x.context(x.owner, 2), named = {};
  for (const name of ['Ada', 'Ben', 'Cleo']) named[name] = await x.add(context, 'Author', {name});
  for (const name of ['old', 'new']) named[name] = await x.add(context, 'Tag', {name});
  const books = [['Alpha', 100, 'Ada', 'old'], ['beta', 200, 'Ada', 'new'], ['Gamma', 300, 'Ben', 'old'], ['Délta', 400, 'Ben', null], ['Epsilon', 500, null, 'new'], ['Zeta', 600, 'Ada', null]];
  for (const [title, pages, author, tag] of books) {
    const book = named[title] = await x.add(context, 'Book', {title, pages: await x.numberOf(pages), lent: await x.numberOf(pages > 300 ? 1 : 0), added: await x.date(pages * 10), author: author ? named[author] : 0});
    if (tag) await send(book, 'addTagsObject:', named[tag]);
  }
  for (const title of ['I', 'II']) await send(named.Alpha, 'addChaptersObject:', await x.add(context, 'Chapter', {title}));
  await x.save(context);
  x.request = async (entity, {where, args = [], sort = [], ...set} = {}) => {
    const request = await send(x.cls('NSFetchRequest'), 'fetchRequestWithEntityName:', await x.str(entity));
    if (where) await send(request, 'setPredicate:', typeof where === 'string' ? await x.predicate(where, ...args) : where);
    if (sort.length) await send(request, 'setSortDescriptors:', await x.array(await Promise.all(sort.map(key => typeof key === 'string' ? x.sort(key.replace(/^-/, ''), key.startsWith('-') ? 0 : 1) : key))));
    for (const [name, value] of Object.entries(set)) await send(request, `set${name[0].toUpperCase()}${name.slice(1)}:`, value);
    return request;
  };
  x.fetch = async (in_, entity, options) => {
    const [result, error] = await x.failing(async slot => send(in_, 'executeFetchRequest:error:', await x.request(entity, options), slot));
    if (!result) throw Error(await x.text(await send(error, 'description')));
    return x.list(result);
  };
  x.titles = async (in_, options) => Promise.all((await x.fetch(in_, 'Book', {sort: ['pages'], ...options})).map(book => x.getText(book, 'title')));
  x.count = async (in_, entity, options) => send(in_, 'countForFetchRequest:error:', await x.request(entity, options), 0);
  return {...x, open: x.context, context, named};
}
const CASES = [
  ['pages > 300', [], ['Délta', 'Epsilon', 'Zeta']],
  ['300 <= pages AND lent == YES', [], ['Délta', 'Epsilon', 'Zeta']],
  ['NOT (pages BETWEEN {200, 500})', [], ['Alpha', 'Zeta']],
  ['pages IN {100, 600, 7}', [], ['Alpha', 'Zeta']],
  ["title == 'Alpha' OR title == 'Zeta'", [], ['Alpha', 'Zeta']],
  ["title BEGINSWITH 'A'", [], ['Alpha']],
  ["title CONTAINS[c] 'ET'", [], ['beta', 'Zeta']],
  ["title CONTAINS[cd] 'delt'", [], ['Délta']],
  ["title LIKE '?eta'", [], ['beta', 'Zeta']],
  ["title MATCHES '.*mm.*'", [], ['Gamma']],
  ["title ENDSWITH 'ta'", [], ['beta', 'Délta', 'Zeta']],
  ["author.name == 'Ada'", [], ['Alpha', 'beta', 'Zeta']],
  ["author.name != 'Ada'", [], ['Gamma', 'Délta', 'Epsilon']],
  ["NOT (author.name < 'B')", [], ['Gamma', 'Délta', 'Epsilon']],
  ['author == nil', [], ['Epsilon']],
  ['author != nil AND pages < 300', [], ['Alpha', 'beta']],
  ["ANY tags.name == 'old'", [], ['Alpha', 'Gamma']],
  ["ALL tags.name == 'old'", [], ['Alpha', 'Gamma', 'Délta', 'Zeta']],
  ["ANY author.books.title == 'Zeta'", [], ['Alpha', 'beta', 'Zeta']],
  ['chapters.@count == 2', [], ['Alpha']],
  ['author.books.@count > 2', [], ['Alpha', 'beta', 'Zeta']],
  // SQL counts no books of no author; evaluated on objects the path gives nil.
  ['author.books.@count == 0', [], ['Epsilon'], []],
  ['author.books.@count < 1', [], ['Epsilon'], []],
  ['author.books.@count != 1', [], ['Alpha', 'beta', 'Gamma', 'Délta', 'Epsilon', 'Zeta']],
  ['author.books.@count != 2', [], ['Alpha', 'beta', 'Epsilon', 'Zeta']],
  ['author.books.@count == nil', [], [], ['Epsilon']],
  ['NOT (author.books.@count > 2)', [], ['Gamma', 'Délta', 'Epsilon']],
  ["ANY author.books.title == 'none'", [], []],
  ["ALL author.books.pages > 250", [], ['Gamma', 'Délta', 'Epsilon']],
  ["SUBQUERY(author.books, $b, $b.pages > 900).@count == 0", [], ['Alpha', 'beta', 'Gamma', 'Délta', 'Epsilon', 'Zeta'], ['Alpha', 'beta', 'Gamma', 'Délta', 'Zeta']],
  ["SUBQUERY(chapters, $c, $c.title == 'II' AND $c.book.pages == 100).@count > 0", [], ['Alpha']],
  ["pages > 100 AND title LIKE '*a'", [], ['beta', 'Gamma', 'Délta', 'Zeta']],
  ["pages == '200'", [], ['beta']],
];
test('filters with predicates in SQL and in memory', async t => {
  const x = await shelves(t), {named, send} = x;
  // Objects changed without effect make the context judge every one of them itself.
  const touched = await x.open();
  for (const book of await x.fetch(touched, 'Book')) await x.set(book, 'draft', await x.str('touched'));
  for (const book of await x.fetch(touched, 'Book')) { const value = await x.get(book, 'pages'); await x.set(book, 'pages', await x.numberOf(0)); await x.set(book, 'pages', value); }
  for (const [where, args, expected, evaluated = expected] of CASES) {
    assert.deepEqual(await x.titles(x.context, {where, args}), expected, where);
    assert.deepEqual(await x.titles(touched, {where, args}), evaluated, `${where} on objects`);
  }
  for (const [where, value, expected] of [
    ['author == %@', named.Ben, ['Gamma', 'Délta']],
    ['tags CONTAINS %@', named.new, ['beta', 'Epsilon']],
    ['%@ IN tags', named.new, ['beta', 'Epsilon']],
    ['ANY tags == %@', named.old, ['Alpha', 'Gamma']],
    ['SELF == %@', named.Zeta, ['Zeta']],
    ['NOT (SELF IN %@)', await x.array([named.Alpha, named.beta, named.Gamma]), ['Délta', 'Epsilon', 'Zeta']],
  ]) for (const context of [x.context, touched]) {
    const id = async object => await send(object, 'respondsToSelector:', x.sel('objectID')) ? send(object, 'objectID') : object;
    assert.deepEqual(await x.titles(context, {where, args: [value]}), expected, where);
    assert.deepEqual(await x.titles(context, {where, args: [await id(value)]}), expected, `${where} with an id`);
  }
  assert.deepEqual(await x.titles(x.context, {where: 'added >= %@', args: [await x.date(5000)]}), ['Epsilon', 'Zeta']);
  await x.raises(() => x.titles(x.context, {where: 'isbn == 1'}), /keypath isbn not found in entity <NSSQLEntity Book id=\d+>/);
});
test('filters the records of an in-memory store as predicates on objects do', async t => {
  const x = await shelves(t, {type: 'NSInMemoryStoreType'});
  for (const [where, args, expected, evaluated = expected] of CASES) assert.deepEqual(await x.titles(x.context, {where, args}), evaluated, where);
});
test('sorts, limits and pages', async t => {
  const x = await shelves(t);
  assert.deepEqual(await x.titles(x.context, {sort: ['-pages'], fetchLimit: 2, fetchOffset: 1}), ['Epsilon', 'Délta']);
  assert.deepEqual(await x.titles(x.context, {sort: ['author.name', '-pages']}), ['Epsilon', 'Zeta', 'beta', 'Alpha', 'Délta', 'Gamma']);
  const folded = await x.send(x.cls('NSSortDescriptor'), 'sortDescriptorWithKey:ascending:selector:', await x.str('title'), 1, x.sel('caseInsensitiveCompare:'));
  assert.deepEqual(await x.titles(x.context, {sort: [folded], fetchLimit: 2}), ['Alpha', 'beta']);
  assert.deepEqual(await x.titles(x.context, {where: "title LIKE '*ta'", sort: ['-pages'], fetchLimit: 2}), ['Zeta', 'Délta']);
  assert.equal(await x.count(x.context, 'Book', {where: 'pages > 200'}), 4);
  assert.equal(await x.count(x.context, 'Book', {fetchLimit: 3}), 3);
  assert.equal(await x.count(x.context, 'Item'), 6);
  assert.equal(await x.count(x.context, 'Item', {includesSubentities: 0}), 0);
});
test('counts unsaved changes unless told not to', async t => {
  const x = await shelves(t), {send, context, named} = x;
  await x.add(context, 'Book', {title: 'Between', pages: await x.numberOf(250)});
  await send(context, 'deleteObject:', named.Alpha);
  await x.set(named.Zeta, 'pages', await x.numberOf(50));
  assert.deepEqual(await x.titles(context), ['Zeta', 'beta', 'Between', 'Gamma', 'Délta', 'Epsilon']);
  assert.deepEqual(await x.titles(context, {where: 'pages < 260', fetchLimit: 2}), ['Zeta', 'beta']);
  assert.equal(await x.count(context, 'Book', {where: 'pages < 260'}), 3);
  assert.equal(await x.count(context, 'Book', {includesPendingChanges: 0, where: 'pages < 260'}), 2);
  const child = await x.open(0, 1);
  await send(child, 'setParentContext:', context);
  assert.deepEqual(await x.titles(child, {where: 'pages < 260'}), ['Zeta', 'beta', 'Between']);
  await x.add(child, 'Book', {title: 'Child', pages: await x.numberOf(210)});
  assert.deepEqual(await x.titles(child, {where: 'pages < 260'}), ['Zeta', 'beta', 'Child', 'Between']);
});
test('returns faults, filled objects, ids or a count', async t => {
  const x = await shelves(t), {send, named} = x, context = await x.open();
  const [fault] = await x.fetch(context, 'Book', {where: "title == 'Alpha'"});
  assert.equal(await send(fault, 'isFault'), 1);
  const [again] = await x.fetch(context, 'Book', {where: "title == 'Alpha'", returnsObjectsAsFaults: 0});
  assert.equal(again, fault);
  assert.equal(await send(fault, 'isFault'), 0);
  const [id] = await x.fetch(context, 'Book', {where: "title == 'Alpha'", resultType: 1});
  assert.equal(id, await send(named.Alpha, 'objectID'));
  const [count] = await x.fetch(context, 'Book', {resultType: 4});
  assert.equal(await send(count, 'intValue'), 6);
  await x.set(named.Alpha, 'title', await x.str('Changed'));
  await x.save(x.context);
  assert.equal(await x.getText(fault, 'title'), 'Alpha');
  await x.fetch(context, 'Book', {shouldRefreshRefetchedObjects: 1});
  assert.equal(await x.getText(fault, 'title'), 'Changed');
});
test('returns dictionaries with expressions, groups and distinct values', async t => {
  const x = await shelves(t), {send, context} = x;
  const describe = async (name, format, type) => {
    const property = await x.make('NSExpressionDescription');
    await send(property, 'setName:', await x.str(name));
    await send(property, 'setExpression:', typeof format === 'number' ? format : await send(x.cls('NSExpression'), 'expressionWithFormat:argumentArray:', await x.str(format), 0));
    await send(property, 'setExpressionResultType:', type);
    return property;
  };
  const rows = async options => Promise.all((await x.fetch(context, 'Book', {resultType: 2, ...options})).map(async row => Object.fromEntries(await Promise.all((await x.keys(row)).map(async key => { const value = await x.entry(row, key); return [key, await send(value, 'isKindOfClass:', x.cls('NSString')) ? await x.text(value) : await x.double(value, 'doubleValue')]; })))));
  const names = async (...keys) => x.array(await Promise.all(keys.map(key => typeof key === 'string' ? x.str(key) : key)));
  assert.deepEqual(await rows({propertiesToFetch: await names('title', 'author.name'), sort: ['pages'], fetchLimit: 2}), [{title: 'Alpha', 'author.name': 'Ada'}, {title: 'beta', 'author.name': 'Ada'}]);
  assert.deepEqual(await rows({propertiesToFetch: await names('lent'), returnsDistinctResults: 1, sort: ['lent']}), [{lent: 0}, {lent: 1}]);
  const most = await describe('most', await send(x.cls('NSExpression'), 'expressionForFunction:arguments:', await x.str('max:'), await x.array([await send(x.cls('NSExpression'), 'expressionForKeyPath:', await x.str('pages'))])), Type.Integer32);
  const total = await describe('total', await send(x.cls('NSExpression'), 'expressionForKeyPath:', await x.str('@sum.pages')), Type.Double);
  assert.deepEqual(await rows({propertiesToFetch: await names(most, total)}), [{most: 600, total: 2100}]);
  assert.deepEqual(await rows({propertiesToFetch: await names('author.name', most), propertiesToGroupBy: await names('author.name'), sort: ['author.name']}), [{most: 500}, {'author.name': 'Ada', most: 600}, {'author.name': 'Ben', most: 400}]);
  assert.deepEqual(await rows({propertiesToFetch: await names('author.name', most), propertiesToGroupBy: await names('author.name'), havingPredicate: await x.predicate('most > 450'), sort: ['-author.name']}), [{'author.name': 'Ada', most: 600}, {most: 500}]);
});
test('evaluates fetched properties and fetch request expressions', async t => {
  const x = await shelves(t), {send, context, named} = x;
  const inner = await x.request('Book', {where: 'pages < 250'});
  const expression = await send(x.cls('NSFetchRequestExpression'), 'expressionForFetch:context:countOnly:', await send(x.cls('NSExpression'), 'expressionForConstantValue:', inner), await send(x.cls('NSExpression'), 'expressionForConstantValue:', context), 0);
  assert.equal(await send(await send(expression, 'expressionValueWithObject:context:', 0, 0), 'count'), 2);
  const comparison = await send(x.cls('NSComparisonPredicate'), 'predicateWithLeftExpression:rightExpression:modifier:type:options:', await send(x.cls('NSExpression'), 'expressionForEvaluatedObject'), expression, 0, 10, 0);
  assert.deepEqual(await x.titles(context, {where: comparison}), ['Alpha', 'beta']);
  assert.ok(named);
});
test('looks for objects in a store kept in memory as well', async t => {
  const x = await shelves(t, {type: 'NSInMemoryStoreType', spec: LIBRARY});
  assert.deepEqual(await x.titles(x.context, {where: "author.name == 'Ben'"}), ['Gamma', 'Délta']);
});
