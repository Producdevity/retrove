import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fileImports} from '../../src/runtime/ios/libc/files/index.ts';
import {memoryStorage} from '../memory-storage.mjs';
import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';

const GATE = 0x7100, IMP = 0x8000, BLOCK = 0x9000, MAIN = 1, INVOKE = 12;
const Read = {withoutChanges: 1}, Write = {deleting: 1, moving: 2, merging: 4};
const MESSAGES = ['presentedItemURL', 'presentedItemOperationQueue', 'relinquishPresentedItemToReader:', 'relinquishPresentedItemToWriter:', 'savePresentedItemChangesWithCompletionHandler:', 'accommodatePresentedItemDeletionWithCompletionHandler:', 'presentedItemDidChange', 'presentedItemDidMoveToURL:', 'presentedSubitemDidChangeAtURL:', 'presentedSubitemDidAppearAtURL:', 'presentedSubitemAtURL:didMoveToURL:'];

/** Threads run when a call has to wait; `log` holds what presenters and blocks saw, with their thread. */
async function setup(t) {
  const gates = [], workers = [], log = [], handlers = new Map(), presenters = new Map();
  let thread = MAIN, nextThread = 10;
  const invoke = (pc, args) => gates[(pc - GATE) / 4](index => args[index] ?? 0);
  const x = await fixture(t, async (pc, args) => {
    if (pc >= BLOCK) return (await handlers.get(pc)(...args)) ?? 0;
    if (pc < IMP) return invoke(pc, args);
    const name = MESSAGES[(pc - IMP) / 4], presenter = presenters.get(args[0]);
    if (name === 'presentedItemURL') return presenter.url;
    if (name === 'presentedItemOperationQueue') return presenter.queue;
    log.push([presenter.name, name.split(':')[0], thread]);
    if (name.endsWith('MoveToURL:')) presenter.url = args.at(-1);
    return (await presenter.answers?.[name]?.(args[2])) ?? (/Handler:|relinquish/.test(name) ? x.run(args[2]) : 0);
  }, new Map(), (cpu, heap) => {
    const errno = heap.zero(4), ipa = {bundlePath: 'Payload/Test.app', info: {CFBundleIdentifier: 'com.test.fixture'}, has: () => false, entries: new Map()};
    return {
      sys: {funcs: {...fileImports(cpu, ipa, heap, () => errno, () => {}, memoryStorage()), ___error: () => errno}},
      hostGate: (_, fn) => { gates.push(fn); return GATE + (gates.length - 1) * 4; },
      threads: {funcs: {_pthread_self: () => thread}, spawnDetached: (entry, args, exited) => { workers.push({entry, args, exited}); return ++nextThread; }},
    };
  });
  const v = guestValues(x);
  x.objc.setDispatch({copy: async block => block, release: async () => {}});
  x.run = (block, ...args) => invokeBlock(block, args);
  const invokeBlock = (block, args) => { const pc = x.read(block + INVOKE); return pc >= BLOCK ? handlers.get(pc)(block, ...args) : invoke(pc, [block, ...args]); };
  const on = async (id, body) => { const previous = thread; thread = id; try { return await body(); } finally { thread = previous; } };
  const drain = async () => { while (workers.length) { const {entry, args, exited} = workers.shift(); await on(++nextThread, async () => { await invoke(entry, args); await exited(); }); } };
  const block = body => { const at = x.heap.zero(20), pc = BLOCK + handlers.size * 4; handlers.set(pc, (_, ...args) => body(...args)); x.write(at + INVOKE, pc); return at; };
  const url = async path => x.send(await x.send(x.cls('NSURL'), 'fileURLWithPath:', await v.str(path)), 'retain');
  const path = async pointer => v.text(await x.send(pointer, 'path'));
  const queue = async () => x.send(x.cls('NSOperationQueue'), 'new');
  const present = async (name, at, {answers, on: target, messages = MESSAGES} = {}) => {
    const cls = x.instance(`Presenter${name}`, messages.map(message => [message, IMP + MESSAGES.indexOf(message) * 4]));
    x.install({'__objc_classlist': [cls]});
    const self = await x.send(cls, 'new');
    presenters.set(self, {name, url: await url(at), queue: target ?? await queue(), answers});
    await x.send(x.cls('NSFileCoordinator'), 'addFilePresenter:', self);
    return self;
  };
  const coordinator = async (presenter = 0) => x.send(await x.send(x.cls('NSFileCoordinator'), 'alloc'), 'initWithFilePresenter:', presenter);
  /** Calls a method the way a guest thread does: it parks, and comes back when the wait is over. */
  const settle = async (self, selector, ...args) => {
    for (;;) {
      const result = await x.send(self, selector, ...args);
      if (typeof result !== 'object') return;
      await drain();
      assert.equal(result.wait(), self);
    }
  };
  const save = async (at, text) => x.send(await x.send(x.cls('NSData'), 'dataWithBytes:length:', x.heap.string(text), text.length), 'writeToFile:atomically:', await v.str(at), 1);
  const READ = 'coordinateReadingItemAtURL:options:error:byAccessor:', WRITE = 'coordinateWritingItemAtURL:options:error:byAccessor:';
  const presented = self => presenters.get(self).url;
  return {...x, ...v, presented, log, on, drain, block, url, path, queue, present, coordinator, settle, save, READ, WRITE};
}

test('without presenters the accessor runs at once on the calling thread with the URL', async t => {
  const x = await setup(t), self = await x.coordinator(), seen = [];
  const [first, second] = [await x.url('/Documents/a'), await x.url('/Documents/b')];
  await x.send(self, x.READ, first, 0, 0, x.block(url => { seen.push(url); }));
  await x.send(self, x.WRITE, second, 0, 0, x.block(url => { seen.push(url); }));
  await x.send(self, 'coordinateReadingItemAtURL:options:writingItemAtURL:options:error:byAccessor:', first, 0, second, 0, 0, x.block((from, to) => { seen.push(from, to); }));
  assert.deepEqual(seen, [first, second, first, second]);
  const error = x.heap.zero(4);
  await x.send(self, 'cancel');
  await x.send(self, x.READ, first, 0, error, x.block(() => { seen.push('late'); }));
  assert.equal(seen.length, 4);
  assert.equal(await x.send(x.read(error), 'code'), 3072);
  await assert.rejects(x.send(await x.coordinator(), x.READ, 0, 0, 0, x.block(() => {})));
});

test('presenters are asked on their queue before the access and told to go on after it', async t => {
  const x = await setup(t), target = await x.url('/Documents/a');
  const reacquire = x.block(() => { x.log.push(['A', 'reacquire']); });
  await x.save('/Documents/a', 'old');
  const own = await x.present('Own', '/Documents/a');
  await x.present('A', '/Documents/a', {answers: {'relinquishPresentedItemToReader:': reader => x.run(reader, reacquire)}});
  await x.present('Folder', '/Documents');
  await x.present('Other', '/Documents/other');
  const names = () => x.log.splice(0).map(entry => entry.slice(0, 2).join(' '));
  await x.settle(await x.coordinator(own), x.READ, target, 0, 0, x.block(() => { x.log.push(['', 'read']); }));
  assert.ok(x.log.filter(entry => entry[2]).every(entry => entry[2] !== MAIN));
  await x.drain();
  assert.deepEqual(names(), ['A relinquishPresentedItemToReader', 'A savePresentedItemChangesWithCompletionHandler', ' read', 'A reacquire']);
  await x.settle(await x.coordinator(own), x.READ, target, Read.withoutChanges, 0, x.block(() => {}));
  await x.drain();
  assert.deepEqual(names(), ['A relinquishPresentedItemToReader', 'A reacquire']);
  await x.settle(await x.coordinator(own), x.WRITE, target, 0, 0, x.block(() => { x.log.push(['', 'write']); }));
  await x.drain();
  assert.deepEqual(names(), ['A relinquishPresentedItemToWriter', ' write', 'A presentedItemDidChange', 'Folder presentedSubitemDidChangeAtURL']);
  await x.settle(await x.coordinator(own), x.WRITE, await x.url('/Documents/new'), 0, 0, x.block(() => x.save('/Documents/new', 'x')));
  await x.drain();
  assert.deepEqual(names(), ['Folder presentedSubitemDidAppearAtURL']);
  assert.equal(await x.send(await x.send(x.cls('NSFileCoordinator'), 'filePresenters'), 'count'), 4);
  await x.send(x.cls('NSFileCoordinator'), 'removeFilePresenter:', own);
  assert.equal(await x.send(await x.send(x.cls('NSFileCoordinator'), 'filePresenters'), 'count'), 3);
});

test('deleting and moving a directory reach the presenters of what it contains', async t => {
  const x = await setup(t), main = await x.send(x.cls('NSOperationQueue'), 'mainQueue');
  const inner = await x.present('Inner', '/Documents/folder/a', {on: main});
  const [from, to] = [await x.url('/Documents/folder'), await x.url('/Documents/moved')];
  const self = await x.coordinator();
  await x.send(self, x.WRITE, from, 0, 0, x.block(() => {}));
  assert.deepEqual(x.log, []);
  await x.settle(self, x.WRITE, from, Write.deleting, 0, x.block(() => {}));
  assert.deepEqual(x.log.splice(0), [['Inner', 'relinquishPresentedItemToWriter', MAIN], ['Inner', 'accommodatePresentedItemDeletionWithCompletionHandler', MAIN]]);
  await x.settle(self, x.WRITE, from, Write.moving, 0, x.block(() => x.send(self, 'itemAtURL:didMoveToURL:', from, to)));
  assert.deepEqual(x.log.map(entry => entry[1]), ['relinquishPresentedItemToWriter', 'presentedItemDidMoveToURL']);
  assert.equal(await x.path(x.presented(inner)), '/Documents/moved/a');
});

test('a presenter that fails to save stops the access with its error', async t => {
  const x = await setup(t), error = x.heap.zero(4);
  const failure = await x.send(x.cls('NSError'), 'errorWithDomain:code:userInfo:', await x.str('Test'), 7, 0);
  await x.present('A', '/Documents/a', {answers: {'savePresentedItemChangesWithCompletionHandler:': done => x.run(done, failure)}});
  let ran = false;
  await x.settle(await x.coordinator(), x.WRITE, await x.url('/Documents/a'), Write.merging, error, x.block(() => { ran = true; }));
  assert.equal(ran, false);
  assert.equal(await x.send(x.read(error), 'code'), 7);
});

test('a writer waits for a reader on another thread, follows a move, and shares a purpose freely', async t => {
  const x = await setup(t), [from, to] = [await x.url('/Documents/a'), await x.url('/Documents/b')], seen = [];
  const reader = await x.coordinator(), writer = await x.coordinator(), mover = await x.coordinator();
  const write = () => x.send(writer, x.WRITE, from, 0, 0, x.block(async url => { seen.push(await x.path(url)); }));
  let waiting;
  await x.send(reader, x.READ, from, 0, 0, x.block(async () => {
    await x.on(7, async () => {
      await x.send(await x.coordinator(), x.READ, from, 0, 0, x.block(() => { seen.push('read'); }));
      waiting = await write();
      assert.equal(waiting.wait(), undefined);
    });
    await x.send(mover, 'itemAtURL:didMoveToURL:', from, to);
  }));
  assert.equal(waiting.wait(), writer);
  await x.on(7, write);
  assert.deepEqual(seen, ['read', '/Documents/b']);

  await x.send(reader, 'setPurposeIdentifier:', await x.str('shared'));
  await x.send(mover, 'setPurposeIdentifier:', await x.str('shared'));
  await assert.rejects(x.send(mover, 'setPurposeIdentifier:', await x.str('again')));
  await x.send(reader, x.WRITE, from, 0, 0, x.block(() => x.on(8, () => x.send(mover, x.WRITE, from, 0, 0, x.block(() => { seen.push('both'); })))));
  assert.equal(seen.at(-1), 'both');
});

test('a batch asks the presenters once and lets them go when its completion handler runs', async t => {
  const x = await setup(t), reacquire = x.block(() => { x.log.push(['A', 'reacquire']); });
  await x.present('A', '/Documents/folder/a', {answers: {'relinquishPresentedItemToReader:': reader => x.run(reader, reacquire)}});
  let completion;
  await x.settle(await x.coordinator(), 'prepareForReadingItemsAtURLs:options:writingItemsAtURLs:options:error:byAccessor:', await x.array([await x.url('/Documents/folder')]), Read.withoutChanges, 0, 0, 0, x.block(done => { completion = done; }));
  await x.drain();
  assert.deepEqual(x.log.map(entry => entry[1]), ['relinquishPresentedItemToReader']);
  await x.run(completion);
  await x.drain();
  assert.deepEqual(x.log.map(entry => entry[1]), ['relinquishPresentedItemToReader', 'reacquire']);
});
