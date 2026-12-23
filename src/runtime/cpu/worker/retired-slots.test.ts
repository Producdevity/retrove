import { expect, test } from "vite-plus/test";
import { RetiredSlots, retiredWords } from "./retired-slots";

const Workers = 2,
  Ring = retiredWords(0) - 1;

/** The slots words shared by both sides, with `head` slots retired before. */
function shared(head = 0) {
  const words = new Int32Array(
    new SharedArrayBuffer(retiredWords(Workers) * Int32Array.BYTES_PER_ELEMENT),
  );
  words[0] = head;
  const given: number[] = [],
    main = new RetiredSlots(words, 0, Workers),
    side = new RetiredSlots(words, 0, Workers);
  return { main, side, given, empty: (slot: number) => void given.push(slot) };
}

test("without a running worker slots are released at once", () => {
  const { main } = shared();
  const ticket = main.retire([5]);
  expect(ticket).toBe(1);
  expect(main.released(1)).toBe(true);
  main.start(0);
  expect(main.released(1)).toBe(true);
});

test.each([0, 0x7fff_ffff - 1])(
  "slots are released once every running worker gave them up, from count %i",
  (head) => {
    const { main, side, given, empty } = shared(head),
      seen = [main.start(0), main.start(1)] as const,
      ticket = main.retire([3, 9, 4]);
    expect(main.released(ticket)).toBe(false);
    expect(side.giveUp(0, seen[0], empty)).toBe(ticket);
    expect(given).toEqual([3, 9, 4]);
    expect(main.released(ticket)).toBe(false);
    main.stop(1);
    expect(main.released(ticket)).toBe(true);
  },
);

test("slots a worker has not seen are never overwritten", () => {
  const { main, side, given, empty } = shared();
  let seen = main.start(1);
  const all = Array.from({ length: Ring }, (_, slot) => slot);
  expect(main.hasRoom(Ring + 1)).toBe(false);
  expect(main.retire(all)).toBe(Ring);
  expect(main.hasRoom(1)).toBe(false);
  expect(() => main.retire([1])).toThrow(RangeError);
  seen = side.giveUp(1, seen, empty);
  expect(given).toEqual(all);
  expect(main.retire([1])).toBe(seen + 1);
});
