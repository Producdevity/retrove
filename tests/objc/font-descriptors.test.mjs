import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';
import {floatBits, floatFromBits} from '../../src/runtime/ios/abi/scalars.ts';

const setup = async t => {
  const x = await fixture(t), values = guestValues(x), descriptors = x.cls('UIFontDescriptor');
  const named = async (name, size) => x.send(descriptors, 'fontDescriptorWithName:size:', await values.str(name), floatBits(size));
  const font = async (descriptor, size = 0) => x.send(x.cls('UIFont'), 'fontWithDescriptor:size:', descriptor, floatBits(size));
  const fontName = async pointer => values.text(await x.send(pointer, 'fontName'));
  return {...x, ...values, descriptors, named, font, fontName};
};

test('changing the family, face or traits of a descriptor finds the matching font', async t => {
  const {send, str, named, font, fontName, text} = await setup(t), start = await named('Georgia-Bold', 11);
  assert.equal(await fontName(await font(start)), 'Georgia-Bold');
  assert.equal(await fontName(await font(await send(start, 'fontDescriptorWithFamily:', await str('Courier')))), 'Courier');
  assert.equal(await fontName(await font(await send(start, 'fontDescriptorWithFace:', await str('Italic')))), 'Georgia-Italic');
  const both = await send(start, 'fontDescriptorWithSymbolicTraits:', 3);
  assert.equal(await fontName(await font(both)), 'Georgia-BoldItalic');
  assert.equal(floatFromBits(await send(both, 'pointSize')), 11);
  assert.equal(await text(await send(start, 'objectForKey:', await str('NSFontVisibleNameAttribute'))), 'Georgia Bold');
  assert.equal(await send(start, 'symbolicTraits'), 2);
});

test('attributes come back as a dictionary that makes an equal descriptor', async t => {
  const {send, descriptors, named, str, text} = await setup(t), start = await named('Verdana', 9);
  const attributes = await send(start, 'fontAttributes');
  assert.equal(await send(attributes, 'count'), 2);
  assert.equal(await text(await send(attributes, 'objectForKey:', await str('NSFontNameAttribute'))), 'Verdana');
  const again = await send(descriptors, 'fontDescriptorWithFontAttributes:', attributes);
  assert.equal(await send(again, 'isEqual:', start), 1);
  assert.equal(await send(again, 'isEqual:', await named('Verdana', 10)), 0);
});

test('a matrix scales and slants the font', async t => {
  const {send, descriptors, str, font, heap, f, sel, read} = await setup(t);
  const matrix = [1, 0, 0.25, 2, 0, 0], made = await send(descriptors, 'fontDescriptorWithName:matrix:', await str('Courier'), ...matrix.map(floatBits));
  const at = heap.zero(24);
  await f('_objc_msgSend_stret', at, made, sel('matrix'));
  assert.deepEqual(matrix.map((_, i) => floatFromBits(read(at + i * 4))), matrix);
  const slanted = await font(made, 10);
  assert.equal(floatFromBits(await send(slanted, 'pointSize')), 20);
  assert.equal((await send(await send(slanted, 'fontDescriptor'), 'symbolicTraits')) & 1, 1);
});

test('matching passes over what no font has unless the key is mandatory', async t => {
  const {send, named, str, cls, list, text} = await setup(t), start = await named('Georgia', 0);
  const odd = await send(start, 'fontDescriptorWithFace:', await str('Wavy'));
  const names = async found => Promise.all((await list(found)).map(async each => text(await send(each, 'postscriptName'))));
  assert.equal((await names(await send(odd, 'matchingFontDescriptorsWithMandatoryKeys:', 0))).length, 4);
  const keys = await send(cls('NSSet'), 'setWithObject:', await str('NSFontFaceAttribute'));
  assert.deepEqual(await names(await send(odd, 'matchingFontDescriptorsWithMandatoryKeys:', keys)), []);
});
