import { expect, test } from "vite-plus/test";
import { tag } from "../files/audio-file-format";
import { double } from "../toolbox/testing/test-host";
import { music } from "./testing/test-host";

test("beats and seconds convert over tempo changes", async () => {
  const x = await music();
  const seconds = (beats: number) =>
    x.outDouble("MusicSequenceGetSecondsForBeats", x.sequence, ...double(beats));
  const beats = (time: number) =>
    x.outDouble("MusicSequenceGetBeatsForSeconds", x.sequence, ...double(time));
  expect(await seconds(2)).toBe(1);
  await x.setTempo(0, 60);
  await x.setTempo(4, 240);
  expect([await seconds(2), await seconds(8)]).toEqual([2, 5]);
  expect([await beats(2), await beats(5)]).toEqual([2, 8]);
});

test("bars follow the time signature", async () => {
  const x = await music();
  const position = async (beats: number, divisor = 480) => {
    const at = x.words(0, 0, 0);
    await x.call("MusicSequenceBeatsToBarBeatTime", x.sequence, ...double(beats), divisor, at);
    return [x.word(at), x.word(at + 4) & 0xffff, x.word(at + 4) >>> 16, x.word(at + 8)];
  };
  const beats = (bar: number, beat: number, subbeat: number, divisor: number) =>
    x.outDouble(
      "MusicSequenceBarBeatTimeToBeats",
      x.sequence,
      x.words(bar, beat | (subbeat << 16), divisor),
    );
  expect(await position(0)).toEqual([1, 1, 0, 480]);
  expect(await position(5.25)).toEqual([2, 2, 120, 480]);
  // Six eighths from the third bar on.
  await x.meta(x.tempo, 8, 0x58, 6, 3, 24, 8);
  expect(await position(8)).toEqual([3, 1, 0, 480]);
  expect(await position(12)).toEqual([4, 3, 0, 480]);
  expect([await beats(2, 2, 120, 480), await beats(4, 3, 0, 480)]).toEqual([5.25, 12]);
});

test("a sequence of seconds has no tempo", async () => {
  const x = await music(),
    set = (type: string) => x.call("MusicSequenceSetSequenceType", x.sequence, tag(type));
  expect(await set("secs")).toBe(0);
  expect(await x.out("MusicSequenceGetSequenceType", x.sequence)).toBe(tag("secs"));
  expect(await x.outDouble("MusicSequenceGetSecondsForBeats", x.sequence, ...double(3))).toBe(3);
  expect(await set("beat")).toBe(0);
  await x.setTempo(0, 100);
  expect(await set("secs")).toBe(-10846);
  expect(await set("none")).toBe(-10846);
});
