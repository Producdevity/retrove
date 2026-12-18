import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';
import {doubleBits, floatBits, floatFromBits} from '../../src/runtime/ios/abi/scalars.ts';

const Guest = {Launch: 0x6ff0, Block: 0x7011};
const bits = values => values.map(floatBits);

async function services(t) {
  const calls = [], stop = new AbortController(), state = {};
  const x = await fixture(t, async (pc, args) => {
    if (pc === Guest.Launch) {
      state.window = await x.send(await x.send(x.cls('UIWindow'), 'alloc'), 'init');
      state.root = await x.send(await x.send(x.cls('UIViewController'), 'alloc'), 'init');
      await x.send(state.window, 'setRootViewController:', state.root);
      await x.send(state.window, 'makeKeyAndVisible');
      return 1;
    }
    calls.push([pc, args]);
    await state.onCall?.(args);
    return 0;
  }, new Map(), {}, {graphics: () => ({canvas: Object.assign(new EventTarget(), {style: {}})}), signal: stop.signal});
  const values = guestValues(x);
  const delegate = x.instance('Observer', [['application:didFinishLaunchingWithOptions:', Guest.Launch]]);
  x.install({__objc_classlist: [delegate]});
  const running = x.f('_UIApplicationMain', 1, 0, 0, await values.str('Observer')).catch(error => { if (!stop.signal.aborted) throw error; });
  const turn = () => Promise.race([running, new Promise(resolve => setTimeout(resolve, 80))]);
  t.onTestFinished(async () => { stop.abort(); await running; });
  await turn();
  const copy = x.heap.zero(20), block = x.heap.zero(20);
  x.write(copy + 12, Guest.Block);
  x.objc.setDispatch({copy: async value => value && copy, release: async () => {}, pollMain: async () => {}});
  const make = async (name, initializer = 'init', ...args) => x.send(await x.send(x.cls(name), 'alloc'), initializer, ...args);
  const rect = async (self, selector) => {
    const at = x.heap.zero(24);
    await x.f('_objc_msgSend_stret', at, self, x.sel(selector));
    return [0, 4, 8, 12, 16, 20].map(offset => floatFromBits(x.read(at + offset)));
  };
  return {...x, ...values, calls, turn, state, make, copy, block, rect};
}

test('printing is unavailable and a print request fails with the print error domain', async t => {
  const x = await services(t), Controller = x.cls('UIPrintInteractionController');
  assert.deepEqual([await x.send(Controller, 'isPrintingAvailable'), await x.send(Controller, 'canPrintData:', 0), await x.send(Controller, 'canPrintURL:', 0)], [0, 0, 0]);
  assert.equal(await x.send(await x.send(Controller, 'printableUTIs'), 'count'), 0);
  const shared = await x.send(Controller, 'sharedPrintController');
  assert.equal(await x.send(Controller, 'sharedPrintController'), shared);
  const info = await x.send(x.cls('UIPrintInfo'), 'printInfo');
  await x.send(shared, 'setPrintInfo:', info);
  await x.send(shared, 'setShowsPageRange:', 1);
  assert.deepEqual([await x.send(shared, 'printInfo'), await x.send(shared, 'showsPageRange'), await x.send(shared, 'showsNumberOfCopies')], [info, 1, 1]);
  const results = [];
  x.state.onCall = async ([, controller, completed, error]) => { results.push([controller, completed, await x.send(error, 'code'), await x.text(await x.send(error, 'domain'))]); };
  assert.equal(await x.send(shared, 'presentAnimated:completionHandler:', 1, x.block), 0);
  assert.equal(await x.send(shared, 'presentFromRect:inView:animated:completionHandler:', ...bits([0, 0, 10, 10]), 0, 1, x.block), 0);
  assert.equal(await x.send(shared, 'presentFromBarButtonItem:animated:completionHandler:', 0, 1, x.block), 0);
  assert.equal(results.length, 0);
  await x.turn();
  assert.deepEqual(results, Array(3).fill([shared, 0, 1, 'UIPrintErrorDomain']));
});

test('a document interaction controller describes its file and shows nothing', async t => {
  const x = await services(t), url = await x.send(x.cls('NSURL'), 'URLWithString:', await x.str('file:///tmp/level.png'));
  const controller = await x.send(x.cls('UIDocumentInteractionController'), 'interactionControllerWithURL:', url);
  assert.equal(await x.send(controller, 'URL'), url);
  assert.equal(await x.text(await x.send(controller, 'name')), 'level.png');
  assert.equal(await x.text(await x.send(controller, 'UTI')), 'public.png');
  await x.send(controller, 'setName:', await x.str('Level'));
  await x.send(controller, 'setUTI:', await x.str('com.example.level'));
  await x.send(controller, 'setAnnotation:', await x.str('note'));
  await x.send(controller, 'setDelegate:', controller);
  assert.equal(await x.text(await x.send(controller, 'name')), 'Level');
  assert.equal(await x.text(await x.send(controller, 'UTI')), 'com.example.level');
  assert.equal(await x.text(await x.send(controller, 'annotation')), 'note');
  assert.equal(await x.send(controller, 'delegate'), controller);
  assert.equal(await x.send(await x.send(controller, 'icons'), 'count'), 0);
  assert.equal(await x.send(await x.send(controller, 'gestureRecognizers'), 'count'), 0);
  const view = await x.make('UIView', 'initWithFrame:', ...bits([0, 0, 10, 10]));
  assert.equal(await x.send(controller, 'presentOpenInMenuFromRect:inView:animated:', ...bits([0, 0, 1, 1]), view, 1), 0);
  assert.equal(await x.send(controller, 'presentOptionsMenuFromRect:inView:animated:', ...bits([0, 0, 1, 1]), view, 1), 0);
  assert.equal(await x.send(controller, 'presentPreviewAnimated:', 1), 0);
  await x.send(controller, 'dismissMenuAnimated:', 1);
  await x.send(controller, 'dismissPreviewAnimated:', 1);
  await x.turn();
  assert.equal(x.calls.length, 0);
});

test('the dictionary has no definitions and the share sheet reports that nothing was shared', async t => {
  const x = await services(t);
  assert.equal(await x.send(x.cls('UIReferenceLibraryViewController'), 'dictionaryHasDefinitionForTerm:', await x.str('word')), 0);
  const library = await x.make('UIReferenceLibraryViewController', 'initWithTerm:', await x.str('word'));
  await x.send(x.state.root, 'presentModalViewController:animated:', library, 0);
  await x.turn();
  assert.equal(await x.send(x.state.root, 'modalViewController'), 0);
  const items = await x.array([await x.str('score')]);
  const sheet = await x.make('UIActivityViewController', 'initWithActivityItems:applicationActivities:', items, 0);
  const excluded = await x.array([await x.str('Print')]);
  await x.send(sheet, 'setExcludedActivityTypes:', excluded);
  assert.equal(await x.send(await x.send(sheet, 'excludedActivityTypes'), 'count'), 1);
  await x.send(sheet, 'setCompletionHandler:', x.block);
  assert.equal(await x.send(sheet, 'completionHandler'), x.copy);
  await x.send(x.state.root, 'presentModalViewController:animated:', sheet, 0);
  await x.turn();
  assert.deepEqual(x.calls, [[Guest.Block, [x.copy, 0, 0]]]);
  assert.equal(await x.send(x.state.root, 'modalViewController'), 0);
  const type = x.objc.resolveData('_UIActivityTypePostToTwitter');
  assert.equal(await x.text(x.read(type)), 'com.apple.UIKit.activity.PostToTwitter');
});

test('an app activity starts empty and the image picker has no camera and keeps its settings', async t => {
  const x = await services(t), activity = await x.make('UIActivity');
  assert.deepEqual([await x.send(activity, 'activityType'), await x.send(activity, 'activityTitle'), await x.send(activity, 'canPerformWithActivityItems:', 0)], [0, 0, 0]);
  assert.equal(await x.send(x.cls('UIActivity'), 'activityCategory'), 0);
  const Picker = x.cls('UIImagePickerController');
  for (const type of [0, 1, 2]) assert.equal(await x.send(Picker, 'isSourceTypeAvailable:', type), 0);
  const picker = await x.make('UIImagePickerController');
  assert.equal(await x.send(picker, 'delegate'), 0);
  await x.send(picker, 'setDelegate:', activity);
  assert.equal(await x.send(picker, 'delegate'), activity);
  assert.equal(await x.send(picker, 'videoMaximumDuration'), doubleBits(10));
  const [low, high] = [Number(doubleBits(30) & 0xffffffffn), Number(doubleBits(30) >> 32n)];
  await x.send(picker, 'setVideoMaximumDuration:', low, high);
  assert.equal(await x.send(picker, 'videoMaximumDuration'), doubleBits(30));
  assert.deepEqual(await x.rect(picker, 'cameraViewTransform'), [1, 0, 0, 1, 0, 0]);
  await x.send(picker, 'setCameraViewTransform:', ...bits([2, 0, 0, 2, 5, 6]));
  assert.deepEqual(await x.rect(picker, 'cameraViewTransform'), [2, 0, 0, 2, 5, 6]);
});

test('a popover keeps its layout and background settings but cannot be shown on a phone', async t => {
  const x = await services(t), popover = await x.make('UIPopoverController');
  assert.equal(await x.send(popover, 'popoverArrowDirection'), 0xffffffff);
  assert.deepEqual((await x.rect(popover, 'popoverLayoutMargins')).slice(0, 4), [10, 10, 10, 10]);
  await x.send(popover, 'setPopoverLayoutMargins:', ...bits([1, 2, 3, 4]));
  assert.deepEqual((await x.rect(popover, 'popoverLayoutMargins')).slice(0, 4), [1, 2, 3, 4]);
  assert.equal(await x.send(popover, 'popoverBackgroundViewClass'), 0);
  await x.send(popover, 'setPopoverBackgroundViewClass:', x.cls('UIView'));
  assert.equal(await x.send(popover, 'popoverBackgroundViewClass'), x.cls('UIView'));
  const controller = await x.make('UIViewController');
  await x.send(popover, 'setContentViewController:animated:', controller, 1);
  assert.equal(await x.send(popover, 'contentViewController'), controller);
  assert.equal(await x.send(popover, 'isPopoverVisible'), 0);
});
