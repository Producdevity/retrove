import assert from 'node:assert/strict';
import {test} from 'vite-plus/test';
import {fixture} from './fixture.mjs';

test('subviews are inserted relative to each other, moved and exchanged', async t => {
  const x = await fixture(t);
  const view = async () => x.send(await x.send(x.cls('UIView'),'alloc'),'init');
  const parent = await view(), other = await view(), [a, b, c, d] = [await view(), await view(), await view(), await view()];
  const order = async () => {
    const list = await x.send(parent,'subviews'), count = await x.send(list,'count');
    return Promise.all(Array.from({length:count}, (_, index) => x.send(list,'objectAtIndex:',index)));
  };
  await x.send(parent,'addSubview:',a);
  await x.send(parent,'insertSubview:belowSubview:',b,a);
  await x.send(parent,'insertSubview:aboveSubview:',c,b);
  assert.deepEqual(await order(), [b, c, a]);
  await x.send(other,'addSubview:',d);
  await x.send(parent,'insertSubview:atIndex:',d,1);
  assert.deepEqual(await order(), [b, d, c, a]);
  assert.equal(await x.send(d,'superview'), parent);
  assert.equal(await x.send(await x.send(other,'subviews'),'count'), 0);
  await x.send(parent,'insertSubview:aboveSubview:',b,a);
  assert.deepEqual(await order(), [d, c, a, b]);
  await x.send(parent,'exchangeSubviewAtIndex:withSubviewAtIndex:',0,3);
  assert.deepEqual(await order(), [b, c, a, d]);
});
