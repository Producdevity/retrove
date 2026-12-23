import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';
import {fileImports} from '../../src/runtime/ios/libc/files/index.ts';
import {memoryStorage} from '../memory-storage.mjs';

const withFiles = (cpu, heap) => {
  const errno = heap.zero(4), ipa = {bundlePath: 'Payload/Test.app', info: {CFBundleIdentifier: 'com.test.fixture'}, has: () => false, entries: new Map()};
  const files = fileImports(cpu, ipa, heap, errno, () => {}, memoryStorage());
  return {sys: {funcs: {...files, ___error: () => errno}, setMetadata: files.setMetadata, protection: files.protection}};
};
const setup = async (t, options) => {
  const x = await fixture(t, undefined, undefined, options), v = guestValues(x);
  const constant = name => x.read(x.objc.resolveData('_' + name));
  const value = async name => v.text(constant(name));
  const dictionary = async pairs => {
    const result = await x.send(x.cls('NSMutableDictionary'), 'dictionary');
    for (const [key, object] of pairs) await x.send(result, 'setObject:forKey:', object, key);
    return result;
  };
  const double = async (self, selector) => new Float64Array(new BigUint64Array([await x.send(self, selector)]).buffer)[0];
  return {x, v, constant, value, dictionary, double};
};

test('constants hold the strings Apple exports, not always their own names', async t => {
  const {x, constant, value} = await setup(t);
  for (const [name, text] of Object.entries({
    NSFileProtectionComplete: 'NSFileProtectionComplete',
    NSUndefinedKeyException: 'NSUnknownKeyException',
    NSNegateBooleanTransformerName: 'NSNegateBoolean',
    NSKeyedUnarchiveFromDataTransformerName: 'NSKeyedUnarchiveFromData',
    NSHTTPCookieManagerAcceptPolicyChangedNotification: 'com.apple.Foundation.NSHTTPCookieManagerAcceptPolicyChanged',
    kSecAttrPublicKeyHash: 'pkhh',
    kAudioSessionInputRoute_USBAudio: 'USBInput',
    kAudioSessionOutputRoute_BluetoothHFP: 'BluetoothHFPOutput',
    NSFileHandleReadCompletionNotification: 'NSFileHandleReadCompletionNotification',
    NSCurrentLocaleDidChangeNotification: 'kCFLocaleCurrentLocaleDidChangeNotification',
    NSSystemTimeZoneDidChangeNotification: 'kCFTimeZoneSystemTimeZoneDidChangeNotification',
    NSCalendarIdentifierRepublicOfChina: 'roc', NSRepublicOfChinaCalendar: 'roc', NSCalendarIdentifierEthiopicAmeteAlem: 'ethiopic-amete-alem',
    NSURLPathKey: '_NSURLPathKey', NSURLFileScheme: 'file', NSHTTPCookieCommentURL: 'CommentURL',
    NSLocaleCurrencyCode: 'currency', NSLocaleCollationIdentifier: 'collation', kCFLocaleCalendarIdentifier: 'calendar',
    NSMetadataItemFSNameKey: 'kMDItemFSName', NSMetadataItemURLKey: 'kMDItemURL',
    NSStreamDataWrittenToMemoryStreamKey: 'kCFStreamPropertyDataWritten', NSStreamSOCKSProxyHostKey: 'SOCKSProxy',
    NSURLProtectionSpaceHTTPProxy: 'http', NSURLAuthenticationMethodNTLM: 'NSURLAuthenticationMethodNTLM',
    NSAverageKeyValueOperator: 'avg', NSDistinctUnionOfSetsKeyValueOperator: 'distinctUnionOfSets',
    NSLinguisticTagSchemeLemma: 'Lemma', NSLinguisticTagOtherWhitespace: 'Whitespace', NSTextCheckingZIPKey: 'ZIP',
    kCFHTTPAuthenticationSchemeNegotiate2: 'Nego2', kCFStreamPropertyFTPProxyHost: 'FTPProxy', kCFProxyTypeFTP: 'kCFProxyTypeFTP',
    kCFErrorDomainPOSIX: 'NSPOSIXErrorDomain', kCFErrorDescriptionKey: 'NSDescription', kCFSocketRetrieveCommand: 'Retrieve',
    kCFStringTransformToLatin: ')kCFStringTransformToLatin', kCFURLFileSizeKey: 'NSURLFileSizeKey', kCFPlugInTypesKey: 'CFPlugInTypes',
  })) assert.equal(await value(name), text, name);
  // CoreFoundation and Foundation names of one constant are interchangeable as dictionary keys.
  assert.equal(constant('kCFErrorURLKey'), constant('NSURLErrorKey'));
  assert.equal(constant('kCFURLKeysOfUnsetValuesKey'), constant('NSURLKeysOfUnsetValuesKey'));
  for (const unconfirmed of ['NSOldStyleException']) assert.ok(!x.objc.resolveData('_' + unconfirmed));
});

test('collection operators aggregate and combine the values of a key path', async t => {
  const {x, v, dictionary, double} = await setup(t);
  const key = await v.str('n'), tags = await v.str('tags');
  const item = async (n, names) => dictionary([...n === undefined ? [] : [[key, await v.number(n)]], [tags, await v.array(await Promise.all(names.map(v.str)))]]);
  const all = await v.array([await item(3, ['a', 'b']), await item(1, ['b']), await item(3, ['c']), await item(5, [])]);
  const at = async (path, self = all) => x.send(self, 'valueForKeyPath:', await v.str(path));
  assert.equal(await double(await at('@sum.n'), 'doubleValue'), 12);
  assert.equal(await double(await at('@avg.n'), 'doubleValue'), 3);
  assert.equal(await x.send(await at('@min.n'), 'intValue'), 1);
  assert.equal(await x.send(await at('@max.n'), 'intValue'), 5);
  assert.equal(await x.send(await at('@count'), 'intValue'), 4);
  assert.equal(await x.send(await at('@unionOfObjects.n'), 'count'), 4);
  assert.equal(await x.send(await at('@distinctUnionOfObjects.n'), 'count'), 3);
  assert.deepEqual(await v.texts(await at('@unionOfArrays.self', await at('tags'))), ['a', 'b', 'b', 'c']);
  assert.deepEqual((await v.texts(await at('@distinctUnionOfArrays.self', await at('tags')))).sort(), ['a', 'b', 'c']);
  const set = await x.send(x.cls('NSSet'), 'setWithArray:', all);
  assert.equal(await x.send(await at('@distinctUnionOfObjects.n', set), 'isKindOfClass:', x.cls('NSSet')), 1);
  // The operator applies wherever the path reaches a collection.
  const owner = await dictionary([[await v.str('items'), all]]);
  assert.equal(await x.send(await at('items.@max.n', owner), 'intValue'), 5);
  const empty = await v.array([]);
  assert.equal(await at('@max.n', empty), 0);
  assert.equal(await at('@avg.n', empty), 0, 'an empty collection has no average');
  // A missing number counts as zero in a sum and takes no part in a minimum, but cannot join a union.
  await x.send(all, 'addObject:', await item(undefined, []));
  assert.equal(await double(await at('@avg.n'), 'doubleValue'), 2.4);
  assert.equal(await x.send(await at('@min.n'), 'intValue'), 1);
  await assert.rejects(() => at('@unionOfObjects.n'), /nil value/);
  await assert.rejects(() => at('@median.n'), /does not implement the median operation/);
});

test('locales answer their keyword, variant, calendar and quotation settings', async t => {
  const {x, v, constant} = await setup(t);
  const locale = async id => x.send(x.cls('NSLocale'), 'localeWithLocaleIdentifier:', await v.str(id));
  const read = async (id, name) => {
    const object = await x.send(await locale(id), 'objectForKey:', constant(name));
    return object ? v.text(object) : undefined;
  };
  const id = 'de_DE@collation=phonebook;currency=chf';
  assert.equal(await read(id, 'NSLocaleCountryCode'), 'DE');
  assert.equal(await read(id, 'NSLocaleCollationIdentifier'), 'phonebook');
  assert.equal(await read(id, 'NSLocaleCurrencyCode'), 'CHF');
  assert.equal(await read('de_DE', 'NSLocaleCollationIdentifier'), undefined);
  assert.equal(await read('en_US_POSIX', 'NSLocaleVariantCode'), 'POSIX');
  assert.equal(await read('en_US', 'NSLocaleCollatorIdentifier'), 'en_US');
  assert.equal(await read('en_US', 'kCFLocaleCalendarIdentifier'), 'gregorian');
  assert.equal(await read('fr_FR', 'NSLocaleQuotationBeginDelimiterKey'), '«');
  assert.equal(await read('de_DE', 'NSLocaleAlternateQuotationEndDelimiterKey'), '‘');
  assert.equal(await read('zh_TW', 'NSLocaleQuotationEndDelimiterKey'), '」');
  assert.equal(await read('en_GB', 'NSLocaleAlternateQuotationBeginDelimiterKey'), '‘');
  const calendar = await x.send(await locale('en_US'), 'objectForKey:', constant('NSLocaleCalendar'));
  assert.equal(await v.text(await x.send(calendar, 'calendarIdentifier')), 'gregorian');
  const parts = await x.send(x.cls('NSLocale'), 'componentsFromLocaleIdentifier:', await v.str(id));
  assert.equal(await v.text(await x.send(parts, 'objectForKey:', constant('NSLocaleCollationIdentifier'))), 'phonebook');
  assert.equal(await v.text(await x.send(x.cls('NSLocale'), 'localeIdentifierFromComponents:', parts)), id);
  await assert.rejects(async () => x.send(await locale('en_US'), 'objectForKey:', constant('NSLocaleExemplarCharacterSet')), /not implemented/);
});

test('cookies keep the RFC 2965 attributes and give their properties back', async t => {
  const {x, v, constant, dictionary} = await setup(t);
  const entries = {NSHTTPCookieName: 'a', NSHTTPCookieValue: 'b', NSHTTPCookieDomain: 'example.com', NSHTTPCookiePath: '/', NSHTTPCookieVersion: '1', NSHTTPCookieComment: 'why', NSHTTPCookiePort: '80,8080', NSHTTPCookieDiscard: 'TRUE', NSHTTPCookieMaximumAge: '60'};
  const pairs = await Promise.all(Object.entries(entries).map(async ([name, text]) => [constant(name), await v.str(text)]));
  pairs.push([constant('NSHTTPCookieCommentURL'), await x.send(x.cls('NSURL'), 'URLWithString:', await v.str('http://example.com/why'))]);
  const make = async properties => x.send(x.cls('NSHTTPCookie'), 'cookieWithProperties:', properties);
  const cookie = await make(await dictionary(pairs));
  const again = await make(await x.send(cookie, 'properties'));
  for (const each of [cookie, again]) {
    assert.equal(await x.send(each, 'version'), 1);
    assert.equal(await v.text(await x.send(each, 'comment')), 'why');
    assert.equal(await v.text(await x.send(await x.send(each, 'commentURL'), 'absoluteString')), 'http://example.com/why');
    const ports = await v.list(await x.send(each, 'portList'));
    assert.deepEqual(await Promise.all(ports.map(port => x.send(port, 'intValue'))), [80, 8080]);
    assert.equal(await x.send(each, 'isSessionOnly'), 1);
    assert.ok(await x.send(each, 'expiresDate'));
  }
  const plain = await make(await dictionary(pairs.slice(0, 4)));
  assert.deepEqual([await x.send(plain, 'version'), await x.send(plain, 'comment'), await x.send(plain, 'commentURL'), await x.send(plain, 'portList')], [0, 0, 0, 0]);
});

test('a protection class is stored with the file and rejected when unknown', async t => {
  const {x, v, constant, value, dictionary} = await setup(t, withFiles);
  const manager = await x.send(x.cls('NSFileManager'), 'defaultManager'), error = x.heap.zero(4);
  const path = await v.str('/Documents/secret'), key = constant('NSFileProtectionKey');
  const protection = async at => v.text(await x.send(await x.send(manager, 'attributesOfItemAtPath:error:', at, 0), 'objectForKey:', key));
  const wanted = await dictionary([[key, constant('NSFileProtectionComplete')]]);
  assert.equal(await x.send(manager, 'createFileAtPath:contents:attributes:', path, 0, wanted), 1);
  assert.equal(await protection(path), 'NSFileProtectionComplete');
  const moved = await v.str('/Documents/moved');
  assert.equal(await x.send(manager, 'moveItemAtPath:toPath:error:', path, moved, 0), 1);
  assert.equal(await protection(moved), 'NSFileProtectionComplete');
  // Copying a whole attribute dictionary back is allowed: what the file system maintains is left alone.
  assert.equal(await x.send(manager, 'setAttributes:ofItemAtPath:error:', await dictionary([[constant('NSFileSize'), await v.number(9)], [key, constant('NSFileProtectionNone')]]), moved, error), 1);
  assert.equal(await protection(moved), 'NSFileProtectionNone');
  assert.equal(await x.send(manager, 'setAttributes:ofItemAtPath:error:', await dictionary([[key, await v.str('bogus')]]), moved, error), 0);
  assert.equal(await x.send(x.read(error), 'code'), 22);
  const data = await x.send(x.cls('NSData'), 'data'), other = await v.str('/Documents/other');
  assert.equal(await x.send(data, 'writeToFile:options:error:', other, 0, 0), 1);
  assert.equal(await protection(other), await value('NSFileProtectionCompleteUntilFirstUserAuthentication'));
  assert.equal(await x.send(data, 'writeToFile:options:error:', other, 0x20000000, 0), 1);
  assert.equal(await protection(other), 'NSFileProtectionComplete');
  const folder = await v.str('/Documents/folder');
  assert.equal(await x.send(manager, 'createDirectoryAtPath:withIntermediateDirectories:attributes:error:', folder, 0, wanted, 0), 1);
  assert.equal(await protection(folder), 'NSFileProtectionComplete');
});

test('a file stream reports and moves its offset through its property', async t => {
  const {x, v, constant} = await setup(t, withFiles);
  const path = await v.str('/tmp/stream'), text = await v.str('abcdef'), key = constant('NSStreamFileCurrentOffsetKey');
  assert.equal(await x.send(text, 'writeToFile:atomically:encoding:error:', path, 1, 4, 0), 1);
  const input = await x.send(x.cls('NSInputStream'), 'inputStreamWithFileAtPath:', path), buffer = x.heap.zero(8);
  assert.equal(await x.send(input, 'propertyForKey:', key), 0);
  await x.send(input, 'open');
  await x.send(input, 'read:maxLength:', buffer, 4);
  assert.equal(await x.send(await x.send(input, 'propertyForKey:', key), 'intValue'), 4);
  assert.equal(await x.send(input, 'setProperty:forKey:', await v.number(1), key), 1);
  assert.equal(await x.send(input, 'read:maxLength:', buffer, 2), 2);
  assert.equal(Buffer.from(v.bytes(buffer, 2)).toString(), 'bc');
  assert.equal(await x.send(input, 'setProperty:forKey:', constant('NSStreamSocketSecurityLevelTLSv1'), constant('NSStreamSocketSecurityLevelKey')), 0);
});

test('CFStringTransform rewrites the range and reports its new length', async t => {
  const {x, v, constant} = await setup(t), range = x.heap.zero(8);
  const string = await x.send(x.cls('NSMutableString'), 'stringWithString:', await v.str('é é é'));
  x.write(range, 2); x.write(range + 4, 1);
  assert.equal(await x.f('_CFStringTransform', string, range, constant('kCFStringTransformToXMLHex'), 0), 1);
  assert.equal(await v.text(string), 'é &#xE9; é');
  assert.deepEqual([x.read(range), x.read(range + 4)], [2, 6]);
  assert.equal(await x.f('_CFStringTransform', string, 0, constant('kCFStringTransformStripDiacritics'), 0), 1);
  assert.equal(await v.text(string), 'e &#xE9; e');
});

test('file URLs describe access, type, size on disk and the volume', async t => {
  const {x, v, constant} = await setup(t, withFiles), out = x.heap.zero(4);
  const path = await v.str('/Documents/note'), text = await v.str('abcdef');
  assert.equal(await x.send(text, 'writeToFile:atomically:encoding:error:', path, 1, 4, 0), 1);
  const url = await x.send(x.cls('NSURL'), 'fileURLWithPath:', path);
  const read = async (name, self = url) => { assert.equal(await x.send(self, 'getResourceValue:forKey:error:', out, constant(name), 0), 1); return x.read(out); };
  assert.equal(await x.send(await read('NSURLIsReadableKey'), 'boolValue'), 1);
  assert.equal(await x.send(await read('NSURLIsWritableKey'), 'boolValue'), 1);
  assert.equal(await x.send(await read('NSURLIsExecutableKey'), 'boolValue'), 0);
  assert.equal(await v.text(await read('NSURLFileResourceTypeKey')), 'NSURLFileResourceTypeRegular');
  assert.equal(await x.send(await read('NSURLFileAllocatedSizeKey'), 'intValue'), 4096);
  assert.equal(await x.send(await read('NSURLVolumeTotalCapacityKey'), 'longLongValue'), 16_000_000_000n);
  const folder = await x.send(x.cls('NSURL'), 'fileURLWithPath:', await v.str('/Documents'));
  assert.equal(await v.text(await read('NSURLFileResourceTypeKey', folder)), 'NSURLFileResourceTypeDirectory');
  assert.equal(await read('NSURLTotalFileSizeKey', folder), 0);
});
