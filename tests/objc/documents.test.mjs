import {test, vi} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {serviceApp, Guest} from './service-app.mjs';
import {withFiles} from './file-system.mjs';
import {withFramework} from './framework.mjs';
import {DocumentStore} from '../../src/runtime/ios/uikit/parts/document-store.ts';
import {ApplicationClosing} from '../../src/runtime/ios/uikit/application/closing.ts';

const OVERWRITING = 1, YES = 1, NO = 0;
/** Longer than any change waits for its autosave. */
const LONG = 60_000;
const NAMES = ['contentsForType:error:', 'loadFromContents:ofType:error:', 'game:'];

/** An app with a document class that counts what it writes, and a clock the test can move on. */
async function app(t, overrides = []) {
  const page = Object.assign(new EventTarget(), {hidden:false}), closing = new ApplicationClosing();
  vi.stubGlobal('document', page);
  const real = performance.now.bind(performance);
  let skipped = 0;
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => real() + skipped);
  t.onTestFinished(() => { clock.mockRestore(); vi.unstubAllGlobals(); });
  const gates = new Map(), hostGate = (_, implementation) => {
    const address = 0x9000 + gates.size * 4;
    gates.set(address, args => implementation(index => args[index] ?? 0));
    return address;
  };
  const names = [...NAMES, ...overrides];
  const x = await withFramework(await serviceApp(t, names, (cpu, heap) => ({...withFiles(cpu, heap), hostGate, closing}), pc => gates.get(pc)), "UIKit's less used classes");
  const methods = names.filter(name => name !== 'game:');
  const cls = x.instance('GameDocument', methods.map(name => [name, x.selectorFor(names.indexOf(name))]), [], x.cls('UIDocument'));
  x.install({'__objc_classlist':[cls]});
  let level = 0;
  x.hooks.set(x.selectorFor(0), async () => x.send(await x.str(`level ${level}`), 'dataUsingEncoding:', 4));
  x.hooks.set(x.selectorFor(1), () => YES);
  const url = async name => x.send(await x.send(x.cls('NSURL'), 'fileURLWithPath:', await x.str(`/tmp/${name}`)), 'retain');
  const open = async (name = 'game.save') => {
    const at = await url(name), document = await x.send(await x.send(cls, 'alloc'), 'initWithFileURL:', at);
    await x.send(document, 'saveToURL:forSaveOperation:completionHandler:', at, 0, 0);
    await x.turn();
    return document;
  };
  const saved = async (name = 'game.save') => {
    const text = await x.send(x.cls('NSString'), 'stringWithContentsOfFile:encoding:error:', await x.str(`/tmp/${name}`), 4, 0);
    return text ? x.text(text) : undefined;
  };
  const change = (document, value) => { level = value; return x.send(document, 'updateChangeCount:', 0); };
  const count = name => x.calls.filter(([pc]) => pc === x.selectorFor(names.indexOf(name))).length;
  const hide = async () => { page.hidden = true; page.dispatchEvent(new Event('visibilitychange')); await x.turn(); };
  const wait = async ms => { skipped += ms; await x.turn(); };
  const blocks = () => x.calls.filter(([pc]) => pc === Guest.Block).map(([, [, ...args]]) => args);
  const answer = (block, ...args) => gates.get(x.read(block + 12))([block, ...args]);
  return {...x, answer, cls, url, open, saved, change, count, hide, wait, blocks, closing, names, setLevel: value => { level = value; }};
}

test('a document that is released right after closing is saved, and its completion runs', async t => {
  const x = await app(t), document = await x.open(), {pointer} = x.block();
  await x.change(document, 7);
  await x.send(document, 'closeWithCompletionHandler:', pointer);
  await x.send(document, 'release');
  await x.turn();
  assert.deepEqual(x.blocks(), [[YES]]);
  assert.equal(await x.saved(), 'level 7');
});

test('a document and an address that are released right after saving or opening live until then', async t => {
  const x = await app(t), {pointer} = x.block();
  for (const [selector, ...rest] of [['saveToURL:forSaveOperation:completionHandler:', 0], ['openWithCompletionHandler:']]) {
    const url = await x.url('other.save'), document = await x.send(await x.send(x.cls, 'alloc'), 'initWithFileURL:', url);
    await x.send(document, selector, ...(rest.length ? [url, ...rest] : []), pointer);
    await x.send(url, 'release');
    await x.send(document, 'release');
    await x.turn();
  }
  assert.deepEqual(x.blocks(), [[YES], [YES]]);
  assert.equal(await x.saved('other.save'), 'level 0');
});

test('a document saves a change by itself a while later, and only once', async t => {
  const x = await app(t), document = await x.open(), before = x.count(NAMES[0]);
  await x.change(document, 1);
  await x.change(document, 2);
  await x.turn();
  assert.equal(x.count(NAMES[0]), before);
  await x.wait(LONG);
  await x.turn();
  assert.equal(await x.saved(), 'level 2');
  assert.equal(await x.send(document, 'hasUnsavedChanges'), NO);
  await x.wait(LONG);
  assert.equal(x.count(NAMES[0]), before + 1);
});

test('registering an undo is a change that is saved', async t => {
  const x = await app(t), document = await x.open();
  const manager = await x.send(document, 'undoManager');
  x.setLevel(3);
  await x.send(manager, 'registerUndoWithTarget:selector:object:', x.state.observer, x.sel('game:'), 0);
  await x.turn();
  await x.wait(LONG);
  await x.turn();
  assert.equal(await x.saved(), 'level 3');
});

test('a change that arrives during an autosave is saved by the next one', async t => {
  const x = await app(t), document = await x.open(), contents = x.hooks.get(x.selectorFor(0));
  let late = true;
  x.hooks.set(x.selectorFor(0), async args => {
    const data = await contents(args);
    if (late) { late = false; await x.change(document, 5); }
    return data;
  });
  await x.change(document, 4);
  await x.wait(LONG);
  await x.turn();
  assert.equal(await x.saved(), 'level 4');
  assert.equal(await x.send(document, 'hasUnsavedChanges'), YES);
  await x.wait(LONG);
  await x.turn();
  assert.equal(await x.saved(), 'level 5');
});

test('a waiting autosave neither keeps a document alive nor outlives it', async t => {
  const x = await app(t, ['autosaveWithCompletionHandler:']), document = await x.open();
  await x.change(document, 1);
  await x.send(document, 'release');
  await x.wait(LONG);
  assert.equal(x.count('autosaveWithCompletionHandler:'), 0);
});

test('the methods a subclass overrides decide about an autosave', async t => {
  const x = await app(t, ['autosaveWithCompletionHandler:', 'hasUnsavedChanges']), document = await x.open();
  let unsaved = NO;
  x.hooks.set(x.selectorFor(x.names.indexOf('hasUnsavedChanges')), () => unsaved);
  await x.change(document, 1);
  await x.wait(LONG);
  assert.equal(x.count('autosaveWithCompletionHandler:'), 0);
  unsaved = YES;
  await x.change(document, 2);
  await x.wait(LONG);
  assert.equal(x.count('autosaveWithCompletionHandler:'), 1);
  const [, [, , block]] = x.calls.findLast(([pc]) => pc === x.selectorFor(x.names.indexOf('autosaveWithCompletionHandler:')));
  assert.notEqual(block, 0);
});

test('a page that is hidden finds every change of its documents written', async t => {
  const x = await app(t), document = await x.open(), other = await x.open('other.save');
  await x.change(document, 8);
  await x.send(other, 'saveToURL:forSaveOperation:completionHandler:', await x.url('copy.save'), OVERWRITING, 0);
  await x.hide();
  assert.equal(await x.saved(), 'level 8');
  assert.equal(await x.saved('copy.save'), 'level 8');
  assert.equal(await x.send(document, 'hasUnsavedChanges'), NO);
});

test('an app that is closed saves the last undoable change before it stops', async t => {
  const x = await app(t), document = await x.open();
  const manager = await x.send(document, 'undoManager');
  x.setLevel(9);
  await x.send(manager, 'registerUndoWithTarget:selector:object:', x.state.observer, x.sel('game:'), 0);
  await x.closing.request();
  assert.equal(await x.saved(), 'level 9');
});

test('a task that throws lets go of the document and of the completion block', async () => {
  const log = [], tasks = [];
  const host = {
    hostClass: () => {}, method: () => {}, onBackground: () => {}, later: task => tasks.push(task),
    retain: object => (log.push(`retain ${object}`), object), release: async object => log.push(`release ${object}`),
    copyBlock: async block => block + 1, releaseBlock: async block => log.push(`release block ${block}`), callBlock: async () => log.push('call'),
  };
  const store = new DocumentStore({memory:{}, guest:{}, registry:{}, options:{}}, host);
  await store.finish([1, 0, 2], 10, async () => { throw new Error('broken'); });
  await assert.rejects(tasks[0](), /broken/);
  assert.deepEqual(log, ['retain 1', 'retain 2', 'release block 11', 'release 1', 'release 2']);
});

test('closing saves through the autosave a subclass overrides, and ends when that answers', async t => {
  const x = await app(t, ['autosaveWithCompletionHandler:']), document = await x.open(), {pointer} = x.block(), closed = 1;
  let answer;
  x.hooks.set(x.selectorFor(x.names.indexOf('autosaveWithCompletionHandler:')), ([, , block]) => { answer = block; return 0; });
  await x.change(document, 6);
  await x.send(document, 'closeWithCompletionHandler:', pointer);
  await x.turn();
  assert.equal(await x.send(document, 'documentState') & closed, 0);
  assert.deepEqual(x.blocks(), []);
  await x.answer(answer, NO);
  assert.equal(await x.send(document, 'documentState') & closed, closed);
  assert.deepEqual(x.blocks(), [[NO]]);
});
