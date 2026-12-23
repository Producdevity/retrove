import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {mapApp} from './map-app.mjs';

const VIEW_FOR = 'mapView:viewForAnnotation:', ADDED = 'mapView:didAddAnnotationViews:', SELECTED = 'mapView:didSelectAnnotationView:', DESELECTED = 'mapView:didDeselectAnnotationView:', TAPPED = 'mapView:annotationView:calloutAccessoryControlTapped:', DRAGGED = 'mapView:annotationView:didChangeDragState:fromOldState:';
const NAMES = [VIEW_FOR, ADDED, SELECTED, DESELECTED, TAPPED, DRAGGED];

/** A map around 0, 0 where one screen point is 1000 map points. */
async function setup(t) {
  const x = await mapApp(t, NAMES), map = await x.map();
  await x.send(map, 'setVisibleMapRect:', ...x.words(134217728 - 160000, 134217728 - 240000, 320000, 480000));
  await x.turn();
  x.log();
  return {x, map, center: view => x.point(2, view, 'center'), texts: async view => {
    const found = [];
    const visit = async each => {
      const text = await x.send(each, 'isKindOfClass:', x.cls('UILabel')) && await x.send(each, 'text');
      if (text) found.push(await x.text(text));
      for (const child of await x.list(await x.send(each, 'subviews'))) await visit(child);
    };
    await visit(view);
    return found;
  }};
}

test('an annotation without a view from the app gets a red pin at its place', async t => {
  const {x, map, center} = await setup(t), annotation = await x.annotation(0, 0, 'Null Island');
  await x.send(map, 'addAnnotation:', annotation);
  assert.deepEqual(await x.list(await x.send(map, 'annotations')), [annotation]);
  await x.turn();
  const view = await x.send(map, 'viewForAnnotation:', annotation);
  assert.equal(await x.send(view, 'isKindOfClass:', x.cls('MKPinAnnotationView')), 1);
  assert.deepEqual(x.names(), [VIEW_FOR, ADDED]);
  assert.deepEqual(await center(view), [168, 224]);
  assert.deepEqual(await x.point(4, view, 'bounds'), [0, 0, 32, 39]);
  assert.equal(await x.send(view, 'canShowCallout'), 1);
});

test('a view follows its annotation, and leaves with it', async t => {
  const {x, map, center} = await setup(t), annotation = await x.annotation(0, 0);
  await x.send(map, 'addAnnotation:', annotation);
  await x.turn();
  const view = await x.send(map, 'viewForAnnotation:', annotation);
  await x.send(annotation, 'setCoordinate:', ...x.words(0, 0.134110450744629)); // 100000 map points east
  assert.deepEqual((await center(view)).map(Math.round), [268, 224]);
  await x.send(map, 'removeAnnotation:', annotation);
  assert.equal(await x.send(map, 'viewForAnnotation:', annotation), 0);
  assert.equal(await x.send(view, 'superview'), 0);
  assert.deepEqual(await x.list(await x.send(map, 'annotations')), []);
});

test('views out of sight wait in the reuse queue for the app', async t => {
  const {x, map} = await setup(t), made = [];
  x.answer(VIEW_FOR, async annotation => {
    const spare = await x.send(map, 'dequeueReusableAnnotationViewWithIdentifier:', await x.str('place'));
    if (spare) { await x.send(spare, 'setAnnotation:', annotation); return spare; }
    const view = await x.make('MKAnnotationView', 'initWithAnnotation:reuseIdentifier:', annotation, await x.str('place'));
    made.push(view);
    return view;
  });
  const [here, there] = [await x.annotation(0, 0), await x.annotation(0, 40)];
  await x.send(map, 'addAnnotations:', await x.array([here, there]));
  await x.turn();
  assert.equal(made.length, 1);
  assert.equal(await x.text(await x.send(made[0], 'reuseIdentifier')), 'place');
  await x.send(map, 'setCenterCoordinate:', ...x.words(0, 40));
  await x.turn();
  assert.equal(await x.send(map, 'viewForAnnotation:', here), 0);
  await x.send(map, 'setCenterCoordinate:', ...x.words(0, 0));
  await x.turn();
  const view = await x.send(map, 'viewForAnnotation:', here);
  assert.ok(made.includes(view));
  assert.ok(made.length <= 2);
  assert.equal(await x.send(view, 'annotation'), here);
});

test('selecting shows a callout whose accessory reports its taps', async t => {
  const {x, map, texts} = await setup(t), annotation = await x.annotation(0, 0, 'Null Island');
  await x.send(annotation, 'setSubtitle:', await x.str('A buoy'));
  await x.send(map, 'addAnnotation:', annotation);
  await x.send(map, 'selectAnnotation:animated:', annotation, 0);
  await x.turn();
  const view = await x.send(map, 'viewForAnnotation:', annotation);
  assert.deepEqual(x.log().map(([name, first]) => [name, name === SELECTED ? first : 0]), [[VIEW_FOR, 0], [ADDED, 0], [SELECTED, view]]);
  assert.equal(await x.send(view, 'isSelected'), 1);
  assert.deepEqual(await x.list(await x.send(map, 'selectedAnnotations')), [annotation]);
  assert.deepEqual(await texts(map), ['Null Island', 'A buoy']);
  const button = await x.send(x.cls('UIButton'), 'buttonWithType:', 2);
  await x.send(view, 'setRightCalloutAccessoryView:', button);
  await x.send(button, 'sendActionsForControlEvents:', 64);
  assert.deepEqual(x.log().map(entry => entry.slice(0, 3)), [[TAPPED, view, button]]);
  await x.send(annotation, 'setTitle:', await x.str('Moved'));
  await x.send(await x.send(x.cls('NSNotificationCenter'), 'defaultCenter'), 'postNotificationName:object:', await x.str('MKAnnotationCalloutInfoDidChangeNotification'), annotation);
  assert.deepEqual(await texts(map), ['Moved', 'A buoy']);
  await x.send(map, 'deselectAnnotation:animated:', annotation, 0);
  assert.deepEqual(x.log().map(entry => entry.slice(0, 2)), [[DESELECTED, view]]);
  assert.deepEqual(await texts(map), []);
  assert.equal(await x.send(view, 'isSelected'), 0);
});

test('the delegate can remove an annotation while the map removes or shows it', async t => {
  const {x, map} = await setup(t), [annotation, other] = [await x.annotation(0, 0, 'Here'), await x.annotation(0, 0)];
  /** The references that are gone after a selected annotation is removed. */
  const released = async () => {
    await x.send(map, 'addAnnotation:', annotation);
    await x.send(map, 'selectAnnotation:animated:', annotation, 0);
    await x.turn();
    const before = await x.send(annotation, 'retainCount');
    await x.send(map, 'removeAnnotation:', annotation);
    return before - await x.send(annotation, 'retainCount');
  };
  const once = await released();
  x.answer(DESELECTED, () => x.send(map, 'removeAnnotation:', annotation));
  assert.equal(await released(), once);
  assert.deepEqual(await x.list(await x.send(map, 'annotations')), []);

  const shown = [];
  x.answer(VIEW_FOR, async asked => { if (asked === other) await x.send(map, 'removeAnnotation:', annotation); return 0; });
  x.answer(ADDED, async views => { shown.push(...await x.list(views)); });
  await x.send(map, 'addAnnotations:', await x.array([annotation, other]));
  await x.turn();
  assert.deepEqual(shown, [await x.send(map, 'viewForAnnotation:', other)]);
});

test('a view takes the size of its image and keeps its offset from the place', async t => {
  const {x, map, center} = await setup(t), annotation = await x.annotation(0, 0);
  await x.f('_UIGraphicsBeginImageContextWithOptions', ...x.floats(20, 30), 0, ...x.floats(1));
  const image = await x.f('_UIGraphicsGetImageFromCurrentImageContext');
  await x.f('_UIGraphicsEndImageContext');
  const view = await x.make('MKAnnotationView', 'initWithAnnotation:reuseIdentifier:', annotation, 0);
  await x.send(view, 'setImage:', image);
  assert.deepEqual(await x.point(4, view, 'bounds'), [0, 0, 20, 30]);
  await x.send(view, 'setCenterOffset:', ...x.floats(0, -10));
  x.answer(VIEW_FOR, () => view);
  await x.send(map, 'addAnnotation:', annotation);
  await x.turn();
  assert.deepEqual(await center(view), [160, 230]);
  await x.send(view, 'setCenterOffset:', ...x.floats(5, 0));
  assert.deepEqual(await center(view), [165, 240]);
  assert.deepEqual(await x.point(2, view, 'centerOffset'), [5, 0]);
});

test('drag states reach the delegate, and a pin finishes them by itself', async t => {
  const {x, map} = await setup(t), annotation = await x.annotation(0, 0);
  await x.send(map, 'addAnnotation:', annotation);
  await x.turn();
  const view = await x.send(map, 'viewForAnnotation:', annotation);
  x.log();
  const states = [];
  x.answer(DRAGGED, async dragged => states.push([dragged, await x.send(dragged, 'dragState')]));
  await x.send(view, 'setDragState:animated:', 1, 1);
  await x.send(view, 'setDragState:animated:', 4, 1);
  assert.deepEqual(states, [[view, 1], [view, 2], [view, 4], [view, 0]]);
  assert.equal(await x.send(view, 'dragState'), 0);
});

test('showAnnotations: moves the map to see them all', async t => {
  const {x, map} = await setup(t), places = [await x.annotation(10, 10), await x.annotation(20, 30)];
  await x.send(map, 'showAnnotations:animated:', await x.array(places), 0);
  const [latitude, longitude, , wide] = await x.doubles(4, map, 'region');
  assert.ok(latitude > 14 && latitude < 16 && Math.abs(longitude - 20) < 1e-6 && wide > 20);
  const inside = await x.send(map, 'annotationsInMapRect:', ...x.words(0, 0, 268435456, 268435456));
  assert.equal(await x.send(inside, 'count'), 2);
});
