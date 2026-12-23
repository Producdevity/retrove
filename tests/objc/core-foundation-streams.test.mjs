import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {withFiles} from './files-fixture.mjs';
import {RunResult, runLoops} from './run-loop-fixture.mjs';

const Status = {NotOpen: 0, Open: 2, AtEnd: 5, Closed: 6, Error: 7};
const Event = {Opened: 1, HasBytes: 2, CanAccept: 4, Error: 8, End: 16}, ALL = 31;
const DEFAULT = 'kCFRunLoopDefaultMode';
const readText = (x, at, length) => new TextDecoder().decode(x.cpu.read(at, length));

test('CF streams write and read a file, and are NSStreams', async t => {
  const x = await withFiles(t), url = await x.fileURL('/Documents/a.txt'), buffer = x.heap.zero(16), error = x.heap.zero(8);
  const output = await x.f('_CFWriteStreamCreateWithFile', 0, url);
  assert.equal(await x.f('_CFGetTypeID', output), await x.f('_CFWriteStreamGetTypeID'));
  assert.equal(await x.f('_CFWriteStreamGetStatus', output), Status.NotOpen);
  assert.equal(await x.f('_CFWriteStreamOpen', output), 1);
  assert.equal(await x.f('_CFWriteStreamOpen', output), 0);
  assert.equal(await x.f('_CFWriteStreamCanAcceptBytes', output), 1);
  assert.equal(await x.f('_CFWriteStreamWrite', output, x.bytesOf('hello'), 5), 5);
  await x.f('_CFWriteStreamClose', output);
  assert.equal(await x.send(output, 'streamStatus'), Status.Closed);

  const more = await x.f('_CFWriteStreamCreateWithFile', 0, url);
  assert.equal(await x.f('_CFWriteStreamSetProperty', more, x.symbol('_kCFStreamPropertyAppendToFile'), x.symbol('_kCFBooleanTrue')), 1);
  await x.f('_CFWriteStreamOpen', more);
  await x.f('_CFWriteStreamWrite', more, x.bytesOf('!'), 1);
  await x.f('_CFWriteStreamClose', more);

  const input = await x.f('_CFReadStreamCreateWithFile', 0, url);
  assert.equal(await x.f('_CFReadStreamRead', input, buffer, 16) | 0, -1);
  assert.equal(await x.f('_CFReadStreamOpen', input), 1);
  assert.equal(await x.f('_CFReadStreamRead', input, buffer, 4), 4);
  const offset = await x.f('_CFReadStreamCopyProperty', input, x.symbol('_kCFStreamPropertyFileCurrentOffset'));
  assert.equal(await x.send(offset, 'intValue'), 4);
  assert.equal(await x.f('_CFReadStreamRead', input, buffer, 16), 2);
  assert.equal(readText(x, buffer, 2), 'o!');
  assert.equal(await x.f('_CFReadStreamRead', input, buffer, 16), 0);
  assert.equal(await x.f('_CFReadStreamGetStatus', input), Status.AtEnd);

  const missing = await x.f('_CFReadStreamCreateWithFile', 0, await x.fileURL('/Documents/none'));
  assert.equal(await x.f('_CFReadStreamOpen', missing), 0);
  await x.f('_CFReadStreamGetError', error, missing);
  assert.deepEqual([x.read(error), x.read(error + 4)], [1, 2]);
  assert.equal(await x.send(await x.f('_CFReadStreamCopyError', missing), 'code'), 2);
  const web = await x.f('_CFURLCreateWithString', 0, await x.str('http://a.com/'), 0);
  assert.equal(await x.f('_CFReadStreamCreateWithFile', 0, web), 0);
});

test('CF streams over memory lend and collect bytes', async t => {
  const x = await withFiles(t), bytes = x.bytesOf('abcdef'), length = x.heap.zero(4), buffer = x.heap.zero(8);
  const input = await x.f('_CFReadStreamCreateWithBytesNoCopy', 0, bytes, 6, x.symbol('_kCFAllocatorNull'));
  await x.f('_CFReadStreamOpen', input);
  assert.equal(await x.f('_CFReadStreamGetBuffer', input, 2, length), bytes);
  assert.equal(x.read(length), 2);
  assert.equal(await x.f('_CFReadStreamRead', input, buffer, 1), 1);
  assert.equal(readText(x, buffer, 1), 'c');
  assert.equal(await x.f('_CFReadStreamGetBuffer', input, 0, length), bytes + 3);
  assert.equal(x.read(length), 3);
  assert.equal(await x.f('_CFReadStreamGetStatus', input), Status.AtEnd);
  assert.equal(await x.f('_CFReadStreamHasBytesAvailable', input), 0);
  assert.equal(await x.f('_CFReadStreamGetBuffer', input, 0, length), 0);
  assert.equal(await x.f('_CFReadStreamGetStatus', input), Status.AtEnd);

  const memory = await x.f('_CFWriteStreamCreateWithAllocatedBuffers', 0, 0);
  await x.f('_CFWriteStreamOpen', memory);
  await x.f('_CFWriteStreamWrite', memory, bytes, 6);
  const written = await x.f('_CFWriteStreamCopyProperty', memory, x.symbol('_kCFStreamPropertyDataWritten'));
  assert.equal(await x.dataText(written), 'abcdef');
  const target = x.heap.zero(4), fixed = await x.f('_CFWriteStreamCreateWithBuffer', 0, target, 4);
  await x.f('_CFWriteStreamOpen', fixed);
  assert.equal(await x.f('_CFWriteStreamWrite', fixed, bytes, 4), 4);
  assert.equal(readText(x, target, 4), 'abcd');
  assert.equal(await x.f('_CFWriteStreamCanAcceptBytes', fixed), 0);
});

/** A CFStreamClientContext whose info is counted by its callbacks. */
function client(x) {
  const context = x.heap.zero(20), counts = [], events = [];
  x.write(context + 4, 0x77);
  x.write(context + 8, x.guest(info => { counts.push('retain'); return info + 1; }));
  x.write(context + 12, x.guest(info => { counts.push(`release ${info}`); }));
  const callback = x.guest(async (stream, event, info) => { events.push(event); assert.equal(info, 0x78); await client.on?.(stream, event); });
  return {context, counts, events, callback};
}

test('a CF stream calls its client from the run loop', async t => {
  const x = await runLoops(t), {context, counts, events, callback} = client(x), buffer = x.heap.zero(8);
  const input = await x.f('_CFReadStreamCreateWithBytesNoCopy', 0, x.heap.string('hey'), 3, 0);
  client.on = async (stream, event) => { if (event === Event.HasBytes) await x.f('_CFReadStreamRead', stream, buffer, 8); };
  t.onTestFinished(() => { client.on = undefined; });
  assert.equal(await x.f('_CFReadStreamSetClient', input, ALL, callback, context), 1);
  const loop = await x.f('_CFRunLoopGetCurrent'), mode = await x.str(DEFAULT);
  await x.f('_CFReadStreamScheduleWithRunLoop', input, loop, mode);
  await x.f('_CFReadStreamOpen', input);
  for (let turn = 0; turn < 3; turn++) assert.equal(await x.run(1, DEFAULT, 1), RunResult.HandledSource);
  assert.deepEqual(events, [Event.Opened, Event.HasBytes, Event.End]);
  await x.f('_CFReadStreamSetClient', input, 0, 0, 0);
  assert.deepEqual(counts, ['retain', 'release 120']);
  await x.f('_CFReadStreamUnscheduleFromRunLoop', input, loop, mode);
  assert.equal(await x.run(0), RunResult.Finished);
});

test('a bound pair carries bytes and makes both ends wait', async t => {
  const x = await runLoops(t), {context, events, callback} = client(x), ends = x.heap.zero(8), buffer = x.heap.zero(8);
  await x.f('_CFStreamCreateBoundPair', 0, ends, ends + 4, 4);
  const [input, output] = [x.read(ends), x.read(ends + 4)];
  await x.f('_CFReadStreamOpen', input);
  await x.f('_CFWriteStreamOpen', output);
  assert.equal(await x.f('_CFReadStreamHasBytesAvailable', input), 0);
  const reading = await x.f('_CFReadStreamRead', input, buffer, 8);
  assert.equal(reading.again, true);
  assert.equal(reading.wait(), undefined);
  assert.equal(await x.f('_CFWriteStreamWrite', output, x.heap.string('abcdef'), 6), 4);
  assert.equal(reading.wait(), input);
  assert.equal(await x.f('_CFWriteStreamCanAcceptBytes', output), 0);
  assert.equal((await x.f('_CFWriteStreamWrite', output, buffer, 1)).wait(), undefined);
  assert.equal(await x.f('_CFReadStreamRead', input, buffer, 3), 3);
  assert.equal(await x.f('_CFWriteStreamWrite', output, x.heap.string('ef'), 2), 2);
  assert.equal(await x.f('_CFReadStreamRead', input, buffer + 3, 5), 3);
  assert.equal(readText(x, buffer, 6), 'abcdef');

  await x.f('_CFReadStreamSetClient', input, ALL, callback, context);
  await x.f('_CFReadStreamScheduleWithRunLoop', input, await x.f('_CFRunLoopGetCurrent'), await x.str(DEFAULT));
  await x.run(0.1, DEFAULT, 1);
  assert.equal(await x.run(0.1, DEFAULT, 1), RunResult.TimedOut);
  await x.f('_CFWriteStreamWrite', output, buffer, 1);
  assert.equal(await x.run(0.1, DEFAULT, 1), RunResult.HandledSource);
  await x.f('_CFReadStreamRead', input, buffer, 8);
  await x.f('_CFWriteStreamClose', output);
  assert.equal(await x.run(0.1, DEFAULT, 1), RunResult.HandledSource);
  assert.deepEqual(events, [Event.Opened, Event.HasBytes, Event.End]);
  assert.equal(await x.f('_CFReadStreamRead', input, buffer, 8), 0);

  await x.f('_CFStreamCreateBoundPair', 0, ends, ends + 4, 4);
  await x.f('_CFWriteStreamOpen', x.read(ends + 4));
  await x.f('_CFReadStreamClose', x.read(ends));
  assert.equal(await x.f('_CFWriteStreamWrite', x.read(ends + 4), buffer, 1) | 0, -1);
});

test('a CF stream calls its client on a dispatch queue', async t => {
  const x = await runLoops(t), {context, events, callback} = client(x);
  const input = await x.f('_CFReadStreamCreateWithBytesNoCopy', 0, x.heap.string('hey'), 3, 0);
  const main = x.dispatch.data.get('__dispatch_main_q');
  await x.f('_CFReadStreamSetClient', input, Event.HasBytes, callback, context);
  await x.f('_CFReadStreamSetDispatchQueue', input, main);
  assert.equal(await x.f('_CFReadStreamCopyDispatchQueue', input), main);
  await x.f('_CFReadStreamOpen', input);
  await x.timer(5);
  await x.run(0.1);
  assert.deepEqual(events, [Event.HasBytes]);
  await x.f('_CFReadStreamSetDispatchQueue', input, 0);
  assert.equal(await x.f('_CFReadStreamCopyDispatchQueue', input), 0);
});

test('an HTTP stream opens, then fails without a network', async t => {
  const x = await runLoops(t), {context, events, callback} = client(x), error = x.heap.zero(8);
  const url = await x.send(x.cls('NSURL'), 'URLWithString:', await x.str('http://a.com/'));
  const request = await x.f('_CFHTTPMessageCreateRequest', 0, await x.str('GET'), url, await x.str('HTTP/1.1'));
  const stream = await x.f('_CFReadStreamCreateForHTTPRequest', 0, request);
  const key = await x.str('kCFStreamPropertyHTTPShouldAutoredirect'), value = await x.number(1);
  assert.equal(await x.f('_CFReadStreamSetProperty', stream, key, value), 1);
  assert.equal(await x.f('_CFReadStreamCopyProperty', stream, key), value);
  await x.f('_CFReadStreamSetClient', stream, ALL, callback, context);
  await x.f('_CFReadStreamScheduleWithRunLoop', stream, await x.f('_CFRunLoopGetCurrent'), await x.str(DEFAULT));
  assert.equal(await x.f('_CFReadStreamOpen', stream), 1);
  await x.run(1, DEFAULT, 1);
  assert.deepEqual(events, [Event.Error]);
  await x.f('_CFReadStreamGetError', error, stream);
  assert.deepEqual([x.read(error), x.read(error + 4)], [1, 51]);
  assert.equal(await x.f('_CFReadStreamGetStatus', stream), Status.Error);
  assert.equal(await x.f('_CFReadStreamHasBytesAvailable', stream), 0);
});
