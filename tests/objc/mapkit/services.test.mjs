import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {doubleFromBigInt} from '../../../src/runtime/ios/abi/scalars.ts';
import {Guest} from '../service-app.mjs';
import {mapApp, near} from './map-app.mjs';

const FAILED = 'reverseGeocoder:didFailWithError:';
const describe = async (x, error) => [await x.text(await x.send(error, 'domain')), await x.send(error, 'code')];

test('directions, searches and snapshots fail through their completion block', async t => {
  const x = await mapApp(t), seen = [];
  x.hooks.set(Guest.Block & ~1, async ([, response, error]) => { seen.push([response, ...await describe(x, error)]); });
  x.hooks.set(Guest.Block, x.hooks.get(Guest.Block & ~1));
  for (const [name, initializer, selector, busy] of [
    ['MKDirections', 'initWithRequest:', 'calculateDirectionsWithCompletionHandler:', 'isCalculating'],
    ['MKDirections', 'initWithRequest:', 'calculateETAWithCompletionHandler:', 'isCalculating'],
    ['MKLocalSearch', 'initWithRequest:', 'startWithCompletionHandler:', 'isSearching'],
    ['MKMapSnapshotter', 'initWithOptions:', 'startWithCompletionHandler:', 'isLoading'],
  ]) {
    const service = await x.make(name, initializer, 0);
    await x.send(service, selector, x.block().pointer);
    assert.equal(await x.send(service, busy), 1);
    assert.deepEqual(seen, []);
    await x.turn();
    assert.deepEqual(seen.splice(0), [[0, 'MKErrorDomain', 2]]);
    assert.equal(await x.send(service, busy), 0);
  }
});

test('the old reverse geocoder tells its delegate, unless it is cancelled', async t => {
  const x = await mapApp(t, [FAILED]), errors = [];
  x.answer(FAILED, async error => errors.push(await describe(x, error)));
  const geocoder = await x.make('MKReverseGeocoder', 'initWithCoordinate:', ...x.words(52, 5));
  await x.send(geocoder, 'setDelegate:', x.state.observer);
  assert.deepEqual(await x.doubles(2, geocoder, 'coordinate'), [52, 5]);
  await x.send(geocoder, 'start');
  assert.equal(await x.send(geocoder, 'isQuerying'), 1);
  await x.turn();
  assert.deepEqual(errors, [['MKErrorDomain', 2]]);
  await x.send(geocoder, 'start');
  await x.send(geocoder, 'cancel');
  await x.turn();
  assert.equal(errors.length, 1);
});

test('requests hold their values', async t => {
  const x = await mapApp(t);
  const search = await x.make('MKLocalSearchRequest');
  await x.send(search, 'setNaturalLanguageQuery:', await x.str('coffee'));
  await x.send(search, 'setRegion:', ...x.words(1, 2, 3, 4));
  assert.equal(await x.text(await x.send(search, 'naturalLanguageQuery')), 'coffee');
  assert.deepEqual(await x.doubles(4, search, 'region'), [1, 2, 3, 4]);
  const options = await x.make('MKMapSnapshotOptions');
  assert.deepEqual(await x.point(2, options, 'size'), [256, 256]);
  await x.send(options, 'setSize:', ...x.floats(100, 50));
  assert.deepEqual(await x.point(2, options, 'size'), [100, 50]);
  const directions = await x.make('MKDirectionsRequest');
  assert.equal(await x.send(directions, 'transportType'), 0x0fffffff);
});

async function placemark(x) {
  const address = await x.send(x.cls('NSMutableDictionary'), 'dictionary');
  for (const [key, value] of [['Street', 'Damrak 1'], ['City', 'Amsterdam'], ['Country', 'Netherlands'], ['CountryCode', 'NL']])
    await x.send(address, 'setObject:forKey:', await x.str(value), await x.str(key));
  return x.make('MKPlacemark', 'initWithCoordinate:addressDictionary:', ...x.words(52.375, 4.875), address);
}

test('a placemark has the parts of its address', async t => {
  const x = await mapApp(t), place = await placemark(x);
  assert.deepEqual(await x.doubles(2, place, 'coordinate'), [52.375, 4.875]);
  assert.deepEqual(await x.doubles(2, await x.send(place, 'location'), 'coordinate'), [52.375, 4.875]);
  for (const [selector, value] of [['locality', 'Amsterdam'], ['countryCode', 'NL'], ['title', 'Damrak 1, Amsterdam, Netherlands']])
    assert.equal(await x.text(await x.send(place, selector)), value);
});

test('a map item opens Apple’s map link in the browser', async t => {
  const x = await mapApp(t), opened = [], before = globalThis.open;
  globalThis.open = address => { opened.push(new URL(address)); return {}; };
  t.onTestFinished(() => { globalThis.open = before; });
  const item = await x.make('MKMapItem', 'initWithPlacemark:', await placemark(x));
  await x.send(item, 'setName:', await x.str('Dam & more'));
  assert.equal(await x.send(item, 'openInMapsWithLaunchOptions:', 0), 1);
  assert.equal(opened[0].hostname, 'maps.apple.com');
  assert.deepEqual([...opened[0].searchParams], [['q', 'Dam & more'], ['ll', '52.375,4.875']]);
  const key = x.read(x.objc.resolveData('_MKLaunchOptionsDirectionsModeKey')), walking = x.read(x.objc.resolveData('_MKLaunchOptionsDirectionsModeWalking'));
  await x.send(item, 'openInMapsWithLaunchOptions:', await x.send(x.cls('NSDictionary'), 'dictionaryWithObject:forKey:', walking, key));
  assert.deepEqual([...opened[1].searchParams], [['saddr', 'Current Location'], ['daddr', '52.375,4.875'], ['dirflg', 'w']]);
  globalThis.open = () => null;
  assert.equal(await x.send(item, 'openInMapsWithLaunchOptions:', 0), 0);
});

test('distances are written in the chosen units and read back', async t => {
  const x = await mapApp(t), formatter = await x.make('MKDistanceFormatter');
  await x.send(formatter, 'setLocale:', await x.make('NSLocale', 'initWithLocaleIdentifier:', await x.str('en_US')));
  const text = async meters => x.text(await x.send(formatter, 'stringFromDistance:', ...x.words(meters)));
  const parse = async value => doubleFromBigInt(await x.send(formatter, 'distanceFromString:', await x.str(value)));
  assert.equal(await text(16093.44), '10 mi');
  await x.send(formatter, 'setUnits:', 1);
  assert.deepEqual([await text(1500), await text(25000), await text(500)], ['1.5 km', '25 km', '500 m']);
  await x.send(formatter, 'setUnitStyle:', 2);
  assert.deepEqual([await text(1000), await text(1500)], ['1 kilometer', '1.5 kilometers']);
  assert.ok(near([await parse('0.25 miles'), await parse('1.2 km'), await parse('120 yards'), await parse('far')], [402.336, 1200, 109.728, -1]));
});

test('the tracking button has its map follow the user until that is refused', async t => {
  const x = await mapApp(t), map = await x.map();
  const button = await x.make('MKUserTrackingBarButtonItem', 'initWithMapView:', map);
  assert.equal(await x.send(button, 'mapView'), map);
  await x.send(await x.send(button, 'target'), 'performSelector:', await x.send(button, 'action'));
  assert.equal(await x.send(map, 'userTrackingMode'), 1);
  await x.turn();
  assert.equal(await x.send(map, 'userTrackingMode'), 0);
});
