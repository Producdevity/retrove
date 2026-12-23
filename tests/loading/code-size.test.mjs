import {test} from 'vite-plus/test';
import {layout, ReturnArm, ReturnThumb} from '../../src/runtime/cpu/translation/test-machine.ts';
import {translate} from '../../src/runtime/cpu/translation/translate.ts';

/**
 * Wasm bytes for each guest instruction, by kind, and the fixed bytes of a module; runs only with
 * RETROVE_BENCH=size (or all). Each kind is a function of COPIES copies, less a function of none.
 */
const which = (process.env.RETROVE_BENCH ?? '').split(',');
const enabled = which.some(name => name === 'size' || name === 'all' || name === '1');
const CODE = 0x1000, COPIES = 64;

/** One word per entry: an ARM instruction, or two Thumb halfwords (first in the low half). */
const ARM = {
  'mov r0, r1': 0xe1a00001,
  'add r0, r1, r2': 0xe0810002,
  'add r0, r1, #5': 0xe2810005,
  'add r0, r1, r2, lsl #2': 0xe0810102,
  'adds r0, r1, r2': 0xe0910002,
  'cmp r0, r1': 0xe1500001,
  'addne r0, r1, r2': 0x10810002,
  'mul r0, r1, r2': 0xe0000291,
  'ldr r0, [r1, #4]': 0xe5910004,
  'str r0, [r1, #4]': 0xe5810004,
  'ldr r0, [r1, r2]': 0xe7910002,
  'ldrb r0, [r1, #1]': 0xe5d10001,
  'ldrh r0, [r1, #2]': 0xe1d100b2,
  'push {r4-r7}': 0xe92d00f0,
  'pop {r4-r7}': 0xe8bd00f0,
  'beq (skips one)': 0x0a000000,
  'bl (other function)': 0xeb000400,
  'vadd.f32 s0, s1, s2': 0xee300a81,
  'vmul.f32 s0, s1, s2': 0xee200a81,
  'vldr s0, [r1, #4]': 0xed910a01,
};
const THUMB = {
  'adds r0, r1, r2 (x2)': 0x18881888,
  'mov r0, r1 (x2)': 0x46084608,
  'cmp r0, r1 (x2)': 0x42884288,
  'ldr r0, [r1, #4] (x2)': 0x68486848,
  'str r0, [r1, #4] (x2)': 0x60486048,
  'add.w r0, r1, r2': 0x0002eb01,
  'ldr.w r0, [r1, #4]': 0x0004f8d1,
  'bl (other function)': 0xf800f001,
  'vadd.f32 s0, s1, s2': 0x0a81ee30,
};

function translated(words, thumb) {
  const end = CODE + 4 * words.length;
  return translate({
    functions: [{start: CODE | (thumb ? 1 : 0), end}],
    readWord: address => (address >= CODE && address + 4 <= end ? words[(address - CODE) / 4] : undefined),
    isCode: address => address >= CODE && address < end,
    entries: [],
    stopPC: 1,
    layout,
    labelAddress: () => 0,
  });
}
function bytesOf(word, thumb) {
  const end = thumb ? ReturnThumb : ReturnArm;
  const none = translated([end], thumb), many = translated([...Array(COPIES).fill(word), end], thumb);
  const labels = many.functions[0].labels.byteLength - none.functions[0].labels.byteLength;
  return {wasm: (many.wasm.length - none.wasm.length) / COPIES, labels: labels / COPIES, unsupported: many.statistics.unsupported,
    fixed: none.wasm.length};
}

test.skipIf(!enabled)('benchmark: Wasm bytes per guest instruction', () => {
  const rows = [];
  for (const [set, thumb] of [[ARM, false], [THUMB, true]])
    for (const [name, word] of Object.entries(set)) {
      const size = bytesOf(word, thumb);
      rows.push([thumb ? 'thumb' : 'arm', name, size.wasm.toFixed(1), size.labels.toFixed(1), size.unsupported ? 'unsupported' : '']);
    }
  const fixed = bytesOf(ARM['mov r0, r1'], false).fixed;
  process.stderr.write([`module with one empty function: ${fixed} bytes`, 'set\tinstruction\twasm bytes\tlabel bytes\t',
    ...rows.map(row => row.join('\t'))].join('\n') + '\n\n');
});
