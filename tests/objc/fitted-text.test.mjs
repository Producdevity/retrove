import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {measuringDocument} from './canvas.mjs';
import {fixture} from './fixture.mjs';
import {floatBits, floatFromBits} from '../../src/runtime/ios/abi/scalars.ts';
import {readString} from '../../src/runtime/memory/guest-memory.ts';

const SELECTOR = 'drawAtPoint:forWidth:withFont:minFontSize:actualFontSize:lineBreakMode:baselineAdjustment:';
test('a fitted line shrinks to its width, stops at the minimum and reports the size it used', async t => {
  const drawn = [], pixels = value => Number(/([\d.]+)px/.exec(value)[1]);
  const ownerDocument = measuringDocument({fillText(text, x, y) { drawn.push([text, pixels(this.font), x, y]); }});
  const canvas = ownerDocument.createElement('canvas').getContext('2d');
  const x = await fixture(t, undefined, undefined, {mediaHost:{ownerDocument}});
  x.objc.attachCoreGraphics({drawCurrent:draw => { draw(canvas); return true; }});
  const text = await x.send(x.cls('NSString'), 'stringWithUTF8String:', x.heap.string('ABCDEFGHIJ'));
  const font = await x.send(x.cls('UIFont'), 'systemFontOfSize:', floatBits(20)), out = x.heap.zero(8), actual = x.heap.zero(4);
  const draw = async (width, minimum) => {
    await x.f('_objc_msgSend_stret', out, text, x.sel(SELECTOR), floatBits(5), floatBits(0), floatBits(width), font, floatBits(minimum), actual, 2, 1);
    return [floatFromBits(x.read(actual)), drawn.at(-1)[1], floatFromBits(x.read(out))];
  };
  assert.deepEqual(await draw(200, 8), [20, 20, 100]);
  assert.deepEqual(await draw(50, 8), [10, 10, 50]);
  assert.equal((await draw(10, 8))[0], 8);
  assert.equal(drawn[0][2], 5); assert.equal(drawn[0][3], drawn[1][3]);
});
test('CFURLCreateWithFileSystemPath makes file URLs and marks directories', async t => {
  const x = await fixture(t), string = value => x.send(x.cls('NSString'), 'stringWithUTF8String:', x.heap.string(value));
  const address = async (path, directory) => {
    const url = await x.f('_CFURLCreateWithFileSystemPath', 0, await string(path), 0, directory);
    return readString(x.cpu, await x.send(await x.send(url, 'absoluteString'), 'UTF8String'));
  };
  assert.equal(await address('/a/b c.png', 0), 'file:///a/b%20c.png'); assert.match(await address('/a/dir', 1), /^file:\/\/\/a\/dir\/$/);
  assert.equal(await x.f('_CFURLCreateWithFileSystemPath', 0, 0, 0, 0), 0);
});
test('a view transition has no effect outside an animation group and never stops the app', async t => {
  const x = await fixture(t), view = x.cls('UIView'), transition = 'setAnimationTransition:forView:cache:';
  await x.send(view, transition, 1, 0, 1);
  await x.send(view, 'beginAnimations:context:', 0, 0); await x.send(view, transition, 4, 0, 1);
  await x.send(view, transition, 5, 0, 1); await x.send(view, 'commitAnimations');
});
