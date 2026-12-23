import {afterEach, test, vi} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';
import {DEMANDED} from '../../src/runtime/ios/frameworks/catalog.ts';
import {DownloadError} from '../../src/pwa/kept-files.ts';

afterEach(() => vi.restoreAllMocks());

const framework = name => DEMANDED.find(each => each.name === name);
const offline = name => vi.spyOn(framework(name), 'load').mockRejectedValue(new TypeError('Failed to fetch'));
async function app(t) {
  const notes = [], x = await fixture(t, undefined, undefined, () => ({diagnostic: (...note) => notes.push(note)}));
  return {...x, ...guestValues(x), notes};
}

test('a class whose framework cannot be downloaded is not there, and is found once it can', async t => {
  const x = await app(t), load = offline('MapKit'), name = await x.str('MKMapView'), text = x.heap.string('MKMapView');
  assert.equal(await x.f('_NSClassFromString', name), 0);
  assert.equal(load.mock.calls.length, 2, 'one more try');
  assert.equal(await x.f('_objc_getClass', text), 0);
  assert.equal(await x.f('_objc_lookUpClass', text), 0);
  assert.deepEqual(x.notes.map(([level, , message]) => [level, message]), Array(3).fill(['warn', 'MKMapView is not found']));
  assert.equal(await x.objc.demanded.loadSymbol('_MKCoordinateRegionMakeWithDistance'), undefined);
  load.mockRestore();
  assert.notEqual(await x.f('_NSClassFromString', name), 0);
});

test('what the executable imports must be downloaded', async t => {
  const x = await app(t);
  offline('PDF');
  await assert.rejects(x.objc.demanded.install([framework('PDF')]), error => error instanceof DownloadError && /Could not download PDF, which this app needs/.test(error.message));
});

test('a name that is no class of iOS downloads nothing', async t => {
  const x = await app(t), loads = DEMANDED.map(({name}) => offline(name));
  for (const name of ['MKNoSuch', 'CBGameState', 'PKPassNope', 'ABTest', 'CIManager', 'MCPlayer', 'CFPlugInInstance', 'UIDocumentStateChangedNotification'])
    assert.equal(await x.f('_NSClassFromString', await x.str(name)), 0, name);
  assert.deepEqual(loads.filter(load => load.mock.calls.length), []);
});

test('a rich text document reads as nil while its part cannot be downloaded', async t => {
  const x = await app(t);
  offline('TextDocuments');
  const string = await x.send(x.cls('NSAttributedString'), 'alloc');
  assert.equal(await x.send(string, 'initWithData:options:documentAttributes:error:', 0, 0, 0, 0), 0);
});

test('SpriteKit is there for a game that finds it by name, with the filters of a Core Image that came first', async t => {
  const x = await app(t), named = async name => x.f('_NSClassFromString', await x.str(name));
  assert.notEqual(await named('CIFilter'), 0);
  const effect = await x.send(await x.send(await named('SKEffectNode'), 'alloc'), 'init');
  const filter = await x.send(x.cls('CIFilter'), 'filterWithName:', await x.str('CIColorInvert'));
  await x.send(effect, 'setFilter:', filter);
  assert.equal(await x.send(effect, 'filter'), filter);
});
