import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {doubleFromBigInt, floatBits, floatFromBits} from '../../../src/runtime/ios/abi/scalars.ts';
import {cgbiPng} from '../glkit-images.mjs';
import {Guest} from '../service-app.mjs';
import {mapApp, near} from './map-app.mjs';

const MIDDLE = 134217728, WORLD = 268435456;
const RENDERER = 'mapView:rendererForOverlay:', VIEW = 'mapView:viewForOverlay:', ADDED = 'mapView:didAddOverlayRenderers:', ADDED_VIEWS = 'mapView:didAddOverlayViews:';
const CREATED = {MKCircle:'initWithCircle:', MKPolyline:'initWithPolyline:', MKPolygon:'initWithPolygon:', MKTileOverlay:'initWithTileOverlay:'};

const color = (x, ...values) => x.send(x.cls('UIColor'), 'colorWithRed:green:blue:alpha:', ...x.floats(...values));
/** Shows 0, 0 in the middle of a 320 by 480 map, with 1000 map points to a screen point. */
const center = (x, map) => x.send(map, 'setVisibleMapRect:', ...x.words(MIDDLE - 160000, MIDDLE - 240000, 320000, 480000));
/** A line or polygon through places given in screen points from the middle. */
const shape = (x, name, ...places) => x.send(x.cls(name === 'polygon' ? 'MKPolygon' : 'MKPolyline'), `${name}WithPoints:count:`, x.doubleArray(...places.flat().map(value => MIDDLE + value * 1000)), places.length);
async function renderer(x, overlay, suffix, setup = {}) {
  let kind = '';
  for (const name of Object.keys(CREATED)) if (await x.send(overlay, 'isKindOfClass:', x.cls(name))) kind = name;
  const made = await x.make(kind + suffix, CREATED[kind], overlay);
  for (const [setter, value] of Object.entries(setup)) await x.send(made, setter, value);
  return made;
}

test('shapes know their points, bounds and center', async t => {
  const x = await mapApp(t);
  const line = await x.send(x.cls('MKPolyline'), 'polylineWithCoordinates:count:', x.doubleArray(0, 0, 0, 90), 2);
  assert.equal(await x.send(line, 'pointCount'), 2);
  assert.deepEqual(await x.doubles(4, line, 'boundingMapRect'), [MIDDLE, MIDDLE, WORLD / 4, 0]);
  assert.ok(near(await x.doubles(2, line, 'coordinate'), [0, 45]));
  const back = x.heap.zero(16);
  await x.send(line, 'getCoordinates:range:', back, 1, 1);
  assert.ok(near(await x.doubles(2, await x.send(x.cls('NSValue'), 'valueWithBytes:objCType:', back, x.heap.string('{?=dd}')), 'MKCoordinateValue'), [0, 90]));
  await assert.rejects(async () => x.send(line, 'getCoordinates:range:', back, 1, 2), /exceeds/);
  const circle = await x.send(x.cls('MKCircle'), 'circleWithCenterCoordinate:radius:', ...x.words(0, 0, 14929.10707));
  const [left, , wide] = await x.doubles(4, circle, 'boundingMapRect');
  assert.ok(Math.abs(left - (MIDDLE - 100000)) < 1 && Math.abs(wide - 200000) < 1);
  assert.equal(doubleFromBigInt(await x.send(circle, 'radius')), 14929.10707);
  assert.equal(await x.send(circle, 'intersectsMapRect:', ...x.words(0, 0, 10, 10)), 0);
  const bent = await x.send(x.cls('MKGeodesicPolyline'), 'polylineWithCoordinates:count:', x.doubleArray(50, 0, 50, 90), 2);
  assert.ok(await x.send(bent, 'pointCount') > 50);
});

test('overlays keep their order by level and get a renderer from the delegate', async t => {
  const x = await mapApp(t, [RENDERER, ADDED]), map = await x.map(), renderers = [];
  x.answer(RENDERER, async overlay => { renderers.push(await renderer(x, overlay, 'Renderer')); return renderers.at(-1); });
  const [road, low, high] = [await shape(x, 'polyline', [0, 0], [1, 1]), await shape(x, 'polyline', [0, 0], [2, 2]), await shape(x, 'polyline', [0, 0], [3, 3])];
  await x.send(map, 'addOverlay:', high);
  await x.send(map, 'addOverlay:level:', road, 0);
  await x.send(map, 'insertOverlay:belowOverlay:', low, high);
  assert.deepEqual(await x.list(await x.send(map, 'overlays')), [road, low, high]);
  assert.deepEqual(await x.list(await x.send(map, 'overlaysInLevel:', 1)), [low, high]);
  await x.send(map, 'exchangeOverlayAtIndex:withOverlayAtIndex:', 1, 2);
  assert.deepEqual(await x.list(await x.send(map, 'overlays')), [road, high, low]);
  await x.turn();
  assert.deepEqual(x.names(), [RENDERER, RENDERER, RENDERER, ADDED]);
  assert.equal(await x.send(map, 'rendererForOverlay:', road), renderers[0]);
  assert.equal(await x.send(renderers[0], 'overlay'), road);
  await x.send(map, 'removeOverlay:', road);
  assert.equal(await x.send(map, 'rendererForOverlay:', road), 0);
});

test('a renderer draws from the corner of its overlay', async t => {
  const x = await mapApp(t), line = await shape(x, 'polyline', [0, 0], [10, 20]);
  const made = await renderer(x, line, 'Renderer');
  assert.deepEqual(await x.point(2, made, 'pointForMapPoint:', ...x.words(MIDDLE + 5, MIDDLE + 7)), [5, 7]);
  assert.deepEqual(await x.doubles(4, made, 'mapRectForRect:', ...x.floats(1, 2, 3, 4)), [MIDDLE + 1, MIDDLE + 2, 3, 4]);
  assert.equal(floatFromBits(await x.send(made, 'alpha')), 1);
  assert.equal(floatFromBits(await x.send(made, 'lineWidth')), 0);
});

test('a circle, a line and a pin are drawn where they are', async t => {
  const x = await mapApp(t, [RENDERER]), map = await x.map();
  await center(x, map);
  x.answer(RENDERER, async overlay => {
    const isCircle = await x.send(overlay, 'isKindOfClass:', x.cls('MKCircle'));
    return renderer(x, overlay, 'Renderer', isCircle
      ? {'setFillColor:':await color(x, 0, 0, 1, 1)}
      : {'setStrokeColor:':await color(x, 1, 0, 0, 1), 'setLineWidth:':floatBits(6)});
  });
  const circle = await x.send(x.cls('MKCircle'), 'circleWithMapRect:', ...x.words(MIDDLE - 140000, MIDDLE - 40000, 80000, 80000));
  await x.send(map, 'addOverlays:', await x.array([circle, await shape(x, 'polyline', [-150, 100], [150, 100])]));
  await x.send(map, 'addAnnotation:', await x.annotation(0, 0));
  await x.turn();
  const at = await x.render(map, 320, 480);
  const [red, blue, ground] = [[255, 0, 0], [0, 0, 255], [249, 245, 237]];
  assert.deepEqual([at(60, 240), at(60, 203), at(60, 277)], [blue, blue, blue]);
  assert.notDeepEqual(at(25, 205), blue); // the corner of the circle's square
  assert.deepEqual([at(20, 340), at(160, 338), at(300, 342)], [red, red, red]);
  assert.deepEqual([at(160, 345), at(160, 335), at(5, 340)].map(each => String(each) === String(red)), [false, false, false]);
  const [r, g, b] = at(161, 215); // the head of the pin, whose tip is at 160, 240
  assert.ok(r > 180 && g < 80 && b < 80, String([r, g, b]));
  assert.ok([at(230, 60), at(235, 65)].some(each => String(each) === String(ground)));
});

test('views from before iOS 7 draw a polygon with a hole, half transparent', async t => {
  const x = await mapApp(t, [VIEW, ADDED_VIEWS]), map = await x.map();
  await center(x, map);
  const hole = await shape(x, 'polygon', [-20, -20], [20, -20], [20, 20], [-20, 20]);
  const outer = x.doubleArray(...[-60, -60, 60, -60, 60, 60, -60, 60].map(value => MIDDLE + value * 1000));
  const polygon = await x.send(x.cls('MKPolygon'), 'polygonWithPoints:count:interiorPolygons:', outer, 4, await x.array([hole]));
  x.answer(VIEW, async overlay => renderer(x, overlay, 'View', {'setFillColor:':await color(x, 0, 0, 0, 1), 'setAlpha:':floatBits(0.5)}));
  await x.send(map, 'addOverlay:', polygon);
  await x.turn();
  assert.deepEqual(x.names(), [VIEW, ADDED_VIEWS]);
  assert.ok(await x.send(map, 'viewForOverlay:', polygon));
  const at = await x.render(map, 320, 480);
  assert.ok(near(at(120, 205), [124, 122, 118], 14), String(at(120, 205)));
  assert.ok(at(163, 243)[0] > 230, String(at(163, 243)));
});

test('an app that has its own tiles sees them on the map', async t => {
  const LOAD = 'loadTileAtPath:result:';
  const x = await mapApp(t, [RENDERER]), map = await x.map();
  await x.send(map, 'setVisibleMapRect:', ...x.words(0, 0, WORLD, WORLD));
  const overlay = await x.make('MKTileOverlay', 'initWithURLTemplate:', await x.str('https://tiles.test/{z}/{x}/{y}@{scale}x.png'));
  const url = await x.send(overlay, 'URLForTilePath:', 3, 5, 4, floatBits(2));
  assert.equal(await x.text(await x.send(url, 'absoluteString')), 'https://tiles.test/4/3/5@2x.png');
  assert.deepEqual(await x.point(2, overlay, 'tileSize'), [256, 256]);
  assert.equal(await x.send(overlay, 'maximumZ'), 21);
  assert.deepEqual(await x.doubles(4, overlay, 'boundingMapRect'), [0, 0, WORLD, WORLD]);
  // The app's own class has a green picture for the north-east and none for the rest.
  const own = x.instance('OwnTiles', [[LOAD, 0x7ff0]], [], x.cls('MKTileOverlay')), paths = [];
  const picture = cgbiPng(2, 2, Array.from({length:4}, () => [0, 255, 0, 255]).flat()), at = x.heap.zero(picture.length);
  x.cpu.write(at, picture);
  x.hooks.set(0x7ff0, async ([, , column, row, zoom, , result]) => {
    paths.push([column, row, zoom].join());
    const isGreen = column === 1 && row === 0;
    await x.callBlock(result, isGreen ? await x.send(x.cls('NSData'), 'dataWithBytes:length:', at, picture.length) : 0, 0);
  });
  x.install({'__objc_classlist':[own]});
  x.answer(RENDERER, asked => renderer(x, asked, 'Renderer'));
  await x.send(map, 'addOverlay:', await x.send(await x.send(own, 'alloc'), 'initWithURLTemplate:', 0));
  await x.turn();
  await x.turn();
  assert.deepEqual(paths.toSorted(), ['0,0,1', '0,1,1', '1,0,1', '1,1,1']);
  const pixel = await x.render(map, 320, 480), green = [0, 255, 0];
  assert.deepEqual([pixel(170, 20), pixel(310, 230)], [green, green]);
  assert.notDeepEqual(pixel(150, 20), green);
  assert.notDeepEqual(pixel(170, 250), green);
});

test('tiles of a template report the offline error of the app’s connection', async t => {
  const x = await mapApp(t), results = [];
  const overlay = await x.make('MKTileOverlay', 'initWithURLTemplate:', await x.str('https://tiles.test/{z}/{x}/{y}.png'));
  x.hooks.set(Guest.Block, async ([, data, error]) => { results.push(data, await x.send(error, 'code')); });
  await x.send(overlay, 'loadTileAtPath:result:', 3, 5, 4, floatBits(1), x.block().pointer);
  for (let turn = 0; turn < 5 && !results.length; turn++) await x.turn();
  assert.deepEqual(results, [0, -1009]);
});
