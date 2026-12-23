import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {avFixture, time} from './fixture.mjs';
import {wave} from './wave.mjs';

const movie = async () => new Uint8Array(await readFile(new URL('../../fixtures/frames.mp4', import.meta.url)));

test('times, ranges and mappings come back from an archive', async t => {
  const x = await avFixture(t), data = await x.send(x.cls('NSMutableData'), 'data');
  const archiver = await x.send(await x.send(x.cls('NSKeyedArchiver'), 'alloc'), 'initForWritingWithMutableData:', data);
  const range = [...time(-300), ...time(2 ** 33)], mapping = [...range, ...time(1, 30), ...time(2, 30)];
  await x.send(archiver, 'encodeCMTime:forKey:', ...time(5, 7), await x.str('time'));
  await x.send(archiver, 'encodeCMTimeRange:forKey:', ...range, await x.str('range'));
  await x.send(archiver, 'encodeCMTimeMapping:forKey:', ...mapping, await x.str('mapping'));
  await x.send(archiver, 'finishEncoding');
  const reader = await x.send(await x.send(x.cls('NSKeyedUnarchiver'), 'alloc'), 'initForReadingWithData:', data);
  const same = (found, wanted) => assert.deepEqual(found.map(word => word | 0), wanted.map(word => word | 0));
  same(await x.structure(reader, 'decodeCMTimeForKey:', 6, await x.str('time')), time(5, 7));
  same(await x.structure(reader, 'decodeCMTimeRangeForKey:', 12, await x.str('range')), range);
  same(await x.structure(reader, 'decodeCMTimeMappingForKey:', 24, await x.str('mapping')), mapping);
  assert.equal((await x.structure(reader, 'decodeCMTimeForKey:', 6, await x.str('none')))[3] & 1, 0);
  const value = await x.send(x.cls('NSValue'), 'valueWithCMTimeMapping:', ...mapping);
  same(await x.structure(value, 'CMTimeMappingValue', 24), mapping);
});
test('tracks describe their formats', async t => {
  const x = await avFixture(t, {'a.mp4': await movie(), 'a.wav': wave(2, 2, () => 1)});
  const [video] = await x.tracks(await x.asset('a.mp4'), 'vide'), [description, ...others] = await x.list(await x.send(video, 'formatDescriptions'));
  assert.equal(others.length, 0);
  assert.equal(await x.f('_CMFormatDescriptionGetMediaSubType', description), 0x61766331);
  assert.equal((await x.list(await x.send(video, 'formatDescriptions')))[0], description);
  const [sound] = await x.tracks(await x.asset('a.wav'), 'soun'), [format] = await x.list(await x.send(sound, 'formatDescriptions'));
  const stream = await x.f('_CMAudioFormatDescriptionGetStreamBasicDescription', format), view = new DataView(x.cpu.read(stream, 40).slice().buffer);
  assert.equal(view.getFloat64(0, true), 22050);
  assert.equal(view.getUint32(8, true), 0x6c70636d);
  assert.equal(view.getUint32(28, true), 2);
});
