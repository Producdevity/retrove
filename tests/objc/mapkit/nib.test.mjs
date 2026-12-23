import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {serviceApp} from '../service-app.mjs';
import {keyedArchive, mac} from '../spritekit/xcode-archive.mjs';

/** Decodes an object the way a nib does, in an app that has loaded no framework on demand. */
async function decoded(t, root) {
  const x = await serviceApp(t), bytes = keyedArchive(root), at = x.heap.zero(bytes.length);
  x.cpu.write(at, bytes);
  assert.equal(x.objc.hostClasses().some(({name}) => name === 'MKMapView'), false);
  const view = await x.send(x.cls('NSKeyedUnarchiver'), 'unarchiveObjectWithData:', await x.send(x.cls('NSData'), 'dataWithBytes:length:', at, bytes.length));
  return {x, view, isMap: await x.send(view, 'isKindOfClass:', x.cls('MKMapView'))};
}

test('a map in a nib loads MapKit, although the app imports no symbol of it', async t => {
  const {x, view, isMap} = await decoded(t, mac.object('MKMapView', {MKMapType:1, MKZoomEnabled:true, MKScrollEnabled:false}));
  assert.equal(isMap, 1);
  assert.deepEqual([await x.send(view, 'mapType'), await x.send(view, 'isZoomEnabled'), await x.send(view, 'isScrollEnabled')], [1, 1, 0]);
});

test('a view whose custom class is a map loads MapKit too', async t => {
  const {isMap} = await decoded(t, mac.object('UIClassSwapper', {UIClassName:'MKMapView', UIOriginalClassName:'UIView'}));
  assert.equal(isMap, 1);
});
