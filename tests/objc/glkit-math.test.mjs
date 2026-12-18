import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {floatBits, floatFromBits} from '../../src/runtime/ios/abi/scalars.ts';
import {readString} from '../../src/runtime/memory/guest-memory.ts';

const translation = (x, y, z) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
const floatsAt = (x, address, count) => Array.from({length: count}, (_, i) => floatFromBits(x.read(address + i * 4)));

test('GLKMatrix4Invert returns the inverse through the hidden result pointer', async t => {
  const x = await fixture(t), result = x.heap.zero(64), flag = x.heap.zero(4);
  x.f('_GLKMatrix4Invert', result, ...translation(2, 3, 4).map(floatBits), flag);
  assert.deepEqual(floatsAt(x, result, 16), translation(-2, -3, -4));
  assert.equal(x.cpu.read(flag, 1)[0], 1);
  x.f('_GLKMatrix4Invert', result, ...new Array(16).fill(0), flag);
  assert.equal(x.cpu.read(flag, 1)[0], 0);
  assert.deepEqual(floatsAt(x, result, 16), translation(0, 0, 0));
});

test('GLKit identity data and loader strings are exported', async t => {
  const x = await fixture(t);
  assert.deepEqual(floatsAt(x, x.objc.resolveData('_GLKMatrix4Identity'), 16), translation(0, 0, 0));
  assert.deepEqual(floatsAt(x, x.objc.resolveData('_GLKQuaternionIdentity'), 4), [0, 0, 0, 1]);
  const key = x.read(x.objc.resolveData('_GLKTextureLoaderGenerateMipmaps'));
  assert.equal(readString(x.cpu, await x.send(key, 'UTF8String')), 'GLKTextureLoaderGenerateMipmaps');
});

test('GLKQuaternionAngle and Axis follow the rotation they describe', async t => {
  const x = await fixture(t), half = Math.SQRT1_2, result = x.heap.zero(12);
  const quaternion = [0, 0, half, half].map(floatBits);
  assert.ok(Math.abs(floatFromBits(x.f('_GLKQuaternionAngle', ...quaternion)) - Math.PI / 2) < 1e-6);
  x.f('_GLKQuaternionAxis', result, ...quaternion);
  assert.deepEqual(floatsAt(x, result, 3), [0, 0, 1]);
});

test('a GLKMatrixStack composes pushes and pops', async t => {
  const x = await fixture(t), result = x.heap.zero(64);
  const stack = x.f('_GLKMatrixStackCreate', 0);
  x.f('_GLKMatrixStackTranslate', stack, ...[1, 2, 3].map(floatBits));
  x.f('_GLKMatrixStackPush', stack);
  x.f('_GLKMatrixStackTranslate', stack, ...[1, 1, 1].map(floatBits));
  x.f('_GLKMatrixStackGetMatrix4', result, stack);
  assert.deepEqual(floatsAt(x, result, 16), translation(2, 3, 4));
  x.f('_GLKMatrixStackPop', stack);
  x.f('_GLKMatrixStackGetMatrix4', result, stack);
  assert.deepEqual(floatsAt(x, result, 16), translation(1, 2, 3));
  assert.equal(x.f('_GLKMatrixStackSize', stack), 1);
});
