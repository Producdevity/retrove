import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {serviceApp, Guest} from './service-app.mjs';
import {withFiles} from './file-system.mjs';
import {constant, withFramework} from './framework.mjs';

const app = async (t, selectors) => {
  const gates = new Map(), hostGate = (_, implementation) => {
    const address = 0x9000 + gates.size * 4;
    gates.set(address, args => implementation(index => args[index] ?? 0));
    return address;
  };
  return withFramework(await serviceApp(t, selectors, (cpu, heap) => ({...withFiles(cpu, heap), hostGate}), pc => gates.get(pc)), "UIKit's less used classes");
};
/** An instance of an app class derived from `parent` whose methods are the app's selectors. */
const subclass = async (x, name, parent, selectors, initializer, ...args) => {
  const cls = x.instance(name, selectors.map(([selector, index]) => [selector, x.selectorFor(index)]), [], parent);
  x.install({'__objc_classlist':[cls]});
  return x.send(await x.send(cls, 'alloc'), initializer, ...args);
};
const blocks = x => x.calls.filter(([pc]) => pc === Guest.Block).map(([, [, ...args]]) => args);

test('a document writes its contents, tracks changes and reads them back', async t => {
  const x = await app(t, ['contents', 'load', 'stateChanged:']);
  const file = await x.send(await x.send(x.cls('NSString'), 'stringWithString:', await x.str('/tmp/level.save')), 'self');
  const url = await x.send(x.cls('NSURL'), 'fileURLWithPath:', file);
  const document = await subclass(x, 'LevelDocument', x.cls('UIDocument'), [['contentsForType:error:', 0], ['loadFromContents:ofType:error:', 1]], 'initWithFileURL:', url);
  const data = await x.send(await x.send(x.cls('NSString'), 'stringWithString:', await x.str('level 7')), 'dataUsingEncoding:', 4);
  await x.send(data, 'retain');
  let loaded = '';
  x.hooks.set(x.selectorFor(0), () => data);
  x.hooks.set(x.selectorFor(1), async args => {
    loaded = await x.text(await x.send(await x.make('NSString', 'initWithData:encoding:', args[2], 4), 'self'));
    return 1;
  });
  assert.equal(await x.send(document, 'documentState'), 1);
  assert.equal(await x.text(await x.send(document, 'localizedName')), 'level');
  await x.send(document, 'saveToURL:forSaveOperation:completionHandler:', url, 0, x.block().pointer);
  await x.turn();
  assert.deepEqual(blocks(x).pop(), [1]);
  assert.equal(await x.send(document, 'documentState'), 0);
  assert.notEqual(await x.send(document, 'fileModificationDate'), 0);
  await x.send(document, 'updateChangeCount:', 0);
  assert.equal(await x.send(document, 'hasUnsavedChanges'), 1);
  await x.send(document, 'closeWithCompletionHandler:', x.block().pointer);
  await x.turn();
  assert.equal(await x.send(document, 'hasUnsavedChanges'), 0);
  assert.equal(await x.send(document, 'documentState'), 1);
  await x.send(document, 'openWithCompletionHandler:', x.block().pointer);
  await x.turn();
  assert.equal(loaded, 'level 7');
  assert.equal(await x.send(document, 'documentState'), 0);
});

test('a document that cannot be read stays closed and says so', async t => {
  const x = await app(t, []);
  const url = await x.send(x.cls('NSURL'), 'fileURLWithPath:', await x.str('/tmp/absent.save'));
  const document = await x.make('UIDocument', 'initWithFileURL:', url);
  await x.send(document, 'openWithCompletionHandler:', x.block().pointer);
  await x.turn();
  assert.deepEqual(blocks(x), [[0]]);
  assert.equal(await x.send(document, 'documentState'), 1);
  assert.equal(await constant(x, '_UIDocumentStateChangedNotification'), 'UIDocumentStateChangedNotification');
});

test('undo and redo decide whether a document has unsaved changes', async t => {
  const x = await app(t, ['restore:']);
  const url = await x.send(x.cls('NSURL'), 'fileURLWithPath:', await x.str('/tmp/undo.save'));
  const document = await x.make('UIDocument', 'initWithFileURL:', url);
  const manager = await x.send(document, 'undoManager');
  await x.send(manager, 'setGroupsByEvent:', 0);
  await x.send(manager, 'beginUndoGrouping');
  await x.send(manager, 'registerUndoWithTarget:selector:object:', x.state.observer, x.sel('restore:'), 0);
  await x.send(manager, 'endUndoGrouping');
  assert.equal(await x.send(document, 'hasUnsavedChanges'), 1);
  await x.send(manager, 'undo');
  assert.equal(await x.send(document, 'hasUnsavedChanges'), 0);
});

test('an item provider answers its placeholder until its operation has made the item', async t => {
  const x = await app(t, ['item']);
  const placeholder = await x.str('placeholder'), item = await x.str('score card');
  const provider = await subclass(x, 'ScoreProvider', x.cls('UIActivityItemProvider'), [['item', 0]], 'initWithPlaceholderItem:', placeholder);
  x.hooks.set(x.selectorFor(0), () => item);
  assert.equal(await x.send(provider, 'activityViewControllerPlaceholderItem:', 0), placeholder);
  assert.equal(await x.send(provider, 'activityViewController:itemForActivityType:', 0, 0), 0);
  await x.send(provider, 'start');
  assert.equal(await x.send(provider, 'activityViewController:itemForActivityType:', 0, 0), item);
});

test('a text checker without a dictionary finds nothing misspelled', async t => {
  const x = await app(t, []), checker = await x.make('UITextChecker');
  assert.equal(await x.send(await x.send(x.cls('UITextChecker'), 'availableLanguages'), 'count'), 0);
  await x.send(checker, 'ignoreWord:', await x.str('retrove'));
  assert.equal(await x.send(await x.send(checker, 'ignoredWords'), 'count'), 1);
  await x.send(x.cls('UITextChecker'), 'learnWord:', await x.str('arcade'));
  assert.equal(await x.send(x.cls('UITextChecker'), 'hasLearnedWord:', await x.str('arcade')), 1);
  const mode = await x.send(x.cls('UITextInputMode'), 'currentInputMode');
  assert.ok((await x.text(await x.send(mode, 'primaryLanguage'))).length > 1);
});

test('searching shows a table of results over the contents and hides it on cancel', async t => {
  const names = ['searchDisplayControllerWillBeginSearch:', 'searchDisplayController:shouldReloadTableForSearchString:', 'searchDisplayController:didShowSearchResultsTableView:', 'searchDisplayControllerDidEndSearch:', 'tableView:numberOfRowsInSection:'];
  const x = await app(t, names);
  x.hooks.set(x.selectorFor(1), () => 1);
  const view = await x.send(x.state.root, 'view');
  const bar = await x.make('UISearchBar');
  await x.send(view, 'addSubview:', bar);
  const display = await x.make('UISearchDisplayController', 'initWithSearchBar:contentsController:', bar, x.state.root);
  await x.send(display, 'setDelegate:', x.state.observer);
  await x.send(display, 'setSearchResultsDataSource:', x.state.observer);
  assert.equal(await x.send(x.state.root, 'searchDisplayController'), display);
  const table = await x.send(display, 'searchResultsTableView');
  await x.send(display, 'setActive:animated:', 1, 0);
  assert.equal(await x.send(table, 'superview'), 0);
  await x.send(bar, 'setText:', await x.str('ab'));
  await x.send(bar, '_textChanged:', 0);
  assert.equal(await x.send(table, 'superview'), view);
  await x.send(bar, '_cancelTapped:', 0);
  assert.equal(await x.send(display, 'isActive'), 0);
  assert.equal(await x.send(table, 'superview'), 0);
  const told = x.calls.map(([pc]) => names[(pc - x.selectorFor(0)) / 16]).filter(Boolean);
  assert.deepEqual(told.filter(name => name.startsWith('search')), names.slice(0, 4));
});

test('a split view cannot be made on an iPhone, and no movie can be trimmed', async t => {
  const x = await app(t, []);
  await assert.rejects(x.make('UISplitViewController'), /UIUserInterfaceIdiomPad/);
  assert.equal(await x.send(x.cls('UIVideoEditorController'), 'canEditVideoAtPath:', await x.str('/tmp/a.mov')), 0);
});
