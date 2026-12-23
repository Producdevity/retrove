import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {serviceApp, Guest} from './service-app.mjs';
import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';

const Guests = {CanInit: 0x8010, Canonical: 0x8020, Start: 0x8030, Stop: 0x8040};
const Client = {
  response: 'URLProtocol:didReceiveResponse:cacheStoragePolicy:',
  data: 'URLProtocol:didLoadData:',
  finish: 'URLProtocolDidFinishLoading:',
  fail: 'URLProtocol:didFailWithError:',
  redirect: 'URLProtocol:wasRedirectedToRequest:redirectResponse:',
  challenge: 'URLProtocol:didReceiveAuthenticationChallenge:',
};
const Connection = {
  redirect: 'connection:willSendRequest:redirectResponse:',
  response: 'connection:didReceiveResponse:',
  data: 'connection:didReceiveData:',
  finish: 'connectionDidFinishLoading:',
  fail: 'connection:didFailWithError:',
};

/** An app with a protocol class that takes game:// URLs and runs `load` when told to start. */
async function setup(t, load, selectors = [], options = {}) {
  const x = await serviceApp(t, selectors, options);
  const cls = x.instance('GameProtocol', [['startLoading', Guests.Start], ['stopLoading', Guests.Stop]],
    [['canInitWithRequest:', Guests.CanInit], ['canonicalRequestForRequest:', Guests.Canonical]], x.cls('NSURLProtocol'));
  x.install({'__objc_classlist': [cls]});
  const address = async request => x.text(await x.send(await x.send(request, 'URL'), 'absoluteString'));
  const request = async text => x.send(x.cls('NSURLRequest'), 'requestWithURL:', await x.send(x.cls('NSURL'), 'URLWithString:', await x.str(text)));
  const client = {};
  for (const [name, selector] of Object.entries(Client))
    client[name] = async (self, ...args) => x.send(await x.send(self, 'client'), selector, self, ...args);
  const response = async (self, status = 200) => x.make('NSHTTPURLResponse', 'initWithURL:statusCode:HTTPVersion:headerFields:', await x.send(await x.send(self, 'request'), 'URL'), status, await x.str('HTTP/1.1'), 0);
  const data = text => x.send(x.cls('NSData'), 'dataWithBytes:length:', x.heap.string(text), text.length);
  const contents = async pointer => String.fromCharCode(...x.cpu.read(await x.send(pointer, 'bytes'), await x.send(pointer, 'length')));
  const app = {...x, address, request, client, response, data, contents, protocol: cls};
  x.hooks.set(Guests.CanInit, async args => Number((await address(args[2])).startsWith('game://')));
  x.hooks.set(Guests.Canonical, args => args[2]);
  x.hooks.set(Guests.Start, args => load(app, args[0]));
  app.count = pc => x.calls.filter(([at]) => at === pc).length;
  return app;
}
const register = x => x.send(x.cls('NSURLProtocol'), 'registerClass:', x.protocol);
const answer = async (x, self) => {
  await x.client.response(self, await x.response(self), 0);
  await x.client.data(self, await x.data('hello '));
  await x.client.data(self, await x.data('world'));
  await x.client.finish(self);
};

test('registration takes only subclasses and an unregistered class handles nothing', async t => {
  const x = await setup(t, answer), URLProtocol = x.cls('NSURLProtocol');
  const request = await x.request('game://level/1');
  assert.equal(await x.send(URLProtocol, 'registerClass:', x.cls('NSString')), 0);
  assert.equal(await x.send(x.cls('NSURLConnection'), 'canHandleRequest:', request), 0);
  assert.equal(await register(x), 1);
  assert.equal(await x.send(x.cls('NSURLConnection'), 'canHandleRequest:', request), 1);
  await x.send(URLProtocol, 'unregisterClass:', x.protocol);
  assert.equal(await x.send(x.cls('NSURLConnection'), 'canHandleRequest:', request), 0);
  await assert.rejects(x.send(URLProtocol, 'canInitWithRequest:', request));
  assert.equal(await x.send(URLProtocol, 'requestIsCacheEquivalent:toRequest:', request, await x.request('game://level/1')), 1);
  assert.equal(await x.send(URLProtocol, 'requestIsCacheEquivalent:toRequest:', request, await x.request('game://level/2')), 0);
});

test('properties belong to one request and its copies carry them with the other fields', async t => {
  const x = await fixture(t), v = guestValues(x), URLProtocol = x.cls('NSURLProtocol');
  const url = await x.send(x.cls('NSURL'), 'URLWithString:', await v.str('http://example.invalid/'));
  const request = await x.send(x.cls('NSMutableURLRequest'), 'requestWithURL:', url);
  const key = await v.str('Handled'), value = await v.str('yes'), field = await v.str('X-Game');
  await x.send(request, 'setValue:forHTTPHeaderField:', value, field);
  await x.send(request, 'setHTTPMethod:', await v.str('POST'));
  await x.send(URLProtocol, 'setProperty:forKey:inRequest:', value, key, request);
  const copy = await x.send(request, 'mutableCopy'), fixed = await x.send(request, 'copy');
  await x.send(URLProtocol, 'removePropertyForKey:inRequest:', key, request);
  await x.send(copy, 'setHTTPMethod:', await v.str('PUT'));
  assert.equal(await x.send(URLProtocol, 'propertyForKey:inRequest:', key, request), 0);
  for (const [made, method] of [[copy, 'PUT'], [fixed, 'POST']]) {
    assert.equal(await x.send(URLProtocol, 'propertyForKey:inRequest:', key, made), value);
    assert.equal(await x.send(made, 'URL'), url);
    assert.equal(await v.text(await x.send(made, 'HTTPMethod')), method);
    assert.equal(await v.text(await x.send(made, 'valueForHTTPHeaderField:', field)), 'yes');
  }
  assert.equal(await v.text(await x.send(request, 'HTTPMethod')), 'POST');
  assert.equal(await x.send(fixed, 'copy'), fixed);
});

test('a connection receives what the protocol reports, however late it reports it', async t => {
  let protocol = 0;
  const x = await setup(t, async (app, self) => { protocol = await app.send(self, 'retain'); }, Object.values(Connection));
  await register(x);
  const request = await x.request('game://level/1');
  await x.send(x.cls('NSURLConnection'), 'connectionWithRequest:delegate:', request, x.state.observer);
  await x.turn();
  assert.notEqual(protocol, 0);
  assert.equal(await x.address(await x.send(protocol, 'request')), 'game://level/1');
  assert.equal(x.count(Guests.Stop), 0);
  const seen = [];
  Object.keys(Connection).forEach((name, index) => x.hooks.set(x.selectorFor(index), async args => {
    seen.push(name === 'data' ? await x.contents(args[3]) : name);
  }));
  await answer(x, protocol);
  await x.turn();
  assert.deepEqual(seen, ['response', 'hello ', 'world', 'finish']);
  assert.equal(x.count(Guests.Stop), 1);
  await x.client.finish(protocol);
  await x.turn();
  assert.equal(seen.length, 4);
});

test('the delegate decides whether a connection follows a redirect', async t => {
  const x = await setup(t, async (app, self) => {
    if (await app.address(await app.send(self, 'request')) !== 'game://old') return answer(app, self);
    await app.client.redirect(self, await app.request('game://new'), await app.response(self, 302));
    await app.client.fail(self, await app.send(app.cls('NSError'), 'errorWithDomain:code:userInfo:', await app.str('Moved'), 1, 0));
  }, Object.values(Connection));
  await register(x);
  const seen = [];
  let follow = true;
  x.hooks.set(x.selectorFor(0), async args => { seen.push(await x.address(args[3])); return follow ? args[3] : 0; });
  x.hooks.set(x.selectorFor(1), async args => { seen.push(await x.send(args[3], 'statusCode')); });
  x.hooks.set(x.selectorFor(3), () => { seen.push('finish'); });
  x.hooks.set(x.selectorFor(4), () => { seen.push('fail'); });
  const request = await x.request('game://old');
  await x.send(x.cls('NSURLConnection'), 'connectionWithRequest:delegate:', request, x.state.observer);
  await x.turn();
  assert.deepEqual(seen, ['game://new', 200, 'finish']);
  seen.length = 0; follow = false;
  await x.send(x.cls('NSURLConnection'), 'connectionWithRequest:delegate:', request, x.state.observer);
  await x.turn();
  assert.deepEqual(seen, ['game://new', 302, 'finish']);
  assert.equal(x.count(Guests.Stop), 3);
});

test('synchronous and asynchronous requests get the whole body the protocol loaded', async t => {
  const x = await setup(t, answer), Class = x.cls('NSURLConnection'), out = x.heap.zero(8);
  await register(x);
  const request = await x.request('game://level/1');
  const body = await x.send(Class, 'sendSynchronousRequest:returningResponse:error:', request, out, out + 4);
  assert.equal(await x.contents(body), 'hello world');
  assert.equal(await x.send(x.read(out), 'statusCode'), 200);
  assert.equal(x.read(out + 4), 0);
  const done = x.block();
  await x.send(Class, 'sendAsynchronousRequest:queue:completionHandler:', request, await x.send(x.cls('NSOperationQueue'), 'mainQueue'), done.pointer);
  x.hooks.set(Guest.Block, async args => { done.seen.push(await x.send(args[1], 'statusCode'), await x.contents(args[2]), args[3]); });
  await x.turn();
  assert.deepEqual(done.seen, [200, 'hello world', 0]);
  assert.equal(x.count(Guests.Stop), 2);
});

test('sessions use the protocol classes of their configuration, the shared one the registered', async t => {
  const x = await setup(t, answer), Session = x.cls('NSURLSession');
  const seen = [];
  x.hooks.set(Guest.Block, async args => { seen.push(args[3] ? await x.send(args[3], 'code') : await x.contents(args[1])); });
  const run = async session => {
    const task = await x.send(session, 'dataTaskWithRequest:completionHandler:', await x.request('game://level/1'), x.block().pointer);
    await x.send(task, 'resume');
    await x.turn();
  };
  const configuration = await x.send(x.cls('NSURLSessionConfiguration'), 'defaultSessionConfiguration');
  await register(x);
  await run(await x.send(Session, 'sessionWithConfiguration:', configuration));
  await run(await x.send(Session, 'sharedSession'));
  await x.send(configuration, 'setProtocolClasses:', await x.array([x.protocol]));
  await x.send(x.cls('NSURLProtocol'), 'unregisterClass:', x.protocol);
  await run(await x.send(Session, 'sessionWithConfiguration:', configuration));
  await run(await x.send(Session, 'sharedSession'));
  assert.deepEqual(seen, [-1002, 'hello world', 'hello world', -1002]);
});

test('cancelling a session task stops its protocol and an upload hands it the payload', async t => {
  const bodies = [];
  const x = await setup(t, async (app, self) => {
    const body = await app.send(await app.send(self, 'request'), 'HTTPBody');
    bodies.push(body ? await app.contents(body) : '');
  });
  await register(x);
  const session = await x.send(x.cls('NSURLSession'), 'sharedSession'), seen = [];
  x.hooks.set(Guest.Block, async args => { seen.push(await x.send(args[3], 'code')); });
  const task = await x.send(session, 'uploadTaskWithRequest:fromData:completionHandler:', await x.request('game://score'), await x.data('42'), x.block().pointer);
  await x.send(task, 'resume');
  await x.turn();
  assert.deepEqual([bodies, seen, x.count(Guests.Stop)], [['42'], [], 0]);
  await x.send(task, 'cancel');
  await x.turn();
  assert.deepEqual([seen, x.count(Guests.Stop)], [[-999], 1]);
});

test('a synchronous request waits for a protocol that answers later and gives up at its timeout', async t => {
  let protocol = 0;
  const x = await setup(t, (_, self) => { protocol = self; }), Class = x.cls('NSURLConnection'), out = x.heap.zero(8);
  await register(x);
  const waiting = await x.send(Class, 'sendSynchronousRequest:returningResponse:error:', await x.request('game://slow'), out, out + 4);
  assert.equal(waiting.wait(), undefined);
  await answer(x, protocol);
  assert.equal(await x.contents(waiting.wait()), 'hello world');
  assert.equal(await x.send(x.read(out), 'statusCode'), 200);
  const never = await x.send(x.cls('NSMutableURLRequest'), 'requestWithURL:', await x.send(await x.request('game://never'), 'URL'));
  const seconds = new Uint32Array(Float64Array.of(-1).buffer);
  await x.send(never, 'setTimeoutInterval:', ...seconds);
  const expired = await x.send(Class, 'sendSynchronousRequest:returningResponse:error:', never, out, out + 4);
  assert.equal(expired.wait(), 0);
  assert.equal(await x.send(x.read(out + 4), 'code'), -1001);
});

test('a session delegate answers a challenge and nobody else continues without a credential', async t => {
  const Sender = {Use: 0x8110, Continue: 0x8120}, Delegate = 'URLSession:task:didReceiveChallenge:completionHandler:';
  const gates = [];
  const x = await setup(t, async (app, self) => {
    const challenge = await app.make('NSURLAuthenticationChallenge', 'initWithProtectionSpace:proposedCredential:previousFailureCount:failureResponse:error:sender:', 0, 0, 0, 0, 0, sender);
    await app.client.challenge(self, challenge);
  }, [Delegate], {hostGate: (_, fn) => { gates.push(fn); return 0x7100 + gates.length * 4; }});
  const cls = x.instance('Sender', [['useCredential:forAuthenticationChallenge:', Sender.Use], ['continueWithoutCredentialForAuthenticationChallenge:', Sender.Continue]]);
  x.install({'__objc_classlist': [cls]});
  const sender = await x.send(cls, 'new');
  await register(x);
  const request = await x.request('game://private');
  const credential = await x.send(x.cls('NSURLCredential'), 'credentialWithUser:password:persistence:', await x.str('a'), await x.str('b'), 0);
  x.hooks.set(x.selectorFor(0), args => { x.answer = args[5]; });
  const configuration = await x.send(x.cls('NSURLSessionConfiguration'), 'defaultSessionConfiguration');
  await x.send(configuration, 'setProtocolClasses:', await x.array([x.protocol]));
  const session = await x.send(x.cls('NSURLSession'), 'sessionWithConfiguration:delegate:delegateQueue:', configuration, x.state.observer, 0);
  await x.send(await x.send(session, 'dataTaskWithRequest:', request), 'resume');
  await x.turn();
  assert.deepEqual([x.count(Sender.Use), x.count(Sender.Continue)], [0, 0]);
  await gates[(x.read(x.answer + 12) - 0x7104) / 4](index => [x.answer, 0, credential][index]);
  assert.deepEqual([x.count(Sender.Use), x.count(Sender.Continue)], [1, 0]);
  await x.send(x.cls('NSURLConnection'), 'connectionWithRequest:delegate:', request, 0);
  await x.turn();
  assert.deepEqual([x.count(Sender.Use), x.count(Sender.Continue)], [1, 1]);
});

test('a streamed upload waits for the stream its delegate opens', async t => {
  const gates = [], streams = [], Delegate = 'URLSession:task:needNewBodyStream:';
  const x = await setup(t, async (app, self) => {
    streams.push(await app.send(await app.send(self, 'request'), 'HTTPBodyStream'));
  }, [Delegate], {hostGate: (_, fn) => { gates.push(fn); return 0x7100 + gates.length * 4; }});
  await register(x);
  x.hooks.set(x.selectorFor(0), args => { x.asked = args.slice(2, 5); });
  const configuration = await x.send(x.cls('NSURLSessionConfiguration'), 'defaultSessionConfiguration');
  await x.send(configuration, 'setProtocolClasses:', await x.array([x.protocol]));
  const session = await x.send(x.cls('NSURLSession'), 'sessionWithConfiguration:delegate:delegateQueue:', configuration, x.state.observer, 0);
  const task = await x.send(session, 'uploadTaskWithStreamedRequest:', await x.request('game://score'));
  assert.equal(x.read(task), x.cls('NSURLSessionUploadTask'));
  await x.send(task, 'resume');
  await x.turn();
  assert.deepEqual([x.asked.slice(0, 2), streams], [[session, task], []]);
  const block = x.asked[2], stream = await x.send(x.cls('NSInputStream'), 'inputStreamWithData:', await x.data('42'));
  await gates[(x.read(block + 12) - 0x7104) / 4](index => [block, stream][index]);
  assert.deepEqual(streams, [stream]);
});

test('a connection cancelled while its protocol starts to load calls nothing back', async t => {
  let connection;
  const x = await setup(t, async (app, self) => { await answer(app, self); await app.send(connection, 'cancel'); }, [Connection.response, Connection.data, Connection.finish]);
  await register(x);
  connection = await x.make('NSURLConnection', 'initWithRequest:delegate:startImmediately:', await x.request('game://level/1'), x.state.observer, 0);
  await x.send(connection, 'start');
  await x.turn();
  assert.equal(x.count(Guests.Start), 1);
  assert.deepEqual([0, 1, 2].map(index => x.count(x.selectorFor(index))), [0, 0, 0]);
});
