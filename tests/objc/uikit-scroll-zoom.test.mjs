import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {floatBits, floatFromBits} from '../../src/runtime/ios/abi/scalars.ts';

const frame = values => values.map(floatBits);
const Guest = {Viewing:0x7000, Zoomed:0x7010, Began:0x7020, Ended:0x7030};

async function setup(t) {
  const log = [];
  let content = 0;
  const x = await fixture(t, (pc, args) => {
    if (pc === Guest.Viewing) return content;
    if (pc === Guest.Zoomed) log.push('zoom');
    if (pc === Guest.Began) log.push('begin');
    if (pc === Guest.Ended) log.push(['end', floatFromBits(args[4])]);
    return 0;
  });
  const delegate = x.instance('ZoomDelegate', [['viewForZoomingInScrollView:',Guest.Viewing],['scrollViewDidZoom:',Guest.Zoomed],['scrollViewWillBeginZooming:withView:',Guest.Began],['scrollViewDidEndZooming:withView:atScale:',Guest.Ended]]);
  x.install({'__objc_classlist':[delegate]});
  const make = async (name, rect) => x.send(await x.send(x.cls(name),'alloc'),'initWithFrame:',...frame(rect));
  const scroll = await make('UIScrollView', [0,0,100,100]);
  content = await make('UIView', [0,0,200,200]);
  await x.send(scroll,'addSubview:',content);
  await x.send(scroll,'setContentSize:',...frame([200,200]));
  await x.send(scroll,'setDelegate:',await x.send(delegate,'new'));
  return {x, scroll, content, log};
}
const pair = (x, at) => [floatFromBits(x.read(at)), floatFromBits(x.read(at + 4))];

test('zooming scales the content view and the content size within the limits', async t => {
  const {x, scroll, content, log} = await setup(t);
  assert.equal(await x.send(scroll,'zoomScale'), floatBits(1));
  assert.equal(await x.send(scroll,'bouncesZoom'), 1);
  await x.send(scroll,'setMinimumZoomScale:',floatBits(0.5));
  await x.send(scroll,'setMaximumZoomScale:',floatBits(4));
  await x.send(scroll,'setZoomScale:animated:',floatBits(10),0);
  assert.equal(await x.send(scroll,'zoomScale'), floatBits(4));
  const at = x.heap.zero(8);
  await x.f('_objc_msgSend_stret', at, scroll, x.sel('contentSize'));
  assert.deepEqual(pair(x, at), [800, 800]);
  await x.f('_objc_msgSend_stret', at, content, x.sel('transform'));
  assert.equal(floatFromBits(x.read(at)), 4);
  assert.ok(log.includes('zoom'));
  await x.send(scroll,'setZoomScale:animated:',floatBits(2),1);
  assert.deepEqual(log.slice(-3), ['begin','zoom',['end',2]]);
  assert.equal(await x.send(scroll,'isZooming'), 0);
});

test('zoomToRect fits the rectangle to the scroll view', async t => {
  const {x, scroll} = await setup(t);
  await x.send(scroll,'setMaximumZoomScale:',floatBits(4));
  await x.send(scroll,'zoomToRect:animated:',...frame([50,50,50,50]),0);
  assert.equal(await x.send(scroll,'zoomScale'), floatBits(2));
  const at = x.heap.zero(8);
  await x.f('_objc_msgSend_stret', at, scroll, x.sel('contentOffset'));
  assert.deepEqual(pair(x, at), [100, 100]);
});

test('a zoomable scroll view owns a pinch recognizer and answers the touch hooks', async t => {
  const {x, scroll, content} = await setup(t);
  await x.send(scroll,'setMaximumZoomScale:',floatBits(3));
  const pinch = await x.send(scroll,'pinchGestureRecognizer');
  assert.ok(pinch);
  assert.equal(await x.send(scroll,'pinchGestureRecognizer'), pinch);
  assert.ok(await x.send(scroll,'panGestureRecognizer'));
  assert.equal(await x.send(scroll,'touchesShouldBegin:withEvent:inContentView:',0,0,content), 1);
  assert.equal(await x.send(scroll,'touchesShouldCancelInContentView:',content), 1);
  await x.send(scroll,'setKeyboardDismissMode:',2);
  assert.equal(await x.send(scroll,'keyboardDismissMode'), 2);
});
