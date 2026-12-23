import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {library, PATH} from './library.mjs';
import {databaseOf} from './apple-store.mjs';

const names = async (x, owner = x.owner) => {
  const context = await x.context(owner), request = await x.send(x.cls('NSFetchRequest'), 'fetchRequestWithEntityName:', await x.str('Author'));
  const authors = await x.list(await x.send(context, 'executeFetchRequest:error:', request, 0));
  return (await Promise.all(authors.map(author => x.getText(author, 'name')))).sort();
};
const onDisk = async x => {
  const db = await databaseOf(await x.readFile(PATH));
  try { return db.all('SELECT ZNAME FROM ZAUTHOR ORDER BY ZNAME').flat(); } finally { db.close(); }
};

test('Core Data and SQLite see what the other one commits', async t => {
  const x = await library(t), context = await x.context(), db = await x.plain(PATH);
  await x.add(context, 'Author', {name: 'Mary'});
  await x.save(context);
  assert.deepEqual(await db.number('SELECT count(*) FROM ZAUTHOR'), [100, 1]);
  assert.equal(await db.run("CREATE TABLE scores (n); INSERT INTO scores VALUES (7); UPDATE ZAUTHOR SET ZNAME = 'Mary S.'"), 0);
  await x.add(context, 'Author', {name: 'Jane'});
  await x.save(context);
  assert.deepEqual(await names(x), ['Jane', 'Mary S.']);
  assert.deepEqual(await db.number('SELECT n FROM scores'), [100, 7]);
  // Either may be the last to leave.
  await x.send(x.owner, 'removePersistentStore:error:', x.store, 0);
  assert.equal(await db.run('UPDATE scores SET n = 8'), 0);
  assert.equal(await db.close(), 0);
  assert.deepEqual(await onDisk(x), ['Jane', 'Mary S.']);
  const {owner} = await x.coordinate();
  assert.deepEqual(await names(x, owner), ['Jane', 'Mary S.']);
  assert.deepEqual(await (await x.plain(PATH)).number('SELECT n FROM scores'), [100, 8]);
});
test('a save waits for a transaction of the app to end', async t => {
  const x = await library(t), context = await x.context(), db = await x.plain(PATH);
  assert.equal(await db.run("BEGIN IMMEDIATE; CREATE TABLE scores (n)"), 0);
  await x.add(context, 'Author', {name: 'Mary'});
  let saved = false;
  const saving = x.save(context).then(() => { saved = true; });
  await new Promise(done => setTimeout(done, 20));
  assert.equal(saved, false);
  assert.deepEqual(await names(x), []);
  assert.equal(await db.run('COMMIT'), 0);
  await saving;
  assert.deepEqual(await onDisk(x), ['Mary']);
  assert.deepEqual(await db.number('SELECT count(*) FROM scores'), [100, 0]);
});
test('a save the disk refuses takes back only its own changes', async t => {
  const x = await library(t), context = await x.context(), db = await x.plain(PATH);
  await db.run('CREATE TABLE scores (n)');
  await x.add(context, 'Author', {name: 'Mary'});
  x.disk.delays = x.disk.refuses = () => true;
  let tried;
  x.disk.refuses = () => { tried ??= db.run('INSERT INTO scores VALUES (1)'); return true; };
  const [saved] = await x.failing(slot => x.send(context, 'save:', slot));
  assert.equal(saved, 0);
  // While Core Data stores its changes, others cannot build on them.
  assert.equal(await tried, 5);
  x.disk.refuses = x.disk.delays = () => false;
  assert.deepEqual(await names(x), []);
  assert.equal(await db.run('INSERT INTO scores VALUES (2)'), 0);
  await x.save(context);
  assert.deepEqual(await onDisk(x), ['Mary']);
  assert.deepEqual(await db.number('SELECT sum(n) FROM scores'), [100, 2]);
});
test('Core Data uses a file whose other connections keep a write-ahead log', async t => {
  const x = await library(t), context = await x.context(), db = await x.plain(PATH);
  assert.equal(await db.run('PRAGMA journal_mode = WAL; CREATE TABLE scores (n)'), 0);
  await x.add(context, 'Author', {name: 'Mary'});
  await x.save(context);
  assert.equal(await db.run('BEGIN; INSERT INTO scores VALUES (1)'), 0);
  assert.deepEqual(await names(x), ['Mary']);
  const saving = x.save(context).then(() => x.add(context, 'Author', {name: 'Jane'})).then(() => x.save(context));
  assert.equal(await db.run('COMMIT'), 0);
  await saving;
  assert.deepEqual(await names(x), ['Jane', 'Mary']);
  assert.deepEqual(await onDisk(x), ['Jane', 'Mary']);
});
