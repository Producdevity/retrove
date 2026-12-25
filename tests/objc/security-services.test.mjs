import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {serviceApp} from './service-app.mjs';
import {fileImports} from '../../src/runtime/ios/libc/files/index.ts';
import {memoryStorage} from '../memory-storage.mjs';

const withFiles = (cpu, heap) => {
  const errno = heap.zero(4), ipa = {bundlePath: 'Payload/Test.app', info: {CFBundleIdentifier: 'com.test.fixture'}, has: () => false, entries: new Map()};
  return {sys: {funcs: {...fileImports(cpu, ipa, heap, () => errno, () => {}, memoryStorage()), ___error: () => errno}}};
};

const SUCCESS = 0, DUPLICATE = -25299, NOT_FOUND = -25300, UNIMPLEMENTED = -4, PARAMETER = -50;
const dictionary = async (x, entries) => {
  const result = await x.send(x.cls('NSMutableDictionary'),'dictionary');
  for (const [key, value] of entries) await x.send(result,'setObject:forKey:',value,await x.str(key));
  return result;
};
const yes = x => x.send(x.cls('NSNumber'),'numberWithBool:',1);
const bytes = (x, ...values) => x.send(x.cls('NSData'),'dataWithBytes:length:',x.heap.string(String.fromCharCode(...values)),values.length);
const call = async (x, name, ...args) => (await x.f(name, ...args)) | 0;

test('keychain items come back by persistent reference and by their attributes', async t => {
  const x = await serviceApp(t, [], withFiles), out = x.heap.zero(4);
  const item = await dictionary(x, [['class', await x.str('genp')], ['svce', await x.str('game')], ['acct', await x.str('player')], ['v_Data', await bytes(x, 65, 66)]]);
  assert.equal(await call(x, '_SecItemAdd', item, 0), SUCCESS);
  assert.equal(await call(x, '_SecItemAdd', item, 0), DUPLICATE);
  const find = async extra => dictionary(x, [['class', await x.str('genp')], ['svce', await x.str('game')], ...extra]);
  assert.equal(await call(x, '_SecItemCopyMatching', await find([['r_PersistentRef', await yes(x)]]), out), SUCCESS);
  const reference = x.read(out);
  assert.equal(await x.send(reference,'isKindOfClass:',x.cls('NSData')), 1);
  const byReference = await dictionary(x, [['v_PersistentRef', reference], ['r_Data', await yes(x)]]);
  assert.equal(await call(x, '_SecItemCopyMatching', byReference, out), SUCCESS);
  assert.equal(await x.send(x.read(out),'length'), 2);
  const both = await find([['r_PersistentRef', await yes(x)], ['r_Attributes', await yes(x)]]);
  assert.equal(await call(x, '_SecItemCopyMatching', both, out), SUCCESS);
  assert.equal(await x.text(await x.send(x.read(out),'objectForKey:',await x.str('acct'))), 'player');
  assert.equal(await x.send(await x.send(x.read(out),'objectForKey:',await x.str('v_PersistentRef')),'length') > 0, true);
  assert.equal(await call(x, '_SecItemDelete', await dictionary(x, [['v_PersistentRef', reference]]), 0), SUCCESS);
  assert.equal(await call(x, '_SecItemCopyMatching', byReference, out), NOT_FOUND);
});

test('an item whose generic attribute is text is stored and found by it', async t => {
  const x = await serviceApp(t, [], withFiles), out = x.heap.zero(4);
  const named = async extra => dictionary(x, [['class', await x.str('genp')], ['acct', await x.str('Installation')], ['gena', await x.str('Installation')], ...extra]);
  assert.equal(await call(x, '_SecItemAdd', await named([['v_Data', await bytes(x, 65, 66)]]), 0), SUCCESS);
  assert.equal(await call(x, '_SecItemCopyMatching', await named([['r_Data', await yes(x)]]), out), SUCCESS);
  assert.equal(await x.send(x.read(out),'length'), 2);
});

test('keys and certificates are not stored and a returned reference is refused for passwords', async t => {
  const x = await serviceApp(t, [], withFiles), out = x.heap.zero(4);
  const key = await dictionary(x, [['class', await x.str('keys')], ['atag', await x.str('tag')]]);
  assert.equal(await call(x, '_SecItemAdd', key, 0), UNIMPLEMENTED);
  const ref = await dictionary(x, [['class', await x.str('genp')], ['r_Ref', await yes(x)]]);
  assert.equal(await call(x, '_SecItemCopyMatching', ref, out), UNIMPLEMENTED);
});

test('certificates, trust and SSL contexts cannot be created', async t => {
  const x = await serviceApp(t, [], withFiles), out = x.heap.zero(8);
  x.write(out, 77); x.write(out + 4, 78);
  assert.equal(await x.f('_SecCertificateCreateWithData', 0, 0), 0);
  assert.equal(await call(x, '_SecTrustCreateWithCertificates', 0, 0, out), PARAMETER);
  assert.equal(x.read(out), 0);
  assert.equal(await call(x, '_SecKeyGeneratePair', 0, out, out + 4), PARAMETER);
  assert.deepEqual([x.read(out), x.read(out + 4)], [0, 0]);
  assert.equal(await call(x, '_SecTrustEvaluate', 0, out), PARAMETER);
  assert.equal(await x.f('_SecTrustGetCertificateCount', 0), 0);
  assert.equal(await x.f('_SSLCreateContext', 0, 0, 0), 0);
  assert.equal(await call(x, '_SSLHandshake', 0), PARAMETER);
  assert.equal(await x.f('_SecTrustGetVerifyTime', 0), 0n);
});

test('the security constants are available to guests', async t => {
  const x = await serviceApp(t, [], withFiles);
  assert.equal(x.read(x.objc.resolveData('_kSecRandomDefault')), 0);
  for (const [symbol, text] of [['_kSecClassKey','keys'],['_kSecAttrProtocolHTTPS','htps'],['_kSecAttrKeyTypeRSA','42'],['_kSecReturnPersistentRef','r_PersistentRef'],['_kSecMatchPolicy','m_Policy']])
    assert.equal(await x.text(x.read(x.objc.resolveData(symbol))), text, symbol);
});
