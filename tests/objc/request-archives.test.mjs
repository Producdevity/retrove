import { test } from 'vite-plus/test';
import assert from 'node:assert/strict';
import { doubleBits, doubleFromBigInt } from '../../src/runtime/ios/abi/scalars.ts';
import { fixture } from './fixture.mjs';
import { guestValues } from './guest-values.mjs';
import { archiveOf, archives, described, uid } from './apple-archive.mjs';

const ADDRESS = 'http://example.invalid/a';
async function session(t, options) {
  const x = await fixture(t, () => {}, new Map(), options), v = guestValues(x);
  const url = async text => x.send(x.cls('NSURL'), 'URLWithString:', await v.str(text));
  /** What an app can ask a request, with numbers as they are. */
  const state = async request => {
    const text = async object => object ? v.text(object) : null;
    const header = await x.send(request, 'allHTTPHeaderFields'), body = await x.send(request, 'HTTPBody');
    return {
      url: await text(await x.send(await x.send(request, 'URL'), 'absoluteString')),
      document: await text(await x.send(await x.send(request, 'mainDocumentURL'), 'absoluteString')),
      timeout: doubleFromBigInt(await x.send(request, 'timeoutInterval')),
      policy: await x.send(request, 'cachePolicy'), service: await x.send(request, 'networkServiceType'),
      cookies: await x.send(request, 'HTTPShouldHandleCookies'), cellular: await x.send(request, 'allowsCellularAccess'),
      pipelining: await x.send(request, 'HTTPShouldUsePipelining'), method: await text(await x.send(request, 'HTTPMethod')),
      headers: header ? await x.send(header, 'count') : 0,
      agent: await text(await x.send(request, 'valueForHTTPHeaderField:', await v.str('X-Game'))),
      body: await text(body && await x.send(await x.send(x.cls('NSString'), 'alloc'), 'initWithData:encoding:', body, 4)),
    };
  };
  const numbers = value => { const bits = doubleBits(value); return [Number(BigInt.asUintN(32, bits)), Number(bits >> 32n)]; };
  return { x, v, url, state, numbers, ...archives(x) };
}
const PLAIN = { url: ADDRESS, document: null, timeout: 60, policy: 0, service: 0, cookies: 1, cellular: 1, pipelining: 0, method: 'GET', headers: 0, agent: null, body: null };
const FULL = { url: ADDRESS, document: 'http://example.invalid/', timeout: 12.5, policy: 1, service: 2, cookies: 0, cellular: 0, pipelining: 1, method: 'POST', headers: 1, agent: 'retro', body: 'score=7' };
const NSURL = { $class: ['NSURL', 'NSObject'], 'NS.base': null, 'NS.relative': ADDRESS };
/** Every part as the reviewer measured it on macOS, without the number of parts. */
const parts = (mutable, flags) => ({ $3: mutable, $4: NSURL, $5: 60, $6: 0, $7: null, $8: true, $9: flags, $10: null, $11: null, $12: true, $13: false, $14: 0, $15: 0, $16: 0, $17: 0, $18: -1, $19: null });

/** An archive with one entry for each part, as Apple writes it. */
function apple(chain, count, values) {
  const entries = [], fields = { $class: uid(2), $0: 2, $1: 9, $2: count };
  const put = entry => uid(entries.push(entry) + 3);
  for (const [at, value] of values.entries()) fields[`$${at + 3}`] = value === null ? uid(0) : put(typeof value === 'function' ? value(put) : value);
  return archiveOf(fields, described(...chain), described('NSURL', 'NSObject'), ...entries);
}
const link = text => put => ({ $class: uid(3), 'NS.base': uid(0), 'NS.relative': put(text) });
const dictionary = entries => put => ({ $class: put(described('NSDictionary', 'NSObject')), 'NS.keys': Object.keys(entries).map(put), 'NS.objects': Object.values(entries).map(put) });
const data = text => put => ({ $class: put(described('NSData', 'NSObject')), 'NS.data': new TextEncoder().encode(text) });
const BASE = ['NSURLRequest', 'NSObject'], MUTABLE = ['NSMutableURLRequest', ...BASE];
const plain = () => [false, link(ADDRESS), 60, 0, null, true, 1, null, null, true, false, 0, 0, 0, 0, -1, null];
const full = () => [true, link(ADDRESS), 12.5, 1, link(FULL.document), false, 4 | 2 | 8 | 64 | 384, null, null, false, false, 0, 0, 0, 2, -1, null,
  2, 'POST', dictionary({ 'X-Game': 'retro', __hhaa__: 'YnBsaXN0' }), data('score=7'), null, null];

test('requests are read from the parts Apple archives', async t => {
  const s = await session(t);
  const request = await s.read(apple(BASE, 16, plain()));
  assert.deepEqual(await s.state(request), PLAIN);
  assert.equal(await s.x.send(request, 'class'), s.x.cls('NSURLRequest'));
  const mutable = await s.read(apple(MUTABLE, 22, full()));
  assert.deepEqual(await s.state(mutable), FULL);
  assert.equal(await s.x.send(mutable, 'class'), s.x.cls('NSMutableURLRequest'));
  await s.x.send(mutable, 'setHTTPMethod:', await s.v.str('PUT'));
  assert.equal((await s.state(mutable)).method, 'PUT');
});

test('a plain request is written as Apple writes it', async t => {
  const s = await session(t), at = await s.url(ADDRESS);
  const fixed = await s.x.send(s.x.cls('NSURLRequest'), 'requestWithURL:', at);
  assert.deepEqual(await s.tree(fixed), { $class: BASE, $0: 2, $1: 9, $2: 16, ...parts(false, 1) });
  const mutable = await s.x.send(s.x.cls('NSMutableURLRequest'), 'requestWithURL:', at);
  assert.deepEqual(await s.tree(mutable), { $class: MUTABLE, $0: 2, $1: 9, $2: 16, ...parts(true, 4) });
  assert.deepEqual(await s.state(await s.x.send(s.x.cls('NSKeyedUnarchiver'), 'unarchiveObjectWithData:', await s.x.send(s.x.cls('NSKeyedArchiver'), 'archivedDataWithRootObject:', fixed))), PLAIN);
});

test('a request with everything set is written with its HTTP parts and comes back', async t => {
  const s = await session(t), { x, v } = s;
  const request = await x.send(x.cls('NSMutableURLRequest'), 'requestWithURL:cachePolicy:timeoutInterval:', await s.url(ADDRESS), 1, ...s.numbers(12.5));
  await x.send(request, 'setMainDocumentURL:', await s.url(FULL.document));
  for (const [setter, value] of [['setHTTPShouldHandleCookies:', 0], ['setAllowsCellularAccess:', 0], ['setHTTPShouldUsePipelining:', 1], ['setNetworkServiceType:', 2]]) await x.send(request, setter, value);
  await x.send(request, 'setHTTPMethod:', await v.str('POST'));
  await x.send(request, 'setValue:forHTTPHeaderField:', await v.str('retro'), await v.str('X-Game'));
  await x.send(request, 'setHTTPBody:', await x.send(await v.str('score=7'), 'dataUsingEncoding:', 4));
  const { $2, $5, $6, $8, $9, $12, $17, $20, $21, $22, $24, $25 } = await s.tree(request);
  assert.deepEqual([$2, $5, $6, $8, $9, $12, $17, $20, $21, $24, $25], [22, 12.5, 1, false, 4 | 2 | 8 | 64 | 384, false, 2, 2, 'POST', null, null]);
  assert.deepEqual([$22['NS.keys'], $22['NS.objects']], [['X-Game'], ['retro']]);
  for (const [object, name] of [[request, 'NSMutableURLRequest'], [await x.send(request, 'copy'), 'NSURLRequest']]) {
    const back = await x.send(x.cls('NSKeyedUnarchiver'), 'unarchiveObjectWithData:', await x.send(x.cls('NSKeyedArchiver'), 'archivedDataWithRootObject:', object));
    assert.deepEqual(await s.state(back), FULL);
    assert.equal(await x.send(back, 'class'), x.cls(name));
  }
});

test('requests in an unknown layout or with damaged parts are refused', async t => {
  const s = await session(t), changed = (at, value, parts = plain()) => apple(BASE, parts.length > 17 ? 22 : 16, parts.with(at, value));
  const rejects = (archive, message) => assert.rejects(s.read(archive), message);
  await rejects(archiveOf({ $class: uid(2), $0: 2, $1: 8, $2: 16 }, described(...BASE)), /unknown layout 8 with 16 parts/);
  await rejects(archiveOf({ $class: uid(2), $0: 2, $1: 9, $2: 15 }, described(...BASE)), /unknown layout 9 with 15 parts/);
  await rejects(archiveOf({ $class: uid(2) }, described(...BASE)), /unknown layout/);
  await rejects(archiveOf({ $class: uid(2), $0: 2, $1: 9, $2: 16 }, described(...BASE)), /lacks a number/);
  await rejects(changed(1, 'text'), /not an NSURL/);
  await rejects(changed(2, 'text'), /not an NSNumber/);
  await rejects(changed(18, 5, full()), /not an NSString/);
  await rejects(changed(19, 'text', full()), /not an NSDictionary/);
  await rejects(changed(20, 'text', full()), /not an NSData/);
  await rejects(archiveOf({ $class: uid(2), $0: 2 }, described('NSURLResponse', 'NSObject')), /unknown layout/);
});

test('an exception that an object raises while it is coded reaches the app', async t => {
  const thrown = [];
  const s = await session(t, { cxx: { objcType: () => 0, throwObjC: async exception => { thrown.push(exception); return 0; } } });
  const components = await s.x.send(await s.x.send(s.x.cls('NSDateComponents'), 'alloc'), 'init');
  await s.x.send(components, 'setWeek:', 3);
  await s.x.send(s.x.cls('NSKeyedArchiver'), 'archivedDataWithRootObject:', components);
  assert.equal(await s.v.text(await s.x.send(thrown[0], 'name')), 'NSInvalidArchiveOperationException');
});
