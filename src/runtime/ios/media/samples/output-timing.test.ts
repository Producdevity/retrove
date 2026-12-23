import { expect, test } from "vite-plus/test";
import { code, guestMedia, secondsAt, time } from "../testing/test-host";

const TIMING_BYTES = 72;
const NAME = "_CMSampleBufferGetOutputSampleTimingInfoArray";

test("the output timing of samples follows trimming, speed and reversal", async (t) => {
  const x = await guestMedia(t),
    format = await x.create("_CMFormatDescriptionCreate", 0, code("soun"), code("lpcm"), 0),
    timing = x.words(...time(1, 1), ...time(10, 1), 0, 0, 0, 0, 0, 0),
    out = x.heap.zero(4 * TIMING_BYTES),
    needed = x.words(0);
  const buffer = await x.create(
    "_CMSampleBufferCreate",
    ...[0, 0, 1, 0, 0, format, 4, 1, timing, 1, x.words(4)],
  );
  /** The duration and the time of each sample. */
  const shown = async () => {
    expect(await x.status(NAME, buffer, 4, out, needed)).toBe(0);
    return Array.from({ length: x.read(needed) }, (_, index) => [
      secondsAt(x, out + index * TIMING_BYTES),
      secondsAt(x, out + index * TIMING_BYTES + 24),
    ]);
  };
  const attach = async (name: string, value: number) => {
    const key = x.constant(`kCMSampleBufferAttachmentKey_${name}`);
    await x.f("_CMSetAttachment", buffer, key, value, 1);
  };
  expect(await shown()).toEqual([[1, 10]]);
  await attach("TrimDurationAtStart", await x.f("_CMTimeCopyAsDictionary", ...time(3, 2), 0));
  expect(await shown()).toEqual([
    [0, 11.5],
    [0.5, 11.5],
    [1, 12],
    [1, 13],
  ]);
  await attach("SpeedMultiplier", await x.number(2));
  expect((await shown()).slice(1)).toEqual([
    [0.25, 11.5],
    [0.5, 11.75],
    [0.5, 12.25],
  ]);
  await attach("Reverse", x.constant("kCFBooleanTrue"));
  expect((await shown()).slice(1)).toEqual([
    [0.25, 15],
    [0.5, 14.5],
    [0.5, 14],
  ]);
  expect(await x.status(NAME, buffer, 1, out, needed)).toBe(-12737);
  expect(x.read(needed)).toBe(4);
  expect(await x.status(NAME, 0, 0, 0, needed)).toBe(-12731);
});
