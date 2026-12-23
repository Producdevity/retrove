import { expect, test } from "vite-plus/test";
import { offlineAnswer, UNIMPLEMENTED } from "./offline-answers";
import { inertHost } from "./testing/test-host";

const DESTINATION = 0x100;
const answer = (name: string) => {
  const written: [number, number][] = [],
    host = inertHost();
  const cpu = {
    ...host.cpu,
    write: (address: number, bytes: Uint8Array) => void written.push([address, bytes.length]),
  };
  return { result: offlineAnswer({ ...host, cpu }, name, () => DESTINATION), written };
};

test("what makes or changes something fails with a status", () => {
  for (const name of [
    ...["_CMSimpleQueueCreate", "_CMSimpleQueueEnqueue", "_CMBufferQueueReset"],
    ...["_CMTimebaseCreateWithMasterClock", "_CMTimebaseSetRate", "_MTAudioProcessingTapCreate"],
  ])
    expect(answer(name)).toEqual({ result: UNIMPLEMENTED, written: [] });
});

test("objects are nil, counts are 0 and a queue is empty", () => {
  for (const name of [
    ...["_CMMemoryPoolCreate", "_CMClockGetHostTimeClock", "_CMSimpleQueueDequeue"],
    ...["_CMBufferQueueGetBufferCount", "_MTCopyLocalizedNameForMediaType"],
  ])
    expect(answer(name)).toEqual({ result: 0, written: [] });
  expect(answer("_CMBufferQueueIsEmpty").result).toBe(1);
});

test("a time is invalid and a time with a rate is a status", () => {
  for (const name of ["_CMClockGetTime", "_CMTimebaseGetTime", "_CMBufferQueueGetDuration"])
    expect(answer(name)).toEqual({ result: 0, written: [[DESTINATION, 24]] });
  expect(answer("_CMTimebaseGetTimeAndRate")).toEqual({ result: UNIMPLEMENTED, written: [] });
});
