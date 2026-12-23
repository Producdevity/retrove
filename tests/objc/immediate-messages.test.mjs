import { expect, test } from 'vite-plus/test';
import { fixture } from './fixture.mjs';

const message = (x, self, name) => {
  const args = [self, x.sel(name)];
  return x.objc.funcs._objc_msgSend(index => args[index] ?? 0);
};

test('a message to an initialized class finishes at once; the first one waits for +initialize', async t => {
  const x = await fixture(t);
  const cls = x.instance('Late', [['value', 0x9000]]);
  x.install({__objc_classlist: [cls]});
  const object = await x.send(await x.send(cls, 'alloc'), 'init');
  expect(message(x, object, 'value')).toEqual({jump: 0x9000});
  expect(message(x, await x.send(x.cls('NSObject'), 'new'), 'retainCount')).toBe(1);
  const fresh = x.instance('Fresh', []);
  x.install({__objc_classlist: [fresh]});
  const first = message(x, fresh, 'class');
  expect(first).toBeInstanceOf(Promise);
  expect(await first).toBe(fresh);
});

test('a pool releases newest first and waits for each guest dealloc', async t => {
  const DEALLOC = 0x9000, order = [];
  const x = await fixture(t, async (pc, args) => {
    if (pc !== DEALLOC) return 0;
    order.push(['start', args[0]]);
    await new Promise(resolve => setTimeout(resolve));
    order.push(['end', args[0]]);
    return 0;
  });
  const cls = x.instance('Tracked', [['dealloc', DEALLOC]]);
  x.install({__objc_classlist: [cls]});
  const pool = x.f('_objc_autoreleasePoolPush'), objects = [];
  for (const kind of [cls, x.cls('NSObject'), cls]) {
    const object = await x.send(kind, 'new');
    objects.push(x.f('_objc_autorelease', object));
  }
  const [first, plain, last] = objects;
  const emptied = x.f('_objc_autoreleasePoolPop', pool);
  expect(x.heap.live.has(plain)).toBe(true);
  await emptied;
  expect(order).toEqual([['start', last], ['end', last], ['start', first], ['end', first]]);
  expect(x.heap.live.has(plain)).toBe(false);
  expect(x.heap.live.has(pool)).toBe(false);
  expect(() => x.f('_objc_autoreleasePoolPop', pool)).toThrow('Invalid Objective-C autorelease pool');
});

test('a pool of host objects empties at once', async t => {
  const x = await fixture(t), pool = x.f('_objc_autoreleasePoolPush');
  const object = x.f('_objc_autorelease', await x.send(x.cls('NSObject'), 'new'));
  expect(x.f('_objc_autoreleasePoolPop', pool)).toBeUndefined();
  expect(x.heap.live.has(object)).toBe(false);
});
