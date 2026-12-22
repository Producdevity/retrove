import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {spriteKit, near} from './spritekit/fixture.mjs';
import {keyedArchive, mac} from './spritekit/xcode-archive.mjs';

test('points, sizes and rectangles that macOS archived in an NSValue load', async t => {
  const k = await spriteKit(t);
  const load = async root => {
    const bytes = keyedArchive(root), at = k.heap.zero(bytes.length);
    k.cpu.write(at, bytes);
    return k.send(k.cls('NSKeyedUnarchiver'), 'unarchiveObjectWithData:', await k.send(k.cls('NSData'), 'dataWithBytes:length:', at, bytes.length));
  };
  const [point, size, rect] = await k.list(await load(mac.list([mac.point(1.5, -2), mac.object('NSValue', {'NS.sizeval': '{3, 4}', 'NS.special': 2}), mac.rect(1, 2, 3, 4)])));
  near(await k.point(point, 'CGPointValue'), [1.5, -2]);
  near(await k.point(size, 'CGSizeValue'), [3, 4]);
  near(await k.rect(rect, 'CGRectValue'), [1, 2, 3, 4]);
  assert.equal(k.read(point), k.cls('NSValue'));
});
