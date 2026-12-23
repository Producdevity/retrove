/** Addresses of a small guest executable. */
export const Header = 0x1000;
export const Code = 0x2000;
/** An executable whose section `__text` holds `words` at 0x2000. */
export function image(words: readonly number[]): Uint8Array {
  const size = Math.max(0x2000, Code - Header + 4 * words.length),
    view = new DataView(new ArrayBuffer(size)),
    segment = 28,
    section = segment + 56;
  const put = (at: number, value: number) => view.setUint32(at, value, true);
  const ascii = (at: number, text: string) =>
    new TextEncoder().encode(text).forEach((byte, index) => view.setUint8(at + index, byte));
  put(0, 0xfeedface);
  put(12, 2);
  put(16, 1);
  put(segment, 1);
  put(segment + 4, 56 + 68);
  ascii(segment + 8, "__TEXT");
  put(segment + 24, Header);
  put(segment + 28, size);
  put(segment + 48, 1);
  ascii(section, "__text");
  put(section + 32, Code);
  put(section + 36, 4 * words.length);
  words.forEach((word, k) => put(Code - Header + 4 * k, word));
  return new Uint8Array(view.buffer);
}
/** Thumb code as words, padded with zeros. */
export const thumbWords = (halves: readonly number[]): number[] => [
  ...new Uint32Array(Uint16Array.from(halves.concat(halves.length % 2 ? 0 : [])).buffer),
];
const BranchLink = 0xf800;
const Branch = 0xb800;
/** A 32-bit Thumb branch or call between halfword positions, for distances under 4 MiB. */
export function wideBranch(from: number, to: number, link = false): [number, number] {
  const offset = to - from - 2;
  return [
    0xf000 | (offset < 0 ? 0x400 : 0) | ((offset >> 11) & 0x3ff),
    (link ? BranchLink : Branch) | (offset & 0x7ff),
  ];
}

const Nop = 0xbf00;
/** Halfwords of code after which a function is translated in windows. */
const Large = 0x2100;
/** `code` in a function over 16 KiB. Two calls at the end make 0x2000 a function's start. */
export function large(code: readonly number[], listed: boolean): number[] {
  const halves = [...code, ...Array.from({ length: Large - (code.length % 2) }, () => Nop)];
  if (!listed) return halves;
  for (let call = 0; call < 2; call++) halves.push(...wideBranch(halves.length, 0, true));
  return halves;
}
/**
 * cmp r0, #1; beq to the call; it hi; a conditional move to r1; subs r3, #1; bne to the start; bx lr. The call never
 * returns, so the literal data after it is decoded as code and looks like a branch into the move.
 */
const conditional = [
  0x2801, 0xd006, 0xbf88, 0xf241, 0x2134, 0x3b01, 0xd1f8, 0x4770, 0xbf00, 0xf0ff, 0xf816, 0xe7f6,
];
/** The same without the IT instruction and with data that branches to the move's second halfword. */
const always = conditional.map((half, k) => (k === 2 ? Nop : k === 11 ? 0xe7f7 : half));

/** `always`, but the loop goes on 16 KiB further, where the same happens to a move to r2. */
function twoWindows(): number[] {
  const second = 0x2200,
    halves = large([], true);
  while (halves.length < second + 0x100) halves.push(Nop);
  const put = (at: number, code: readonly number[]) => halves.splice(at, code.length, ...code);
  put(0, always);
  put(5, wideBranch(5, second));
  put(second, [0x2801, 0xd009, Nop, 0xf241, 0x2234, 0x3b01, 0xd002]);
  put(second + 7, wideBranch(second + 7, 0));
  put(second + 10, [0x4770, Nop, 0xf0ff, 0xf816, 0xe7f4]);
  return halves;
}
/**
 * Loops of r3 turns, entered with r0 = 0 and r1 = r2 = 7, that contain an instruction which was taken for data, and
 * r1 and r2 after them.
 */
export const lostInLoops: readonly (readonly [string, readonly number[], number, number])[] = [
  ["a conditional move in a large function", large(conditional, true), 7, 7],
  ["a conditional move in code without a function start", large(conditional, false), 7, 7],
  ["a move in a large function", large(always, true), 0x1234, 7],
  ["a move in code without a function start", large(always, false), 0x1234, 7],
  ["moves in two windows", twoWindows(), 0x1234, 0x1234],
];
/**
 * `count` blocks of 8 bytes that go on in shared code, each translated in a window of its own when entered. The
 * shared code returns at once with r0 = 1. With r0 = 0 it runs `lost` moves to r1 that data branches into.
 */
export function manyWindows(count: number, lost: number): number[] {
  const shared = 4 * count,
    moves = shared + 5,
    call = moves + 2 * lost + 1,
    halves = large([], true);
  const put = (at: number, code: readonly number[]) => halves.splice(at, code.length, ...code);
  for (let block = 0; block < count; block++) put(4 * block, wideBranch(4 * block, shared));
  // cmp r0, #1; bne over bx lr; cmp r0, #2; beq to the call
  put(shared, [0x2801, 0xd100, 0x4770, 0x2802, 0xd000 | (call - shared - 6)]);
  for (let move = 0; move < lost; move++) put(moves + 2 * move, [0xf240, 0x0100 | move]);
  put(call - 1, [0x4770, 0xf0ff, 0xf816]);
  for (let move = 0; move < lost; move++) {
    const at = call + 2 + move;
    put(at, [0xd000 | ((moves + 2 * move + 1 - at - 2) & 0xff)]);
  }
  put(call + 2 + lost, [0x4770]);
  return halves;
}
/**
 * A large function whose first window reaches 0x6000 and then translates again up to the ARM code at 0x3000. `calls`
 * are the entries (bit 0: Thumb) and r0 that lead there, one that translates code further on, and one into the part
 * the first window lost, each with r1 after it when it was 7. The first `shortened` calls lead to the shorter window.
 */
export function shortenedWindow() {
  const lost = 4,
    halves = manyWindows(1, lost);
  const put = (address: number, code: readonly number[]) =>
    halves.splice((address - Code) / 2, code.length, ...code);
  put(0x3000, [0xff1e, 0xe12f]);
  put(0x4a00, [0x2105, 0x4770]);
  put(0x6100, [0x2106, 0x4770]);
  const calls = [
    { pc: Code | 1, r0: 1, r1: 7 },
    { pc: 0x3000, r0: 0, r1: 7 },
    { pc: Code | 1, r0: 0, r1: lost - 1 },
    { pc: 0x6101, r0: 0, r1: 6 },
    { pc: 0x4a01, r0: 0, r1: 5 },
  ] as const;
  return { halves, calls, shortened: 3 };
}
