import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';
import {floatBits} from '../../src/runtime/ios/abi/scalars.ts';
import {storyboardFiles} from './storyboard-fixture.mjs';

const DIRECTORY = 'Payload/Test.app/Main.storyboardc';
const PREPARE = 0x7000, PERFORM = 0x7010, LAUNCHED = 0x7020, SET_WINDOW = 0x7030;
const launches = [];
async function launched(x, [, , application]) {
  const window = await x.send(application, 'keyWindow');
  const root = await x.send(window, 'rootViewController');
  launches.push({window, title: await x.send(root, 'title')});
  return 1;
}

async function setup(t, info) {
  const prepared = [], performed = [];
  let x;
  x = await fixture(t, async (pc, args) => {
    if (pc === LAUNCHED) return launched(x, args);
    if (pc === PREPARE) prepared.push([args[2], args[3]]);
    if (pc === PERFORM) performed.push(await x.send(args[0], 'identifier'));
    return 0;
  }, new Map(Object.entries({
    'Info.plist': storyboardFiles.info, 'Root.nib': storyboardFiles.root,
    'Detail.nib': storyboardFiles.detail, 'RootView.nib': storyboardFiles.rootView, 'NavC.nib': storyboardFiles.nav,
  }).map(([name, base64]) => [`${DIRECTORY}/${name}`, Buffer.from(base64, 'base64')])), {}, {info});
  const root = x.instance('RootController', [['prepareForSegue:sender:', PREPARE]], [], x.cls('UIViewController'));
  const custom = x.instance('CustomSegue', [['perform', PERFORM]], [], x.cls('UIStoryboardSegue'));
  const app = x.instance('StoryboardApp', [['application:didFinishLaunchingWithOptions:', LAUNCHED], ['setWindow:', SET_WINDOW]]);
  x.install({'__objc_classlist': [root, custom, app]});
  const v = guestValues(x);
  const storyboard = async () => x.send(x.cls('UIStoryboard'), 'storyboardWithName:bundle:', await v.str('Main'), 0);
  const window = async () => {
    const made = await x.send(await x.send(x.cls('UIWindow'), 'alloc'), 'initWithFrame:', ...[0, 0, 320, 480].map(floatBits));
    await x.send(made, 'makeKeyAndVisible');
    return made;
  };
  return {x, v, storyboard, window, prepared, performed, root};
}

test('a storyboard instantiates its initial controller with its segues and title', async t => {
  const {x, v, storyboard, root} = await setup(t);
  const main = await storyboard();
  const initial = await x.send(main, 'instantiateInitialViewController');
  assert.equal(x.read(initial), root);
  assert.equal(await v.text(await x.send(initial, 'title')), 'Root');
  assert.equal(await x.send(initial, 'storyboard'), main);
  const detail = await x.send(main, 'instantiateViewControllerWithIdentifier:', await v.str('detail'));
  assert.equal(await v.text(await x.send(detail, 'title')), 'Detail');
  assert.notEqual(detail, initial);
});

test('a missing storyboard or identifier raises NSInvalidArgumentException', async t => {
  const {x, v, storyboard} = await setup(t);
  await assert.rejects(async () => x.send(x.cls('UIStoryboard'), 'storyboardWithName:bundle:', await v.str('Other'), 0), /Could not find a storyboard named 'Other'/);
  const main = await storyboard();
  await assert.rejects(async () => x.send(main, 'instantiateViewControllerWithIdentifier:', await v.str('nope')), /doesn't contain a view controller with identifier 'nope'/);
});

test('performSegueWithIdentifier presents modally after prepareForSegue', async t => {
  const {x, v, storyboard, window, prepared} = await setup(t);
  await window();
  const source = await x.send(await storyboard(), 'instantiateInitialViewController');
  const sender = await v.str('sender');
  await x.send(source, 'performSegueWithIdentifier:sender:', await v.str('modal'), sender);
  const presented = await x.send(source, 'presentedViewController');
  assert.equal(await v.text(await x.send(presented, 'title')), 'Detail');
  assert.equal(prepared.length, 1);
  const [segue, seen] = prepared[0];
  assert.equal(seen, sender);
  assert.ok(segue);
});

test('a push segue pushes the destination onto the navigation controller', async t => {
  const {x, v, storyboard} = await setup(t);
  const nav = await x.send(await storyboard(), 'instantiateViewControllerWithIdentifier:', await v.str('nav'));
  const [inner] = await v.list(await x.send(nav, 'viewControllers'));
  assert.equal(await v.text(await x.send(inner, 'title')), 'Inner');
  await x.send(inner, 'performSegueWithIdentifier:sender:', await v.str('push'), 0);
  const top = await x.send(nav, 'topViewController');
  assert.equal(await v.text(await x.send(top, 'title')), 'Detail');
  assert.equal((await v.list(await x.send(nav, 'viewControllers'))).length, 2);
});

test('a push segue without a navigation controller raises', async t => {
  const {x, v, storyboard} = await setup(t);
  const source = await x.send(await storyboard(), 'instantiateInitialViewController');
  await assert.rejects(async () => x.send(source, 'performSegueWithIdentifier:sender:', await v.str('push'), 0), /managed by an instance of UINavigationController/);
});

test('a template naming a custom segue class creates and performs it', async t => {
  const {x, v, storyboard, performed} = await setup(t);
  const source = await x.send(await storyboard(), 'instantiateInitialViewController');
  await x.send(source, 'performSegueWithIdentifier:sender:', await v.str('custom'), 0);
  assert.equal(performed.length, 1);
  assert.equal(await v.text(performed[0]), 'custom');
});

test('unknown segue identifiers and missing destinations raise', async t => {
  const {x, v, storyboard} = await setup(t);
  const source = await x.send(await storyboard(), 'instantiateInitialViewController');
  await assert.rejects(async () => x.send(source, 'performSegueWithIdentifier:sender:', await v.str('nothing'), 0), /no segue with identifier 'nothing'/);
  await assert.rejects(async () => x.send(source, 'performSegueWithIdentifier:sender:', await v.str('orphan'), 0), /doesn't contain a view controller with identifier 'missing'/);
});

test('UIStoryboardSegue keeps its identifier, source and destination', async t => {
  const {x, v} = await setup(t);
  const first = await x.send(x.cls('NSObject'), 'new'), second = await x.send(x.cls('NSObject'), 'new');
  const segue = await x.send(await x.send(x.cls('UIStoryboardSegue'), 'alloc'), 'initWithIdentifier:source:destination:', await v.str('id'), first, second);
  assert.equal(await v.text(await x.send(segue, 'identifier')), 'id');
  assert.equal(await x.send(segue, 'sourceViewController'), first);
  assert.equal(await x.send(segue, 'destinationViewController'), second);
  await x.send(segue, 'perform');
});

test('a storyboard controller loads its view nib with its own proxies resolved', async t => {
  const {x, storyboard} = await setup(t);
  const source = await x.send(await storyboard(), 'instantiateInitialViewController');
  assert.equal(await x.send(source, 'isViewLoaded'), 0);
  const view = await x.send(source, 'view');
  assert.equal(x.read(view), x.cls('UIView'));
  assert.equal(await x.send(source, 'isViewLoaded'), 1);
});

test('UIMainStoryboardFile shows the initial controller in the key window before launch finishes', async t => {
  launches.length = 0;
  const {x, v} = await setup(t, {UIMainStoryboardFile: 'Main'});
  // The fixture has no page, so connecting input fails after the delegate has launched.
  await x.f('_UIApplicationMain', 0, 0, 0, await v.str('StoryboardApp')).catch(() => undefined);
  assert.equal(launches.length, 1);
  assert.equal(await v.text(launches[0].title), 'Root');
});
