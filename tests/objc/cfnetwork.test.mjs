import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {runLoops} from './run-loop-fixture.mjs';
import {withFramework} from './framework.mjs';

const DEFAULT = 'kCFRunLoopDefaultMode';
const url = async (x, text) => x.f('_CFURLCreateWithString', 0, await x.str(text), 0);
const request = async (x, address) => x.f('_CFHTTPMessageCreateRequest', 0, await x.str('GET'), await url(x, address), await x.str('HTTP/1.1'));
const response = async (x, status, challenge) => {
  const message = await x.f('_CFHTTPMessageCreateResponse', 0, status, 0, await x.str('HTTP/1.1'));
  await x.f('_CFHTTPMessageSetHeaderFieldValue', message, await x.str(status === 407 ? 'Proxy-Authenticate' : 'WWW-Authenticate'), await x.str(challenge));
  return message;
};
const header = async (x, message, name) => {
  const value = await x.f('_CFHTTPMessageCopyHeaderFieldValue', message, await x.str(name));
  return value && x.text(value);
};
const bytes = (x, data) => x.cpu.read(data.at, data.length);

test('CFHTTPMessage adds credentials for the challenge of a response', async t => {
  const x = await runLoops(t), user = await x.str('Aladdin'), password = await x.str('open sesame'), basic = 'Basic QWxhZGRpbjpvcGVuIHNlc2FtZQ==';
  const first = await request(x, 'http://host/a?b=1');
  assert.equal(await x.f('_CFHTTPMessageAddAuthentication', first, 0, user, password, await x.str('Basic'), 0), 1);
  assert.equal(await header(x, first, 'Authorization'), basic);
  const copy = await x.f('_CFHTTPMessageCreateCopy', 0, first);
  await x.f('_CFHTTPMessageSetHeaderFieldValue', first, await x.str('Authorization'), 0);
  assert.equal(await header(x, copy, 'Authorization'), basic);
  assert.equal(await x.f('_CFHTTPMessageIsRequest', copy), 1);
  assert.equal(await x.f('_CFGetTypeID', copy), await x.f('_CFHTTPMessageGetTypeID'));

  const proxied = await request(x, 'http://host/');
  assert.equal(await x.f('_CFHTTPMessageAddAuthentication', proxied, await response(x, 407, 'Basic realm="p"'), user, password, 0, 1), 1);
  assert.equal(await header(x, proxied, 'Proxy-Authorization'), basic);
  assert.equal(await x.f('_CFHTTPMessageAddAuthentication', proxied, await response(x, 401, 'NTLM'), user, password, 0, 0), 0);

  const digest = await x.f('_CFHTTPAuthenticationCreateFromResponse', 0, await response(x, 401, 'Digest realm="r", nonce="n", qop="auth", domain="/private http://other/x"'));
  const error = x.heap.zero(8), secret = await request(x, 'http://host/private/1');
  assert.equal(await x.f('_CFHTTPAuthenticationAppliesToRequest', digest, secret), 1);
  assert.equal(await x.f('_CFHTTPAuthenticationAppliesToRequest', digest, first), 0);
  assert.equal(await x.f('_CFHTTPMessageApplyCredentials', secret, digest, user, password, error), 1);
  assert.match(await header(x, secret, 'Authorization'), /^Digest username="Aladdin", realm="r", nonce="n", uri="\/private\/1", response="[0-9a-f]{32}", cnonce="[0-9a-f]{16}", nc=00000001, qop="auth"$/);
  await x.f('_CFHTTPMessageApplyCredentials', secret, digest, user, password, error);
  assert.match(await header(x, secret, 'Authorization'), /nc=00000002/);
  assert.equal(await x.f('_CFHTTPMessageApplyCredentials', secret, digest, 0, password, error), 0);
  assert.deepEqual([x.read(error), x.read(error + 4) | 0], [4, -1001]);
});

test('CFHost resolves this device at once and tells a client from the run loop', async t => {
  const x = await runLoops(t), error = x.heap.zero(8), resolved = x.heap.zero(4), seen = [];
  const local = await x.f('_CFHostCreateWithName', 0, await x.str('localhost'));
  assert.equal(await x.f('_CFHostGetAddressing', local, resolved), 0);
  assert.equal(await x.f('_CFHostStartInfoResolution', local, 0, error), 1);
  const address = async host => {
    const data = await x.f('_CFArrayGetValueAtIndex', await x.f('_CFHostGetAddressing', host, resolved), 0);
    return [...bytes(x, {at: await x.f('_CFDataGetBytePtr', data), length: await x.f('_CFDataGetLength', data)})];
  };
  assert.deepEqual(await address(local), [16, 2, 0, 0, 127, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0]);
  const numeric = await x.f('_CFHostCreateWithName', 0, await x.str('10.1.2.3'));
  assert.equal(await x.f('_CFHostStartInfoResolution', numeric, 0, error), 1);
  assert.deepEqual((await address(numeric)).slice(4, 8), [10, 1, 2, 3]);
  const data = await x.f('_CFArrayGetValueAtIndex', await x.f('_CFHostGetAddressing', local, 0), 0);
  const back = await x.f('_CFHostCreateWithAddress', 0, data);
  assert.equal(await x.f('_CFHostGetNames', back, 0), 0);
  assert.equal(await x.f('_CFHostStartInfoResolution', back, 1, error), 1);
  assert.equal(await x.text(await x.f('_CFArrayGetValueAtIndex', await x.f('_CFHostGetNames', back, 0), 0)), 'localhost');

  const remote = await x.f('_CFHostCreateWithName', 0, await x.str('example.com')), context = x.heap.zero(20);
  assert.equal(await x.f('_CFHostStartInfoResolution', remote, 0, error), 0);
  assert.deepEqual([x.read(error), x.read(error + 4)], [1, 65]);
  x.write(context + 4, 0x55);
  const callback = x.guest((host, kind, at, info) => {seen.push([host, kind, x.read(at), x.read(at + 4), info]);});
  assert.equal(await x.f('_CFHostSetClient', remote, callback, context), 1);
  await x.f('_CFHostScheduleWithRunLoop', remote, await x.loop(), await x.str(DEFAULT));
  assert.equal(await x.f('_CFHostStartInfoResolution', remote, 0, error), 1);
  assert.equal(await x.f('_CFHostStartInfoResolution', remote, 0, error), 0, 'one at a time');
  assert.deepEqual(seen, []);
  await x.run(0.05, DEFAULT, 1);
  assert.deepEqual(seen, [[remote, 0, 1, 65, 0x55]]);
  await x.f('_CFHostStartInfoResolution', remote, 2, error);
  await x.f('_CFHostCancelInfoResolution', remote, 2);
  await x.run(0.05, DEFAULT, 1);
  assert.equal(seen.length, 1);
  assert.equal(await x.f('_CFGetTypeID', remote), await x.f('_CFHostGetTypeID'));
});

test('FTP listings become dictionaries, and diagnostics find no connection', async t => {
  const x = await withFramework(await runLoops(t), 'CFNetworkExtras'), out = x.heap.zero(4);
  const line = '-rw-r--r-- 1 me staff 42 Jan  5  2010 a.txt\r\ntotal', at = x.heap.string(line);
  assert.equal(await x.f('_CFFTPCreateParsedResourceListing', 0, at, line.length, out), 45);
  const entry = async key => x.send(x.read(out), 'objectForKey:', await x.str(key));
  assert.equal(await x.text(await entry('kCFFTPResourceName')), 'a.txt');
  assert.equal(await x.send(await entry('kCFFTPResourceSize'), 'intValue'), 42);
  assert.equal(await x.send(await entry('kCFFTPResourceMode'), 'intValue'), 0o644);
  assert.equal(await x.f('_CFFTPCreateParsedResourceListing', 0, at + 45, 5, out), 0);
  const diagnostic = await x.f('_CFNetDiagnosticCreateWithURL', 0, await url(x, 'http://a/'));
  assert.equal(await x.f('_CFNetDiagnosticCopyNetworkStatusPassively', diagnostic, 0) | 0, -66557);

  const seen = [], context = x.heap.zero(20);
  x.write(context + 4, 3);
  const callback = x.guest(async (info, proxies, error) => {seen.push([info, proxies && await x.f('_CFArrayGetCount', proxies), error && await x.send(error, 'code')]);});
  for (const name of ['Script', 'URL']) {
    const source = await x.f(`_CFNetworkExecuteProxyAutoConfiguration${name}`, 0, 0, callback, context);
    await x.f('_CFRunLoopAddSource', await x.loop(), source, await x.str(DEFAULT));
    await x.run(0.05, DEFAULT, 1);
  }
  assert.deepEqual(seen, [[3, 1, 0], [3, 0, 308]]);
});

test('CFSocket has no sockets and FTP streams fail to open', async t => {
  const x = await runLoops(t), pair = x.heap.zero(8);
  assert.equal(await x.f('_CFSocketCreateWithSocketSignature', 0, 0, 0, 0, 0), 0);
  assert.equal(await x.f('_CFSocketSendData', 0, 0, 0, 0, 0) | 0, -1);
  assert.equal(await x.f('_CFSocketGetDefaultNameRegistryPortNumber'), 2454);
  const host = await x.f('_CFHostCreateWithName', 0, await x.str('example.com'));
  await x.f('_CFStreamCreatePairWithSocketToCFHost', 0, host, 80, pair, pair + 4);
  assert.equal(await x.f('_CFGetTypeID', x.read(pair)), await x.f('_CFReadStreamGetTypeID'));
  assert.equal(await x.f('_CFGetTypeID', x.read(pair + 4)), await x.f('_CFWriteStreamGetTypeID'));
  assert.ok(await x.f('_CFWriteStreamCreateWithFTPURL', 0, await url(x, 'ftp://a/b')));
});
