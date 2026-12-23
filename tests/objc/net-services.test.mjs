import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';
import {doubleWords} from '../../src/runtime/ios/abi/scalars.ts';

const CALLOUT = 0x42000000, RETAIN = 0x42000010, RELEASE = 0x42000020, INFO = 0x1234;
const NET_SERVICES = 10, NO_DAEMON = -65563, IN_PROGRESS = -72003, INVALID = -72006;
const TXT_TYPE = 1;

async function setup(t) {
  const callouts = [], others = [], hooks = new Map();
  let x;
  x = await fixture(t, (pc, args) => {
    if (pc === CALLOUT) callouts.push({args: [...args], domain: x.read(args[args.length - 2]), code: x.read(args[args.length - 2] + 4) | 0});
    else others.push([pc, ...args]);
    const hook = hooks.get(pc);
    if (hook) return Promise.resolve(hook(...args)).then(() => pc === RETAIN ? args[0] : 0);
    return pc === RETAIN ? args[0] : 0;
  });
  const v = guestValues(x), error = x.heap.zero(8), context = x.heap.zero(20);
  x.write(context + 4, INFO); x.write(context + 8, RETAIN); x.write(context + 12, RELEASE);
  const mode = await v.str('kCFRunLoopDefaultMode'), loop = await x.f('_CFRunLoopGetCurrent');
  const run = () => x.f('_CFRunLoopRunInMode', mode, ...doubleWords(0.05), 0);
  const failure = () => [x.read(error), x.read(error + 4) | 0];
  const service = async (port = 8080) => x.f('_CFNetServiceCreate', 0, await v.str('local.'), await v.str('_game._tcp'), await v.str('Host'), port);
  return {...x, ...v, callouts, others, hooks, error, context, mode, loop, run, failure, service};
}

test('a service returns the fields it was created with and nothing that needs the network', async t => {
  const x = await setup(t), service = await x.service();
  assert.equal(await x.text(x.f('_CFNetServiceGetDomain', service)), 'local.');
  assert.equal(await x.text(x.f('_CFNetServiceGetType', service)), '_game._tcp');
  assert.equal(await x.text(x.f('_CFNetServiceGetName', service)), 'Host');
  assert.equal(x.f('_CFNetServiceGetPortNumber', service), 8080);
  assert.equal(x.f('_CFNetServiceGetTargetHost', service), 0);
  assert.equal(x.f('_CFNetServiceGetAddressing', service), 0);
  assert.equal(x.f('_CFNetServiceGetTXTData', service), 0);
  assert.equal(x.f('_CFNetServiceGetPortNumber', await x.service(0)) | 0, -1);
  assert.equal(x.f('_CFNetServiceCreate', 0, 0, await x.str('_a._tcp'), await x.str('n'), 1), 0);
  const copy = x.f('_CFNetServiceCreateCopy', 0, service);
  assert.notEqual(copy, service);
  assert.equal(await x.text(x.f('_CFNetServiceGetName', copy)), 'Host');
  assert.equal(x.f('_CFNetServiceGetPortNumber', copy), 8080);
});

test('TXT data is stored as given and the dictionary helpers encode and decode DNS-SD records', async t => {
  const x = await setup(t), service = await x.service();
  const dictionary = await x.send(x.cls('NSMutableDictionary'), 'dictionary');
  await x.send(dictionary, 'setObject:forKey:', await x.str('1.2'), await x.str('version'));
  await x.send(dictionary, 'setObject:forKey:', await x.send(await x.str('abc'), 'dataUsingEncoding:', 4), await x.str('blob'));
  const record = await x.f('_CFNetServiceCreateTXTDataWithDictionary', 0, dictionary);
  const bytes = x.bytes(await x.send(record, 'bytes'), await x.send(record, 'length'));
  const entries = [];
  for (let at = 0; at < bytes.length; at += bytes[at] + 1) entries.push(new TextDecoder().decode(bytes.slice(at + 1, at + 1 + bytes[at])));
  assert.deepEqual(entries.toSorted(), ['blob=abc', 'version=1.2']);
  assert.equal(x.f('_CFNetServiceSetTXTData', service, record), 1);
  const stored = x.f('_CFNetServiceGetTXTData', service);
  assert.notEqual(stored, 0);
  assert.equal(await x.send(stored, 'length'), bytes.length);
  const parsed = await x.f('_CFNetServiceCreateDictionaryWithTXTData', 0, record);
  assert.equal(await x.send(parsed, 'count'), 2);
  const blob = await x.send(parsed, 'objectForKey:', await x.str('blob'));
  assert.equal(await x.send(blob, 'length'), 3);
  assert.equal(await x.f('_CFNetServiceCreateTXTDataWithDictionary', 0, await x.send(x.cls('NSDictionary'), 'dictionaryWithObject:forKey:', await x.number(1), await x.str('n'))), 0);
  assert.equal(x.f('_CFNetServiceSetTXTData', service, 0), 0);
});

test('synchronous register and resolve fail with the NetServices error', async t => {
  const x = await setup(t), service = await x.service();
  assert.equal(await x.f('_CFNetServiceRegisterWithOptions', service, 0, x.error), 0);
  assert.deepEqual(x.failure(), [NET_SERVICES, NO_DAEMON]);
  x.write(x.error, 0); x.write(x.error + 4, 0);
  assert.equal(await x.f('_CFNetServiceResolveWithTimeout', service, ...doubleWords(5), x.error), 0);
  assert.deepEqual(x.failure(), [NET_SERVICES, NO_DAEMON]);
  assert.equal(await x.f('_CFNetServiceRegisterWithOptions', service, 0, 0), 0);
  assert.equal(x.read(x.objc.resolveData('_kCFStreamErrorDomainNetServices')), NET_SERVICES);
});

test('a scheduled client receives the failure through the run loop and info is retained and released', async t => {
  const x = await setup(t), service = await x.service();
  assert.equal(await x.f('_CFNetServiceSetClient', service, CALLOUT, x.context), 1);
  await x.f('_CFNetServiceScheduleWithRunLoop', service, x.loop, x.mode);
  assert.equal(await x.f('_CFNetServiceRegisterWithOptions', service, 0, x.error), 1);
  assert.equal(x.callouts.length, 0);
  assert.equal(await x.f('_CFNetServiceResolveWithTimeout', service, ...doubleWords(0), x.error), 0);
  assert.deepEqual(x.failure(), [NET_SERVICES, IN_PROGRESS]);
  await x.run();
  assert.equal(x.callouts.length, 1);
  const [call] = x.callouts;
  assert.equal(call.args[0], service);
  assert.equal(call.args[2], INFO);
  assert.equal(call.domain, NET_SERVICES);
  assert.equal(call.code, NO_DAEMON);
  await x.run();
  assert.equal(x.callouts.length, 1);
  assert.equal(await x.f('_CFNetServiceRegisterWithOptions', service, 0, x.error), 1);
  x.f('_CFNetServiceCancel', service);
  await x.run();
  assert.equal(x.callouts.length, 1);
  await x.f('_CFNetServiceSetClient', service, 0, 0);
  assert.ok(x.others.some(([pc, arg]) => pc === RELEASE && arg === INFO));
});

test('clients set by two threads at once are each released once', async t => {
  const x = await setup(t), service = await x.service(), SECOND = 0x5678, THIRD = 0x9abc;
  const context = info => { const at = x.heap.zero(20); [0, info, RETAIN, RELEASE].forEach((word, index) => x.write(at + index * 4, word)); return at; };
  await x.f('_CFNetServiceSetClient', service, CALLOUT, x.context);
  // The app's release function of the first client waits while another thread sets the third.
  x.hooks.set(RELEASE, async info => { if (info === INFO) await x.f('_CFNetServiceSetClient', service, CALLOUT, context(THIRD)); });
  await x.f('_CFNetServiceSetClient', service, CALLOUT, context(SECOND));
  const released = () => x.others.filter(([pc]) => pc === RELEASE).map(([, info]) => info);
  assert.deepEqual(released(), [INFO, SECOND]);
  await x.f('_CFNetServiceScheduleWithRunLoop', service, x.loop, x.mode);
  await x.f('_CFNetServiceRegisterWithOptions', service, 0, x.error);
  await x.run();
  assert.equal(x.callouts[0].args[2], THIRD);
  await x.f('_CFNetServiceSetClient', service, 0, 0);
  assert.deepEqual(released(), [INFO, SECOND, THIRD]);
});

test('a browser reports search failures the same way and stops on request', async t => {
  const x = await setup(t);
  assert.equal(await x.f('_CFNetServiceBrowserCreate', 0, 0, x.context), 0);
  const browser = await x.f('_CFNetServiceBrowserCreate', 0, CALLOUT, x.context);
  const search = async () => x.f('_CFNetServiceBrowserSearchForServices', browser, await x.str('local.'), await x.str('_game._tcp'), x.error);
  assert.equal(await search(), 0);
  assert.deepEqual(x.failure(), [NET_SERVICES, NO_DAEMON]);
  await x.f('_CFNetServiceBrowserScheduleWithRunLoop', browser, x.loop, x.mode);
  assert.equal(await search(), 1);
  await x.run();
  assert.equal(x.callouts.length, 1);
  assert.deepEqual(x.callouts[0].args.slice(0, 5), [browser, 0, 0, x.callouts[0].args[3], INFO]);
  assert.equal(x.callouts[0].code, NO_DAEMON);
  assert.equal(await search(), 1);
  await x.f('_CFNetServiceBrowserStopSearch', browser, 0);
  await x.run();
  assert.equal(x.callouts.length, 1);
  await x.f('_CFNetServiceBrowserInvalidate', browser);
  assert.equal(await search(), 0);
  assert.deepEqual(x.failure(), [NET_SERVICES, INVALID]);
});

test('a monitor fails to start like the other Bonjour operations', async t => {
  const x = await setup(t), service = await x.service();
  assert.equal(await x.f('_CFNetServiceMonitorCreate', 0, 0, CALLOUT, x.context), 0);
  const monitor = await x.f('_CFNetServiceMonitorCreate', 0, service, CALLOUT, x.context);
  assert.equal(await x.f('_CFNetServiceMonitorStart', monitor, TXT_TYPE, x.error), 0);
  assert.deepEqual(x.failure(), [NET_SERVICES, NO_DAEMON]);
  await x.f('_CFNetServiceMonitorScheduleWithRunLoop', monitor, x.loop, x.mode);
  assert.equal(await x.f('_CFNetServiceMonitorStart', monitor, TXT_TYPE, x.error), 1);
  await x.run();
  assert.equal(x.callouts.length, 1);
  assert.deepEqual(x.callouts[0].args.slice(0, 3), [monitor, service, TXT_TYPE]);
  await x.f('_CFNetServiceMonitorStop', monitor, 0);
  await x.f('_CFNetServiceMonitorInvalidate', monitor);
});
