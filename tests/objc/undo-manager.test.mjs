import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {serviceApp} from './service-app.mjs';

async function setup(t, selectors = ['revert:', 'note:']) {
  const x = await serviceApp(t, selectors);
  const manager = await x.make('NSUndoManager');
  const target = x.state.observer, revert = x.sel('revert:');
  const objects = Array.from({length: 4}, (_, i) => x.heap.zero(4) + 0 * i);
  const group = async (...actions) => {
    await x.send(manager, 'beginUndoGrouping');
    for (const object of actions) await x.send(manager, 'registerUndoWithTarget:selector:object:', target, revert, object);
    await x.send(manager, 'endUndoGrouping');
  };
  const reverts = () => x.calls.filter(([pc]) => pc === x.selectorFor(0)).map(([, args]) => args[2]);
  return {...x, manager, target, revert, objects, group, reverts, ask: s => x.send(manager, s)};
}

test('undo runs the last group in reverse order and redo replays what undo registered', async t => {
  const x = await setup(t);
  await x.send(x.manager, 'setGroupsByEvent:', 0);
  const [a, b, c] = x.objects;
  x.hooks.set(x.selectorFor(0), async args => {
    await x.send(x.manager, 'registerUndoWithTarget:selector:object:', x.target, x.revert, args[2]);
  });
  await x.group(a, b);
  await x.group(c);
  assert.equal(await x.ask('canUndo'), 1);
  assert.equal(await x.ask('canRedo'), 0);
  await x.ask('undo');
  assert.deepEqual(x.reverts(), [c]);
  assert.equal(await x.ask('canRedo'), 1);
  await x.ask('undo');
  assert.deepEqual(x.reverts(), [c, b, a]);
  assert.equal(await x.ask('canUndo'), 0);
  await x.ask('redo');
  assert.deepEqual(x.reverts().slice(3), [a, b]);
  assert.equal(await x.ask('canUndo'), 1);
});

test('registering a new action clears the redo stack and levelsOfUndo drops the oldest groups', async t => {
  const x = await setup(t);
  await x.send(x.manager, 'setGroupsByEvent:', 0);
  x.hooks.set(x.selectorFor(0), async args => {
    await x.send(x.manager, 'registerUndoWithTarget:selector:object:', x.target, x.revert, args[2]);
  });
  await x.group(x.objects[0]);
  await x.ask('undo');
  assert.equal(await x.ask('canRedo'), 1);
  await x.group(x.objects[1]);
  assert.equal(await x.ask('canRedo'), 0);
  await x.send(x.manager, 'setLevelsOfUndo:', 2);
  await x.group(x.objects[2]);
  await x.group(x.objects[3]);
  assert.equal(await x.ask('levelsOfUndo'), 2);
  await x.ask('undo'); await x.ask('undo');
  assert.equal(await x.ask('canUndo'), 0);
  assert.deepEqual(x.reverts(), [x.objects[0], x.objects[3], x.objects[2]]);
});

test('action names and menu titles follow the top of each stack', async t => {
  const x = await setup(t);
  await x.send(x.manager, 'beginUndoGrouping');
  await x.send(x.manager, 'registerUndoWithTarget:selector:object:', x.target, x.revert, 0);
  await x.send(x.manager, 'setActionName:', await x.str('Typing'));
  await x.send(x.manager, 'endUndoGrouping');
  assert.equal(await x.text(await x.ask('undoActionName')), 'Typing');
  assert.equal(await x.text(await x.ask('undoMenuItemTitle')), 'Undo Typing');
  assert.equal(await x.text(await x.ask('redoMenuItemTitle')), 'Redo');
  assert.equal(await x.text(await x.send(x.manager, 'undoMenuTitleForUndoActionName:', await x.str('Paste'))), 'Undo Paste');
  assert.equal(await x.text(await x.ask('redoActionName')), '');
});

test('actions registered outside a group form one group per run loop turn', async t => {
  const x = await setup(t);
  await x.send(x.manager, 'registerUndoWithTarget:selector:object:', x.target, x.revert, x.objects[0]);
  await x.send(x.manager, 'registerUndoWithTarget:selector:object:', x.target, x.revert, x.objects[1]);
  assert.equal(await x.ask('groupingLevel'), 1);
  await x.turn();
  assert.equal(await x.ask('groupingLevel'), 0);
  await x.ask('undo');
  assert.deepEqual(x.reverts(), [x.objects[1], x.objects[0]]);
});

test('disabled registration, unbalanced calls and open groups behave like Foundation', async t => {
  const x = await setup(t);
  await x.send(x.manager, 'setGroupsByEvent:', 0);
  await x.ask('disableUndoRegistration');
  assert.equal(await x.ask('isUndoRegistrationEnabled'), 0);
  await x.group(x.objects[0]);
  assert.equal(await x.ask('canUndo'), 0);
  await x.ask('enableUndoRegistration');
  await assert.rejects(x.ask('enableUndoRegistration'), /without a matching/);
  await assert.rejects(x.ask('endUndoGrouping'), /without a matching/);
  await assert.rejects(x.send(x.manager, 'registerUndoWithTarget:selector:object:', x.target, x.revert, 0), /outside any group/);
  await x.ask('beginUndoGrouping'); await x.ask('beginUndoGrouping');
  await assert.rejects(x.ask('undo'), /open undo group/);
});

test('undo groups post their notifications in order and removeAllActionsWithTarget empties the stacks', async t => {
  const x = await setup(t);
  await x.send(x.manager, 'setGroupsByEvent:', 0);
  const center = await x.send(x.cls('NSNotificationCenter'), 'defaultCenter');
  await x.send(center, 'addObserver:selector:name:object:', x.target, x.sel('note:'), 0, x.manager);
  await x.group(x.objects[0]);
  const names = async () => Promise.all(x.calls.filter(([pc]) => pc === x.selectorFor(1)).map(async ([, a]) => (await x.text(await x.send(a[2], 'name'))).replace(/^NSUndoManager|Notification$/g, '')));
  assert.deepEqual(await names(), ['DidOpenUndoGroup', 'Checkpoint', 'WillCloseUndoGroup', 'DidCloseUndoGroup']);
  await x.send(x.manager, 'removeAllActionsWithTarget:', x.target);
  assert.equal(await x.ask('canUndo'), 0);
});
test('keeps an empty open group when an unrelated object is deallocated', async t => {
  const x = await serviceApp(t, []), manager = await x.make('NSUndoManager');
  await x.send(manager, 'beginUndoGrouping');
  await x.send(await x.make('NSObject'), 'release');
  assert.equal(await x.send(manager, 'groupingLevel'), 1);
});

test('the end of a turn leaves the open group of a deallocated undo manager alone', async t => {
  const x = await setup(t), pool = await x.make('NSAutoreleasePool');
  await x.send(x.manager, 'registerUndoWithTarget:selector:object:', x.target, x.revert, x.objects[0]);
  await x.send(x.manager, 'release');
  await x.send(pool, 'drain');
  await x.turn();
  const next = await x.make('NSUndoManager');
  await x.send(next, 'registerUndoWithTarget:selector:object:', x.target, x.revert, x.objects[1]);
  await x.turn();
  assert.equal(await x.send(next, 'groupingLevel'), 0);
});
