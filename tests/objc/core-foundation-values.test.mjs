import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';

const SINT32 = 3, SINT64 = 4, FLOAT64 = 6, SINT8 = 1;
async function setup(t) {
  const x = await fixture(t);
  return {...x, ...guestValues(x), data: name => x.objc.resolveData(name)};
}

test('CFNumberCreate stores each CFNumberType and CFNumberCompare orders them', async t => {
  const x = await setup(t), cell = x.heap.zero(8);
  const make = async (type, fill) => { fill(cell); return x.f('_CFNumberCreate', 0, type, cell); };
  const small = await make(SINT32, at => x.write(at, 7)), wide = await make(SINT64, at => { x.write(at, 0xffffffff); x.write(at + 4, 1); });
  assert.equal(await x.f('_CFNumberGetValue', small, SINT32, cell), 1);
  assert.equal(x.read(cell), 7);
  assert.equal(await x.f('_CFNumberGetValue', wide, SINT64, cell), 1);
  assert.deepEqual([x.read(cell), x.read(cell + 4)], [0xffffffff, 1]);
  const negative = await make(SINT8, at => x.write(at, 0xfe));
  assert.equal(await x.f('_CFNumberGetValue', negative, SINT32, cell), 1);
  assert.equal(x.read(cell) | 0, -2);
  assert.equal(await x.f('_CFNumberCompare', small, wide, 0), -1);
  assert.equal(await x.f('_CFNumberCompare', wide, small, 0), 1);
  assert.equal(await x.f('_CFNumberCompare', small, small, 0), 0);
  assert.equal(await x.f('_CFNumberGetByteSize', wide), 8);
  assert.equal(await x.f('_CFNumberGetByteSize', small), 4);
  assert.equal(await x.f('_CFNumberIsFloatType', FLOAT64), 1);
  assert.equal(await x.f('_CFNumberIsFloatType', SINT32), 0);
  assert.equal(await x.f('_CFNumberCreate', 0, 99, cell), 0);
  assert.equal(await x.f('_CFNumberCreate', 0, SINT32, 0), 0);
  assert.equal(await x.f('_CFGetTypeID', small), await x.f('_CFNumberGetTypeID'));
});

test('CFBooleanGetValue reads the two singletons', async t => {
  const x = await setup(t);
  assert.equal(await x.f('_CFBooleanGetValue', x.read(x.data('_kCFBooleanTrue'))), 1);
  assert.equal(await x.f('_CFBooleanGetValue', x.read(x.data('_kCFBooleanFalse'))), 0);
});

test('CFMutableData grows, shrinks, replaces and deletes bytes', async t => {
  const x = await setup(t), data = await x.f('_CFDataCreateMutable', 0, 0);
  const content = async () => String.fromCharCode(...x.cpu.read(await x.send(data, 'bytes'), await x.f('_CFDataGetLength', data)));
  const bytes = x.heap.string('abcdef');
  await x.f('_CFDataAppendBytes', data, bytes, 6);
  assert.equal(await x.f('_CFDataGetLength', data), 6);
  await x.f('_CFDataDeleteBytes', data, 1, 2);
  assert.equal(await content(), 'adef');
  await x.f('_CFDataReplaceBytes', data, 1, 1, x.heap.string('XYZ'), 3);
  assert.equal(await content(), 'aXYZef');
  await x.f('_CFDataSetLength', data, 3);
  assert.equal(await x.f('_CFDataGetLength', data), 3);
  await x.f('_CFDataIncreaseLength', data, 2);
  assert.equal(await x.f('_CFDataGetLength', data), 5);
  assert.notEqual(await x.f('_CFDataGetMutableBytePtr', data), 0);
  const copy = await x.f('_CFDataCreateMutableCopy', 0, 0, data), plain = await x.f('_CFDataCreateCopy', 0, data);
  await x.f('_CFDataSetLength', copy, 1);
  assert.equal(await x.f('_CFDataGetLength', data), 5);
  assert.equal(await x.f('_CFDataGetLength', plain), 5);
  assert.equal(await x.f('_CFGetTypeID', data), await x.f('_CFDataGetTypeID'));
});

test('CFError exposes its domain, code and user info', async t => {
  const x = await setup(t), domain = await x.str('RetroveDomain');
  const error = await x.f('_CFErrorCreate', 0, domain, 42, 0);
  assert.equal(await x.text(await x.f('_CFErrorGetDomain', error)), 'RetroveDomain');
  assert.equal(await x.f('_CFErrorGetCode', error), 42);
  assert.notEqual(await x.f('_CFErrorCopyDescription', error), 0);
  assert.equal(await x.f('_CFGetTypeID', error), await x.f('_CFErrorGetTypeID'));
});
