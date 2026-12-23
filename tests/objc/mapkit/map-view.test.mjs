import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {mapApp, near} from './map-app.mjs';

const WORLD = 268435456;
const REGION = ['mapView:regionWillChangeAnimated:', 'mapView:regionDidChangeAnimated:'];

test('a map keeps the region it is given, fitted to its size, and tells its delegate', async t => {
  const x = await mapApp(t, REGION), map = await x.map();
  await x.turn();
  x.log();
  await x.send(map, 'setRegion:', ...x.words(0, 5, 2, 2));
  assert.deepEqual(x.log(), REGION.map(name => [name, 0]));
  const [latitude, longitude, high, wide] = await x.doubles(4, map, 'region');
  assert.ok(near([latitude, longitude, wide], [0, 5, 2]), String([latitude, longitude, wide]));
  assert.ok(Math.abs(high - 3) < 0.001, String(high));
  await x.send(map, 'setRegion:', ...x.words(0, 5, 2, 2));
  assert.deepEqual(x.log(), []);
  await x.send(map, 'setCenterCoordinate:', ...x.words(10, 20));
  assert.ok(near(await x.doubles(2, map, 'centerCoordinate'), [10, 20]));
  assert.equal(x.names().length, 2);
});

test('coordinates and points of a view convert into one another', async t => {
  const x = await mapApp(t), map = await x.map();
  await x.send(map, 'setVisibleMapRect:', ...x.words(WORLD / 2 - 320, WORLD / 2 - 480, 640, 960));
  assert.deepEqual(await x.doubles(4, map, 'visibleMapRect'), [WORLD / 2 - 320, WORLD / 2 - 480, 640, 960]);
  const [, east] = await x.doubles(2, map, 'convertPoint:toCoordinateFromView:', ...x.floats(320, 240), map);
  assert.ok(Math.abs(east - 320 / WORLD * 360) < 1e-9);
  assert.deepEqual(await x.point(2, map, 'convertCoordinate:toPointToView:', ...x.words(0, 0), map), [160, 240]);
  const child = await x.make('UIView', 'initWithFrame:', ...x.floats(100, 40, 50, 50));
  await x.send(map, 'addSubview:', child);
  assert.deepEqual(await x.point(2, map, 'convertCoordinate:toPointToView:', ...x.words(0, 0), child), [60, 200]);
  const region = await x.doubles(4, map, 'convertRect:toRegionFromView:', ...x.floats(0, 0, 320, 480), map);
  assert.ok(near(await x.point(4, map, 'convertRegion:toRectToView:', ...x.words(...region), map), [0, 0, 320, 480], 0.01));
});

test('a region set before the map has a size is fitted once it has one', async t => {
  const x = await mapApp(t, REGION), map = await x.make('MKMapView');
  await x.send(map, 'setRegion:', ...x.words(0, 5, 2, 2));
  await x.send(map, 'setFrame:', ...x.floats(0, 0, 480, 320));
  const [latitude, longitude, high, wide] = await x.doubles(4, map, 'region');
  assert.ok(near([latitude, longitude, high], [0, 5, 2]), String([latitude, longitude, high, wide]));
  assert.ok(Math.abs(wide - 3) < 0.001);
});

test('an invalid region raises in the app', async t => {
  const x = await mapApp(t), map = await x.map();
  await assert.rejects(async () => x.send(map, 'setRegion:', ...x.words(200, 0, 1, 1)), /Invalid Region/);
});

test('the map says once that its tiles cannot be loaded', async t => {
  const names = ['mapViewWillStartLoadingMap:', 'mapViewDidFinishLoadingMap:', 'mapViewDidFailLoadingMap:withError:', 'mapViewDidFinishRenderingMap:fullyRendered:'];
  const x = await mapApp(t, names), seen = [];
  x.answer('mapViewDidFailLoadingMap:withError:', async error => seen.push(await x.text(await x.send(error, 'domain')), await x.send(error, 'code')));
  await x.map();
  await x.turn();
  assert.deepEqual(x.names(), [names[0], names[2], names[3]]);
  assert.deepEqual(seen, ['MKErrorDomain', 2]);
  await x.turn();
  assert.deepEqual(x.names(), []);
});

test('an animated change ends at its region after a while', async t => {
  const x = await mapApp(t, REGION), map = await x.map();
  await x.turn();
  x.log();
  await x.send(map, 'setCenterCoordinate:animated:', ...x.words(10, 20), 1);
  assert.deepEqual(x.log(), [[REGION[0], 1]]);
  assert.ok(!near(await x.doubles(2, map, 'centerCoordinate'), [10, 20]));
  for (let turn = 0; turn < 12; turn++) await x.turn();
  assert.deepEqual(x.log(), [[REGION[1], 1]]);
  assert.ok(near(await x.doubles(2, map, 'centerCoordinate'), [10, 20]));
});

test('a camera carries the center, height and heading of a map', async t => {
  const x = await mapApp(t), map = await x.map();
  const camera = await x.send(x.cls('MKMapCamera'), 'cameraLookingAtCenterCoordinate:fromEyeCoordinate:eyeAltitude:', ...x.words(0, 1, 0, 0, 5000));
  assert.ok(near(await x.doubles(2, camera, 'centerCoordinate'), [0, 1]));
  await x.send(map, 'setCamera:', camera);
  const now = await x.send(map, 'camera');
  assert.notEqual(now, camera);
  assert.ok(near(await x.doubles(2, now, 'centerCoordinate'), [0, 1]));
  const {doubleFromBigInt} = await import('../../../src/runtime/ios/abi/scalars.ts');
  assert.ok(Math.abs(doubleFromBigInt(await x.send(now, 'altitude')) - 5000) < 0.01);
  assert.ok(Math.abs(doubleFromBigInt(await x.send(now, 'heading')) - 90) < 0.01);
});

test('a refused user location ends tracking', async t => {
  const names = ['mapViewWillStartLocatingUser:', 'mapView:didFailToLocateUserWithError:', 'mapView:didChangeUserTrackingMode:animated:', 'mapViewDidStopLocatingUser:'];
  const x = await mapApp(t, names), map = await x.map(), seen = [];
  x.answer(names[1], async error => seen.push(await x.text(await x.send(error, 'domain')), await x.send(error, 'code')));
  await x.send(map, 'setUserTrackingMode:animated:', 1, 1);
  assert.equal(await x.send(map, 'showsUserLocation'), 1);
  assert.deepEqual(x.log().map(([name, mode]) => [name, name === names[2] ? mode : 0]), [[names[2], 1], [names[0], 0]]);
  await x.turn();
  assert.deepEqual(x.log().map(([name, mode]) => [name, name === names[2] ? mode : 0]), [[names[1], 0], [names[2], 0]]);
  assert.deepEqual(seen, ['kCLErrorDomain', 1]);
  assert.equal(await x.send(map, 'userTrackingMode'), 0);
  assert.equal(await x.send(map, 'isUserLocationVisible'), 0);
  assert.equal(await x.send(await x.send(map, 'userLocation'), 'location'), 0);
  await x.send(map, 'setShowsUserLocation:', 0);
  assert.deepEqual(x.names(), [names[3]]);
});

test('a map that goes away lets go of its annotations and overlays', async t => {
  const x = await mapApp(t, REGION), map = await x.map(), annotation = await x.annotation(0, 0);
  const circle = await x.send(await x.send(x.cls('MKCircle'), 'circleWithCenterCoordinate:radius:', ...x.words(0, 0, 100)), 'retain');
  const counts = async () => [await x.send(annotation, 'retainCount'), await x.send(circle, 'retainCount')];
  const before = await counts();
  await x.send(map, 'addAnnotation:', annotation);
  await x.send(map, 'addOverlay:', circle);
  await x.turn();
  await x.send(map, 'setCenterCoordinate:animated:', ...x.words(10, 20), 1);
  await x.send(map, 'setDelegate:', 0);
  await x.send(map, 'removeFromSuperview');
  await x.send(map, 'release');
  await x.turn();
  await x.turn();
  x.log();
  assert.deepEqual(await counts(), before);
  await x.send(annotation, 'setCoordinate:', ...x.words(1, 1));
  await x.turn();
  assert.deepEqual(x.log(), []);
});
