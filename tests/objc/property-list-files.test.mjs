import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {readString, write32} from '../../src/runtime/memory/guest-memory.ts';

const CREATE = 0x200;
async function files(t) {
  const stored = new Map(), open = new Map();
  let next = 40;
  const x = await fixture(t, () => {}, new Map(), (cpu, heap) => {
    const errno = heap.zero(4), missing = () => { write32(cpu, errno, 2); return -1; };
    return {sys:{funcs:{
      ___error: () => errno,
      _open: a => {
        const path = readString(cpu, a(0));
        if (a(1) & CREATE) stored.set(path, new Uint8Array());
        if (!stored.has(path)) return missing();
        open.set(++next, {path, at:0});
        return next;
      },
      _fstat: a => { write32(cpu, a(1) + 60, stored.get(open.get(a(0)).path).length); return 0; },
      _read: a => {
        const file = open.get(a(0)), bytes = stored.get(file.path).subarray(file.at, file.at + a(2));
        cpu.write(a(1), bytes);
        file.at += bytes.length;
        return bytes.length;
      },
      _write: a => {
        const {path} = open.get(a(0));
        stored.set(path, Uint8Array.of(...stored.get(path), ...cpu.read(a(1), a(2))));
        return a(2);
      },
      _close: a => open.delete(a(0)) ? 0 : -1,
      _rename: a => {
        const from = readString(cpu, a(0));
        stored.set(readString(cpu, a(1)), stored.get(from));
        stored.delete(from);
        return 0;
      },
      _unlink: a => stored.delete(readString(cpu, a(0))) ? 0 : missing(),
    }}};
  });
  const string = value => x.send(x.cls('NSString'), 'stringWithUTF8String:', x.heap.string(value));
  return {...x, stored, string};
}

test('dictionaries and arrays survive a round trip through a file', async t => {
  const x = await files(t), path = await x.string('/Documents/cache.sav');
  const list = await x.send(await x.send(x.cls('NSMutableArray'),'alloc'),'init');
  await x.send(list,'addObject:',await x.string('flame'));
  await x.send(list,'addObject:',await x.send(x.cls('NSNumber'),'numberWithInt:',-7));
  const saved = await x.send(await x.send(x.cls('NSMutableDictionary'),'alloc'),'init');
  await x.send(saved,'setObject:forKey:',list,await x.string('items'));
  assert.equal(await x.send(saved,'writeToFile:atomically:',path,1), 1);
  assert.deepEqual([...x.stored.keys()], ['/Documents/cache.sav']);
  const loaded = await x.send(x.cls('NSDictionary'),'dictionaryWithContentsOfFile:',path);
  assert.equal(await x.send(loaded,'isEqualToDictionary:',saved), 1);
  assert.equal(await x.send(list,'writeToFile:atomically:',path,0), 1);
  const array = await x.send(await x.send(x.cls('NSMutableArray'),'alloc'),'initWithContentsOfFile:',path);
  assert.equal(await x.send(array,'isEqualToArray:',list), 1);
  await x.send(array,'addObject:',list);
  assert.equal(await x.send(x.cls('NSDictionary'),'dictionaryWithContentsOfFile:',path), 0);
});
test('a collection a property list cannot hold is not written', async t => {
  const x = await files(t), path = await x.string('/Documents/cache.sav');
  for (const object of [await x.send(x.cls('NSNull'),'null'), await x.send(await x.send(x.cls('NSObject'),'alloc'),'init')]) {
    const list = await x.send(x.cls('NSArray'),'arrayWithObject:',object);
    assert.equal(await x.send(list,'writeToFile:atomically:',path,1), 0);
  }
  assert.equal(x.stored.size, 0);
});
