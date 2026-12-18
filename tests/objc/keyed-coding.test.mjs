import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';
import {parsePlist} from '../../src/runtime/formats/plist/index.ts';
import {encodeBinaryPlist} from '../../src/runtime/ios/foundation/archives/plist-writer.ts';
import {ArchiveReference} from '../../src/runtime/ios/foundation/archives/graph.ts';

const NOT_FOUND = 0x7fffffff;
const raising = thrown => ({cxx: {objcType: () => 0, throwObjC: async exception => { thrown.push(exception); return 0; }}});

async function session(t, call, options) {
  const x = await fixture(t, call, new Map(), options);
  const v = guestValues(x);
  const writer = async () => {
    const bytes = await x.send(x.cls('NSMutableData'), 'dataWithLength:', 0);
    const coder = await x.send(await x.send(x.cls('NSKeyedArchiver'), 'alloc'), 'initForWritingWithMutableData:', bytes);
    return {bytes, coder};
  };
  const reader = async bytes => x.send(await x.send(x.cls('NSKeyedUnarchiver'), 'alloc'), 'initForReadingWithData:', bytes);
  const plist = async data => parsePlist(x.cpu.read(await x.send(data, 'bytes'), await x.send(data, 'length')));
  const memory = bytes => { const at = x.heap.zero(Math.max(bytes.length, 8)); x.cpu.write(at, bytes); return at; };
  const scalar = (size, write) => { const view = new DataView(new ArrayBuffer(size)); write(view); return memory(new Uint8Array(view.buffer)); };
  const type = value => x.heap.string(value);
  const data = bytes => x.send(x.cls('NSData'), 'dataWithBytes:length:', memory(Uint8Array.from(bytes)), bytes.length);
  return {x, v, writer, reader, plist, memory, scalar, type, data};
}

test('unkeyed coding on keyed coders uses sequential keys and round-trips every supported type', async t => {
  const {x, v, writer, reader, plist, memory, scalar, type, data} = await session(t);
  const {bytes, coder} = await writer();
  const hello = await v.str('hello');
  await x.send(coder, 'encodeObject:', hello);
  await x.send(coder, 'encodeValueOfObjCType:at:', type('i'), scalar(4, d => d.setInt32(0, -5, true)));
  await x.send(coder, 'encodeValueOfObjCType:at:', type('q'), scalar(8, d => d.setBigInt64(0, -(2n ** 40n) - 3n, true)));
  await x.send(coder, 'encodeValueOfObjCType:at:', type('d'), scalar(8, d => d.setFloat64(0, 1.5, true)));
  await x.send(coder, 'encodeValueOfObjCType:at:', type('f'), scalar(4, d => d.setFloat32(0, 0.25, true)));
  await x.send(coder, 'encodeValueOfObjCType:at:', type('C'), scalar(1, d => d.setUint8(0, 250)));
  await x.send(coder, 'encodeValueOfObjCType:at:', type('s'), scalar(2, d => d.setInt16(0, -7, true)));
  await x.send(coder, 'encodeValueOfObjCType:at:', type('B'), scalar(1, d => d.setUint8(0, 1)));
  await x.send(coder, 'encodeValueOfObjCType:at:', type('*'), scalar(4, d => d.setUint32(0, x.heap.string('chars'), true)));
  await x.send(coder, 'encodeValueOfObjCType:at:', type('@'), scalar(4, d => d.setUint32(0, hello, true)));
  await x.send(coder, 'encodeBytes:length:', memory(Uint8Array.of(9, 8, 7)), 3);
  await x.send(coder, 'encodeDataObject:', await data([1, 2]));
  await x.send(coder, 'encodeRootObject:', hello);
  await x.send(coder, 'encodeObject:forKey:', await v.str('keyed'), await v.str('$0'));
  await x.send(coder, 'finishEncoding');
  const archive = await plist(bytes);
  assert.deepEqual(Object.keys(archive.$top).sort(), ['$$0', '$0', '$1', '$10', '$11', '$12', '$2', '$3', '$4', '$5', '$6', '$7', '$8', '$9']);
  assert.equal(archive.$top.$1, -5);
  assert.equal(archive.$top.$2, -(2 ** 40) - 3);
  assert.equal(archive.$top.$3, 1.5);
  assert.equal(archive.$top.$5, 250);
  assert.equal(archive.$top.$7, true);
  assert.deepEqual([...archive.$top.$10], [9, 8, 7]);
  assert.equal(archive.$top.$0.index, archive.$top.$9.index);

  const decoder = await reader(bytes), out = x.heap.zero(8);
  assert.equal(await v.text(await x.send(decoder, 'decodeObject')), 'hello');
  const read = async (code, size) => { out && x.cpu.write(out, new Uint8Array(8)); await x.send(decoder, 'decodeValueOfObjCType:at:', type(code), out); return new DataView(x.cpu.read(out, size).buffer.slice(0)); };
  assert.equal((await read('i', 4)).getInt32(0, true), -5);
  assert.equal((await read('q', 8)).getBigInt64(0, true), -(2n ** 40n) - 3n);
  assert.equal((await read('d', 8)).getFloat64(0, true), 1.5);
  assert.equal((await read('f', 4)).getFloat32(0, true), 0.25);
  assert.equal((await read('C', 1)).getUint8(0), 250);
  assert.equal((await read('s', 2)).getInt16(0, true), -7);
  assert.equal((await read('B', 1)).getUint8(0), 1);
  await x.send(decoder, 'decodeValueOfObjCType:at:', type('*'), out);
  assert.equal(new TextDecoder().decode(x.cpu.read(x.read(out), 5)), 'chars');
  await x.send(decoder, 'decodeValueOfObjCType:at:', type('@'), out);
  assert.equal(await v.text(x.read(out)), 'hello');
  const length = x.heap.zero(4), pointer = await x.send(decoder, 'decodeBytesWithReturnedLength:', length);
  assert.deepEqual([...x.cpu.read(pointer, x.read(length))], [9, 8, 7]);
  const blob = await x.send(decoder, 'decodeDataObject');
  assert.deepEqual([...x.cpu.read(await x.send(blob, 'bytes'), await x.send(blob, 'length'))], [1, 2]);
  assert.equal(await v.text(await x.send(decoder, 'decodeObject')), 'hello');
  assert.equal(await v.text(await x.send(decoder, 'decodeObjectForKey:', await v.str('$0'))), 'keyed');
  assert.equal(await x.send(decoder, 'decodeObject'), 0);
  await x.send(decoder, 'finishDecoding');
  await x.send(decoder, 'release');
});

test('keyed bytes round-trip with a returned length and a pointer that outlives the call', async t => {
  const {x, v, writer, reader, memory} = await session(t);
  const {bytes, coder} = await writer();
  await x.send(coder, 'encodeBytes:length:forKey:', memory(Uint8Array.of(5, 6, 7, 8)), 4, await v.str('blob'));
  await x.send(coder, 'finishEncoding');
  const decoder = await reader(bytes), length = x.heap.zero(4);
  const first = await x.send(decoder, 'decodeBytesForKey:returnedLength:', await v.str('blob'), length);
  assert.equal(x.read(length), 4);
  assert.deepEqual([...x.cpu.read(first, 4)], [5, 6, 7, 8]);
  assert.equal(await x.send(decoder, 'decodeBytesForKey:returnedLength:', await v.str('blob'), 0), first);
  x.write(length, 99);
  assert.equal(await x.send(decoder, 'decodeBytesForKey:returnedLength:', await v.str('missing'), length), 0);
  assert.equal(x.read(length), 0);
});

test('class names map per archiver and per class, the archiver winning, and decode through matching maps', async t => {
  const thrown = [];
  const {x, v, writer, reader, plist} = await session(t, () => {}, raising(thrown));
  const array = cls => x.cls(cls), archiver = x.cls('NSKeyedArchiver'), unarchiver = x.cls('NSKeyedUnarchiver');
  const build = async () => { const list = await v.array([await v.str('a')]); return list; };
  await x.send(archiver, 'setClassName:forClass:', await v.str('GlobalArray'), array('NSMutableArray'));
  assert.equal(await v.text(await x.send(archiver, 'classNameForClass:', array('NSMutableArray'))), 'GlobalArray');
  const global = await writer();
  assert.equal(await x.send(global.coder, 'classNameForClass:', array('NSMutableArray')), 0);
  await x.send(global.coder, 'encodeObject:forKey:', await build(), await v.str('root'));
  await x.send(global.coder, 'finishEncoding');
  const local = await writer();
  await x.send(local.coder, 'setClassName:forClass:', await v.str('LocalArray'), array('NSMutableArray'));
  assert.equal(await v.text(await x.send(local.coder, 'classNameForClass:', array('NSMutableArray'))), 'LocalArray');
  await x.send(local.coder, 'encodeObject:forKey:', await build(), await v.str('root'));
  await x.send(local.coder, 'finishEncoding');
  const descriptor = async data => { const a = await plist(data); return a.$objects.find(o => o && o.$classname); };
  assert.deepEqual({...await descriptor(global.bytes)}, {$classname: 'GlobalArray'});
  assert.deepEqual({...await descriptor(local.bytes)}, {$classname: 'LocalArray'});

  const decoder = await reader(local.bytes);
  await x.send(decoder, 'setClass:forClassName:', array('NSMutableArray'), await v.str('LocalArray'));
  assert.equal(x.read(await x.send(decoder, 'classForClassName:', await v.str('LocalArray'))), x.read(array('NSMutableArray')));
  const list = await x.send(decoder, 'decodeObjectForKey:', await v.str('root'));
  assert.equal(await x.send(list, 'isKindOfClass:', array('NSMutableArray')), 1);
  assert.equal(await x.send(list, 'count'), 1);

  await x.send(unarchiver, 'setClass:forClassName:', array('NSMutableArray'), await v.str('GlobalArray'));
  assert.equal(await x.send(unarchiver, 'classForClassName:', await v.str('GlobalArray')), array('NSMutableArray'));
  const viaClass = await x.send(await reader(global.bytes), 'decodeObjectForKey:', await v.str('root'));
  assert.equal(await x.send(viaClass, 'count'), 1);
  await x.send(unarchiver, 'setClass:forClassName:', 0, await v.str('GlobalArray'));
  assert.equal(await x.send(unarchiver, 'classForClassName:', await v.str('GlobalArray')), 0);
  await x.send(archiver, 'setClassName:forClass:', 0, array('NSMutableArray'));
  assert.equal(await x.send(archiver, 'classNameForClass:', array('NSMutableArray')), 0);

  const unmapped = await reader(local.bytes);
  await x.send(unmapped, 'decodeObjectForKey:', await v.str('root'));
  assert.equal(thrown.length, 1);
  assert.equal(await v.text(await x.send(thrown[0], 'name')), 'NSInvalidUnarchiveOperationException');
  assert.match(await v.text(await x.send(thrown[0], 'reason')), /cannot decode object of class \(LocalArray\)/);
});

function mystery(extra = {}) {
  return encodeBinaryPlist({
    $archiver: 'NSKeyedArchiver', $version: 100000, $top: {root: new ArchiveReference(1)},
    $objects: ['$null', {$class: new ArchiveReference(2), 'NS.objects': [new ArchiveReference(3)], ...extra},
      {$classname: 'Mystery', $classes: ['Mystery', 'NSArray', 'NSObject']}, 'item'],
  });
}

test('unarchiver delegates substitute unknown classes and decoded objects and see finishing', async t => {
  const log = [];
  let x, v;
  x = await fixture(t, async (pc, args) => {
    const [, , unarchiver, third, fourth] = args;
    switch (pc) {
      case 0x7100: {
        log.push(['cannot', await v.text(third), await v.texts(fourth)]);
        return x.cls('NSMutableArray');
      }
      case 0x7101:
        if (await x.send(third, 'isKindOfClass:', x.cls('NSString')) && await v.text(third) === 'item') return v.str('swapped');
        return 0;
      case 0x7102: log.push(['will']); return 0;
      case 0x7103: log.push(['did']); return 0;
      default: throw Error('unexpected ' + pc.toString(16));
    }
  });
  v = guestValues(x);
  const delegateClass = x.instance('KeyedUnarchiverDelegate', [
    ['unarchiver:cannotDecodeObjectOfClassName:originalClasses:', 0x7100],
    ['unarchiver:didDecodeObject:', 0x7101],
    ['unarchiverWillFinish:', 0x7102],
    ['unarchiverDidFinish:', 0x7103],
  ]);
  x.install({'__objc_classlist': [delegateClass]});
  const delegate = await x.send(x.cls('KeyedUnarchiverDelegate'), 'new');
  const bytes = await x.send(x.cls('NSData'), 'dataWithBytes:length:', x.heap.zero(1), 0);
  const archive = mystery();
  const pointer = x.heap.alloc(archive.length); x.cpu.write(pointer, archive);
  const data = await x.send(x.cls('NSData'), 'dataWithBytes:length:', pointer, archive.length);
  void bytes;
  const decoder = await x.send(await x.send(x.cls('NSKeyedUnarchiver'), 'alloc'), 'initForReadingWithData:', data);
  await x.send(decoder, 'setDelegate:', delegate);
  assert.equal(await x.send(decoder, 'delegate'), delegate);
  const list = await x.send(decoder, 'decodeObjectForKey:', await v.str('root'));
  assert.equal(await x.send(list, 'isKindOfClass:', x.cls('NSMutableArray')), 1);
  assert.equal(await v.text(await x.send(list, 'objectAtIndex:', 0)), 'swapped');
  assert.deepEqual(log, [['cannot', 'Mystery', ['Mystery', 'NSArray', 'NSObject']]]);
  await x.send(decoder, 'finishDecoding'); await x.send(decoder, 'finishDecoding');
  assert.deepEqual(log.slice(1), [['will'], ['did']]);
  await x.send(decoder, 'release');
});

test('top-level unarchiving reports corrupt archives and unknown classes as NSError instead of raising', async t => {
  const {x, v, data, memory} = await session(t);
  const archive = mystery();
  const good = await x.send(x.cls('NSData'), 'dataWithBytes:length:', memory(archive), archive.length);
  const failures = [await data([1, 2, 3, 4]), good];
  for (const input of failures) {
    const slot = x.heap.zero(4);
    assert.equal(await x.send(x.cls('NSKeyedUnarchiver'), 'unarchiveTopLevelObjectWithData:error:', input, slot), 0);
    const error = x.read(slot);
    assert.equal(await v.text(await x.send(error, 'domain')), 'NSCocoaErrorDomain');
    assert.equal(await x.send(error, 'code'), 4864);
  }
  assert.equal(await x.send(x.cls('NSKeyedUnarchiver'), 'unarchiveTopLevelObjectWithData:error:', failures[0], 0), 0);
  const archived = await x.send(x.cls('NSKeyedArchiver'), 'archivedDataWithRootObject:', await v.str('ok'));
  const slot = x.heap.zero(4);
  const root = await x.send(x.cls('NSKeyedUnarchiver'), 'unarchiveTopLevelObjectWithData:error:', archived, slot);
  assert.equal(await v.text(root), 'ok');
  assert.equal(x.read(slot), 0);
});

test('archiver delegates substitute objects, observe encoding and finishing, and the format switches to XML', async t => {
  const log = [];
  let x, v;
  x = await fixture(t, async (pc, args) => {
    const [, , archiver, object] = args;
    switch (pc) {
      case 0x7200:
        if (await x.send(object, 'isKindOfClass:', x.cls('NSString'))) {
          const text = await v.text(object);
          if (text === 'original') return v.str('replacement');
          if (text === 'dropped') return 0;
        }
        return object;
      case 0x7201:
        log.push(['did', await x.send(object, 'isKindOfClass:', x.cls('NSString')) ? await v.text(object) : 'other']);
        return 0;
      case 0x7202: log.push(['will']); return 0;
      case 0x7203: log.push(['done', await x.send(archiver, 'outputFormat')]); return 0;
      default: throw Error('unexpected ' + pc.toString(16));
    }
  });
  v = guestValues(x);
  x.install({'__objc_classlist': [x.instance('KeyedArchiverDelegate', [
    ['archiver:willEncodeObject:', 0x7200], ['archiver:didEncodeObject:', 0x7201],
    ['archiverWillFinish:', 0x7202], ['archiverDidFinish:', 0x7203],
  ])]});
  const delegate = await x.send(x.cls('KeyedArchiverDelegate'), 'new');
  const bytes = await x.send(x.cls('NSMutableData'), 'dataWithLength:', 0);
  const coder = await x.send(await x.send(x.cls('NSKeyedArchiver'), 'alloc'), 'initForWritingWithMutableData:', bytes);
  assert.equal(await x.send(coder, 'outputFormat'), 200);
  await x.send(coder, 'setOutputFormat:', 100);
  await x.send(coder, 'setDelegate:', delegate);
  assert.equal(await x.send(coder, 'delegate'), delegate);
  await x.send(coder, 'encodeObject:forKey:', await v.str('original'), await v.str('a'));
  await x.send(coder, 'encodeObject:forKey:', await v.str('dropped'), await v.str('b'));
  await x.send(coder, 'encodeObject:forKey:', await v.str('kept'), await v.str('c'));
  await x.send(coder, 'finishEncoding');
  assert.deepEqual(log, [['did', 'replacement'], ['did', 'kept'], ['will'], ['done', 100]]);
  const raw = new TextDecoder().decode(x.cpu.read(await x.send(bytes, 'bytes'), await x.send(bytes, 'length')));
  assert.match(raw, /^<\?xml version="1.0" encoding="UTF-8"\?>/);
  assert.match(raw, /<key>CF\$UID<\/key>\s*<integer>\d+<\/integer>/);
  const archive = parsePlist(new TextEncoder().encode(raw));
  assert.equal(archive.$archiver, 'NSKeyedArchiver');
  assert.equal(archive.$top.b.index ?? archive.$top.b['CF$UID'], 0);
  const decoder = await x.send(await x.send(x.cls('NSKeyedUnarchiver'), 'alloc'), 'initForReadingWithData:', bytes);
  assert.equal(await v.text(await x.send(decoder, 'decodeObjectForKey:', await v.str('a'))), 'replacement');
  assert.equal(await x.send(decoder, 'decodeObjectForKey:', await v.str('b')), 0);
  assert.equal(await v.text(await x.send(decoder, 'decodeObjectForKey:', await v.str('c'))), 'kept');
});

test('output format, secure coding and unusable -init are enforced', async t => {
  const thrown = [];
  const {x, v, writer} = await session(t, () => {}, raising(thrown));
  const {coder} = await writer();
  await x.send(coder, 'setOutputFormat:', 1);
  assert.equal(await v.text(await x.send(thrown.at(-1), 'name')), 'NSInvalidArgumentException');
  assert.equal(await x.send(coder, 'outputFormat'), 200);
  assert.equal(await x.send(coder, 'requiresSecureCoding'), 0);
  await x.send(coder, 'setRequiresSecureCoding:', 1);
  assert.equal(await x.send(coder, 'requiresSecureCoding'), 1);
  await x.send(coder, 'encodeObject:forKey:', await v.array([await v.str('fine')]), await v.str('ok'));
  assert.equal(thrown.length, 1);
  await x.send(coder, 'encodeObject:forKey:', await x.send(x.cls('NSObject'), 'new'), await v.str('bad'));
  assert.equal(thrown.length, 2);
  assert.equal(await v.text(await x.send(thrown[1], 'name')), 'NSInvalidArchiveOperationException');
  await x.send(await x.send(x.cls('NSKeyedUnarchiver'), 'alloc'), 'init');
  assert.equal(await v.text(await x.send(thrown[2], 'name')), 'NSInvalidArgumentException');
  assert.match(await v.text(await x.send(thrown[2], 'reason')), /cannot use -init/);
});

test('abstract NSCoder methods raise and the base reports no keyed coding', async t => {
  const thrown = [];
  const {x, v, writer, reader} = await session(t, () => {}, raising(thrown));
  const coder = await x.send(x.cls('NSCoder'), 'new');
  assert.equal(await x.send(coder, 'allowsKeyedCoding'), 0);
  assert.equal(await x.send(coder, 'systemVersion'), 1000);
  await x.send(coder, 'encodeObject:', await v.str('x'));
  assert.equal(await v.text(await x.send(thrown[0], 'reason')), '*** -[NSCoder encodeObject:] only defined for abstract class.  Define -[NSCoder encodeObject:]!');
  await x.send(coder, 'decodeObject');
  await x.send(coder, 'containsValueForKey:', await v.str('k'));
  await x.send(coder, 'decodeBytesWithReturnedLength:', 0);
  assert.equal(thrown.length, 4);
  const {bytes, coder: archiver} = await writer();
  assert.equal(await x.send(archiver, 'systemVersion'), 2000);
  assert.equal(await x.send(archiver, 'versionForClassName:', await v.str('NSObject')), 0);
  assert.equal(await x.send(archiver, 'versionForClassName:', await v.str('NoSuchClass')), NOT_FOUND);
  await x.send(archiver, 'finishEncoding');
  const decoder = await reader(bytes);
  await x.send(decoder, 'encodeObject:', 0);
  assert.equal(thrown.length, 5);
});
