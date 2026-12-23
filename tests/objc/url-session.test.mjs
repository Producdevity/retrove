import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {serviceApp, Guest} from './service-app.mjs';
import {write32} from '../../src/runtime/memory/guest-memory.ts';
import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';

const Task = {Running: 0, Suspended: 1, Canceling: 2, Completed: 3};
const Selector = {
  response: 'URLSession:dataTask:didReceiveResponse:completionHandler:',
  data: 'URLSession:dataTask:didReceiveData:',
  written: 'URLSession:downloadTask:didWriteData:totalBytesWritten:totalBytesExpectedToWrite:',
  finished: 'URLSession:downloadTask:didFinishDownloadingToURL:',
  completed: 'URLSession:task:didCompleteWithError:',
  invalid: 'URLSession:didBecomeInvalidWithError:',
};
const BYTES = Uint8Array.of(1, 2, 3, 255);

function platform(gates) {
  return (cpu, heap) => {
    let position = 0;
    const errno = heap.zero(4);
    return {
      hostGate: (_, fn) => { gates.push(fn); return 0x7100 + gates.length * 4; },
      threads: {funcs: {_pthread_self: () => 2}, wakesAt: () => Infinity, idle: work => work},
      sys: {funcs: {___error: () => errno, _stat: () => -1, _open: () => { position = 0; return 42; },
        _fstat: a => { write32(cpu, a(1) + 60, BYTES.length); return 0; },
        _read: a => { const chunk = BYTES.subarray(position, position + a(2)); position += chunk.length; cpu.write(a(1), chunk); return chunk.length; },
        _close: () => 0, _write: a => a(2), _rename: () => 0, _unlink: () => 0}},
    };
  };
}
async function setup(t, selectors = []) {
  const gates = [];
  const x = await serviceApp(t, selectors, platform(gates));
  const url = async text => x.send(x.cls('NSURL'), 'URLWithString:', await x.str(text));
  const fileUrl = async () => x.send(x.cls('NSURL'), 'fileURLWithPath:', await x.str('/Documents/sample'));
  const configuration = () => x.send(x.cls('NSURLSessionConfiguration'), 'defaultSessionConfiguration');
  const session = async (delegate = 0) => x.send(x.cls('NSURLSession'), 'sessionWithConfiguration:delegate:delegateQueue:', await configuration(), delegate, 0);
  const names = () => x.calls.map(([pc]) => pc);
  const errorCode = async p => p ? x.send(p, 'code') : 0;
  return {...x, gates, url, fileUrl, configuration, session, names, errorCode};
}

test('configurations default to the iOS values and store what the app sets', async t => {
  const x = await fixture(t), v = guestValues(x);
  const standard = await x.send(x.cls('NSURLSessionConfiguration'), 'defaultSessionConfiguration');
  assert.equal(await x.send(standard, 'identifier'), 0);
  assert.equal(await x.send(standard, 'allowsCellularAccess'), 1);
  assert.equal(await x.send(standard, 'HTTPMaximumConnectionsPerHost'), 4);
  assert.equal(await x.send(standard, 'HTTPShouldSetCookies'), 1);
  assert.equal(await x.send(standard, 'HTTPCookieAcceptPolicy'), 2);
  assert.notEqual(await x.send(standard, 'HTTPCookieStorage'), 0);
  const headers = await x.send(x.cls('NSDictionary'), 'dictionaryWithObject:forKey:', await v.str('1'), await v.str('X-Test'));
  await x.send(standard, 'setHTTPAdditionalHeaders:', headers);
  await x.send(standard, 'setAllowsCellularAccess:', 0);
  await x.send(standard, 'setDiscretionary:', 1);
  await x.send(standard, 'setHTTPCookieStorage:', 0);
  await x.send(standard, 'setRequestCachePolicy:', 4);
  const copy = await x.send(standard, 'copy');
  assert.equal(await x.send(copy, 'HTTPAdditionalHeaders'), headers);
  assert.equal(await x.send(copy, 'allowsCellularAccess'), 0);
  assert.equal(await x.send(copy, 'isDiscretionary'), 1);
  assert.equal(await x.send(copy, 'HTTPCookieStorage'), 0);
  assert.equal(await x.send(copy, 'requestCachePolicy'), 4);
  assert.equal(new BigInt64Array(x.cpu.read(x.objc.resolveData('_NSURLSessionTransferSizeUnknown'), 8).slice().buffer)[0], -1n);
  const ephemeral = await x.send(x.cls('NSURLSessionConfiguration'), 'ephemeralSessionConfiguration');
  assert.equal(await x.send(ephemeral, 'HTTPCookieStorage'), 0);
  const background = await x.send(x.cls('NSURLSessionConfiguration'), 'backgroundSessionConfiguration:', await v.str('com.test.bg'));
  assert.equal(await v.text(await x.send(background, 'identifier')), 'com.test.bg');
  await assert.rejects(x.send(x.cls('NSURLSessionConfiguration'), 'backgroundSessionConfiguration:', 0));
});

test('a data task with a completion handler is suspended, runs once resumed and reports the file it loaded', async t => {
  const x = await setup(t), session = await x.session(), done = x.block();
  const task = await x.send(session, 'dataTaskWithURL:completionHandler:', await x.fileUrl(), done.pointer);
  assert.equal(await x.send(task, 'state'), Task.Suspended);
  assert.equal(await x.send(task, 'taskIdentifier'), 1);
  assert.equal(await x.send(task, 'countOfBytesReceived'), 0n);
  await x.send(task, 'resume');
  assert.equal(await x.send(task, 'state'), Task.Running);
  await x.turn();
  assert.equal(x.names().filter(pc => pc === Guest.Block).length, 1);
  const [, [block, data, response, error]] = x.calls.find(([pc]) => pc === Guest.Block);
  assert.equal(block, done.pointer);
  assert.equal(error, 0);
  assert.deepEqual([...x.cpu.read(await x.send(data, 'bytes'), await x.send(data, 'length'))], [1, 2, 3, 255]);
  assert.equal(await x.send(task, 'response'), response);
  assert.equal(await x.send(task, 'state'), Task.Completed);
  assert.equal(await x.send(task, 'countOfBytesReceived'), 4n);
  const second = await x.send(session, 'dataTaskWithURL:completionHandler:', await x.fileUrl(), done.pointer);
  assert.equal(await x.send(second, 'taskIdentifier'), 2);
});

test('a session copies a completion block before the call returns', async t => {
  const x = await setup(t), session = await x.session(), copies = [], HEAP = x.block().pointer;
  x.objc.setDispatch({copy: async block => { copies.push(block); return HEAP; }, release: async () => {}, pollMain: async () => {}});
  const stack = x.block().pointer;
  await x.send(session, 'getTasksWithCompletionHandler:', stack);
  assert.deepEqual(copies, [stack]);
  x.write(stack + 12, 0);
  await x.turn();
  assert.equal(x.calls.find(([pc]) => pc === Guest.Block)[1][0], HEAP);
});

test('network and unsupported URLs fail with real NSURLErrorDomain errors', async t => {
  const x = await setup(t), session = await x.session();
  for (const [address, code] of [['https://example.invalid/data', -1009], ['ftp://example.invalid/data', -1002]]) {
    x.calls.length = 0;
    const done = x.block();
    const task = await x.send(session, 'dataTaskWithURL:completionHandler:', await x.url(address), done.pointer);
    await x.send(task, 'resume');
    await x.turn();
    const [, [, data, response, error]] = x.calls.find(([pc]) => pc === Guest.Block);
    assert.deepEqual([data, response], [0, 0]);
    assert.equal(await x.send(error, 'code'), code, address);
    assert.equal(await x.text(await x.send(error, 'domain')), 'NSURLErrorDomain');
    assert.equal(await x.send(task, 'error'), error);
  }
});

test('a suspended task waits and cancelling reports NSURLErrorCancelled', async t => {
  const x = await setup(t), session = await x.session();
  const suspended = x.block(), cancelled = x.block();
  const waiting = await x.send(session, 'dataTaskWithURL:completionHandler:', await x.fileUrl(), suspended.pointer);
  await x.send(waiting, 'resume'); await x.send(waiting, 'suspend');
  assert.equal(await x.send(waiting, 'state'), Task.Suspended);
  await x.turn();
  assert.equal(x.names().length, 0);
  await x.send(waiting, 'resume');
  await x.turn();
  assert.equal(x.names().length, 1);
  x.calls.length = 0;
  const task = await x.send(session, 'dataTaskWithURL:completionHandler:', await x.fileUrl(), cancelled.pointer);
  await x.send(task, 'cancel');
  assert.equal(await x.send(task, 'state'), Task.Canceling);
  await x.turn();
  const [, [, , , error]] = x.calls.find(([pc]) => pc === Guest.Block);
  assert.equal(await x.send(error, 'code'), -999);
  assert.equal(await x.send(task, 'state'), Task.Completed);
});

test('delegate callbacks arrive in order and the response waits for its completion handler', async t => {
  const x = await setup(t, Object.values(Selector));
  const session = await x.session(x.state.observer);
  const task = await x.send(session, 'dataTaskWithURL:', await x.fileUrl());
  await x.send(task, 'resume');
  await x.turn();
  assert.deepEqual(x.names(), [x.selectorFor(0)]);
  const [, [self, command, owner, owning, response, block]] = x.calls[0];
  assert.deepEqual([self, command, owner, owning], [x.state.observer, x.sel(Selector.response), session, task]);
  assert.equal(response, await x.send(task, 'response'));
  assert.equal(await x.send(task, 'countOfBytesExpectedToReceive'), 4n);
  await x.turn();
  assert.equal(x.names().length, 1, 'nothing else until the delegate answers');
  x.gates[0](i => [block, 1][i]);
  await x.turn();
  assert.deepEqual(x.names(), [x.selectorFor(0), x.selectorFor(1), x.selectorFor(4)]);
  const completed = x.calls[2][1];
  assert.deepEqual(completed.slice(2, 5), [session, task, 0]);
  assert.equal(await x.send(task, 'state'), Task.Completed);
});

test('a delegate that cancels the response ends the task with NSURLErrorCancelled and sees no data', async t => {
  const x = await setup(t, [Selector.response, Selector.data, Selector.completed]);
  const session = await x.session(x.state.observer);
  const task = await x.send(session, 'dataTaskWithURL:', await x.fileUrl());
  await x.send(task, 'resume');
  await x.turn();
  const block = x.calls[0][1][5];
  x.gates[0](i => [block, 0][i]);
  await x.turn();
  assert.deepEqual(x.names(), [x.selectorFor(0), x.selectorFor(2)]);
  assert.equal(await x.errorCode(x.calls[1][1][4]), -999);
});

test('download tasks report progress, hand over a temporary file and complete', async t => {
  const x = await setup(t, [Selector.written, Selector.finished, Selector.completed]);
  const session = await x.session(x.state.observer);
  const task = await x.send(session, 'downloadTaskWithURL:', await x.fileUrl());
  await x.send(task, 'resume');
  await x.turn();
  assert.deepEqual(x.names(), [x.selectorFor(0), x.selectorFor(1), x.selectorFor(2)]);
  const [, written] = x.calls[0];
  assert.deepEqual(written.slice(4, 10), [4, 0, 4, 0, 4, 0]);
  assert.equal(await x.send(task, 'countOfBytesReceived'), 4n);
});

test('invalidating a session tells the delegate and refuses new tasks', async t => {
  const x = await setup(t, [Selector.invalid]);
  const session = await x.session(x.state.observer);
  await x.send(session, 'invalidateAndCancel');
  await x.turn();
  assert.deepEqual(x.names(), [x.selectorFor(0)]);
  assert.equal(x.calls[0][1][2], session);
  assert.equal(x.calls[0][1][3], 0);
  await assert.rejects(x.send(session, 'dataTaskWithURL:', await x.fileUrl()));
});

test('background sessions only accept delegate-driven transfer tasks and uploads cannot leave the browser', async t => {
  const x = await setup(t), v = guestValues(x);
  const config = await x.send(x.cls('NSURLSessionConfiguration'), 'backgroundSessionConfiguration:', await v.str('bg'));
  const session = await x.send(x.cls('NSURLSession'), 'sessionWithConfiguration:delegate:delegateQueue:', config, 0, 0);
  const done = x.block();
  await assert.rejects(x.send(session, 'downloadTaskWithURL:completionHandler:', await x.fileUrl(), done.pointer));
  await assert.rejects(x.send(session, 'dataTaskWithURL:', await x.fileUrl()));
  const normal = await x.session();
  const data = await x.send(x.cls('NSData'), 'dataWithBytes:length:', x.heap.string('abc'), 3);
  const request = await x.send(x.cls('NSURLRequest'), 'requestWithURL:', await x.url('https://example.invalid/up'));
  const upload = await x.send(normal, 'uploadTaskWithRequest:fromData:completionHandler:', request, data, done.pointer);
  assert.equal(await x.send(upload, 'countOfBytesExpectedToSend'), 3n);
  await x.send(upload, 'resume');
  await x.turn();
  assert.equal(await x.errorCode(x.calls[0][1][3]), -1009);
});

test('download tasks made from resume data fail as undecodable', async t => {
  const x = await setup(t), session = await x.session(), done = x.block();
  const data = await x.send(x.cls('NSData'), 'dataWithBytes:length:', x.heap.string('resume'), 6);
  await assert.rejects(x.send(session, 'downloadTaskWithResumeData:', 0), /resumeData is nil/);
  const task = await x.send(session, 'downloadTaskWithResumeData:completionHandler:', data, done.pointer);
  assert.equal(await x.send(task, 'originalRequest'), 0);
  await x.send(task, 'resume');
  await x.turn();
  const [, [, location, response, error]] = x.calls.find(([pc]) => pc === Guest.Block);
  assert.deepEqual([location, response], [0, 0]);
  assert.equal(await x.send(error, 'code'), -1015);
});
