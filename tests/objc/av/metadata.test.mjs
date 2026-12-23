import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {avFixture, time} from './fixture.mjs';

const ITUNES = 'com.apple.itunes', ID3 = 'org.id3', MDTA = 'com.apple.quicktime.mdta', UDTA = 'com.apple.quicktime.udta';
const PNG = [0x89, 0x50, 0x4e, 0x47];
async function tagged(t, ...names) {
  const files = await Promise.all(names.map(async name => [name, new Uint8Array(await readFile(new URL('../../fixtures/metadata/' + name, import.meta.url)))]));
  const x = await avFixture(t, Object.fromEntries(files)), klass = x.cls('AVMetadataItem');
  const word = async (item, name) => { const found = await x.send(item, name); return found ? x.text(found) : undefined; };
  const common = async asset => Object.fromEntries(await Promise.all((await x.list(await x.send(asset, 'commonMetadata'))).map(async item => [await word(item, 'commonKey'), await word(item, 'stringValue')])));
  const formats = async asset => Promise.all((await x.list(await x.send(asset, 'availableMetadataFormats'))).map(item => x.text(item)));
  const find = async (items, key, space) => x.list(await x.send(klass, 'metadataItemsFromArray:withKey:keySpace:', items, await x.str(key), await x.str(space)));
  const bytes = async data => x.cpu.read(await x.send(data, 'bytes'), await x.send(data, 'length')).slice();
  return {...x, klass, word, common, formats, find, bytes};
}
const SONG = {title: 'Süß', artist: 'Band', albumName: 'Songs', type: 'Rock', copyrights: 'Free', creator: 'Someone'};
const songOf = found => Object.fromEntries(Object.keys(SONG).map(key => [key, found[key]]));

test('ID3 tags of a sound file', async t => {
  const x = await tagged(t, 'tagged.mp3'), asset = await x.asset('tagged.mp3');
  assert.deepEqual(songOf(await x.common(asset)), SONG);
  assert.deepEqual(await x.formats(asset), [ID3]);
  const [picture] = await x.find(await x.send(asset, 'commonMetadata'), 'artwork', 'comn');
  assert.equal(await x.word(picture, 'key'), 'APIC');
  const parts = await x.send(picture, 'value');
  assert.equal(await x.text(await x.send(parts, 'objectForKey:', await x.str('MIME'))), 'image/png');
  assert.deepEqual([...(await x.bytes(await x.send(parts, 'objectForKey:', await x.str('data')))).subarray(0, 4)], PNG);
  const [comment] = await x.find(await x.send(asset, 'metadataForFormat:', await x.str(ID3)), 'TXXX', ID3);
  assert.equal(await x.word(comment, 'stringValue'), 'Hello');
});
test('iTunes tags have number codes as keys', async t => {
  const x = await tagged(t, 'tagged.m4a'), asset = await x.asset('tagged.m4a');
  assert.deepEqual(songOf(await x.common(asset)), SONG);
  assert.deepEqual(await x.formats(asset), [ITUNES]);
  const all = await x.send(asset, 'metadataForFormat:', await x.str(ITUNES)), [title] = await x.find(all, '@nam', 'itsk');
  assert.equal(await x.send(await x.send(title, 'key'), 'unsignedIntValue') >>> 0, 0xa96e616d);
  const [track] = await x.find(all, 'trkn', 'itsk'), [art] = await x.find(all, 'covr', 'itsk');
  assert.deepEqual([...await x.bytes(await x.send(track, 'dataValue'))], [0, 0, 0, 3, 0, 9, 0, 0]);
  assert.deepEqual([...(await x.bytes(await x.send(art, 'value'))).subarray(0, 4)], PNG);
  assert.equal(await x.text(await x.send(asset, 'lyrics')), 'La');
});
test('QuickTime metadata and user data', async t => {
  const x = await tagged(t, 'tagged.mov', 'user.mov'), asset = await x.asset('tagged.mov'), user = await x.asset('user.mov');
  assert.ok((await x.formats(asset)).includes(MDTA));
  const found = await x.common(asset);
  assert.equal(found.title, 'Clip');
  const all = await x.send(asset, 'metadataForFormat:', await x.str(MDTA)), [where] = await x.find(all, 'com.apple.quicktime.location.ISO6709', 'mdta');
  assert.equal(await x.word(where, 'stringValue'), '+48.1+011.5/');
  const date = await x.send(await x.send(asset, 'creationDate'), 'dateValue');
  assert.notEqual(date, 0);
  const shared = await x.list(await x.send(x.klass, 'metadataItemsFromArray:filteredByMetadataItemFilter:', all, await x.send(x.cls('AVMetadataItemFilter'), 'metadataItemFilterForSharing')));
  assert.ok(shared.length > 0 && !shared.includes(where));
  assert.deepEqual(await x.formats(user), [UDTA]);
  const {title, artist, albumName} = await x.common(user);
  assert.deepEqual({title, artist, albumName}, {title: 'Süß', artist: 'Band', albumName: 'Songs'});
});
test('items that an app makes, sorted by language, and groups of them', async t => {
  const x = await tagged(t), make = async (value, language) => {
    const item = await x.send(x.cls('AVMutableMetadataItem'), 'metadataItem');
    await x.send(item, 'setKeySpace:', await x.str('comn')); await x.send(item, 'setKey:', await x.str('title')); await x.send(item, 'setValue:', await x.str(value));
    if (language) await x.send(item, 'setLocale:', await x.send(x.cls('NSLocale'), 'localeWithLocaleIdentifier:', await x.str(language)));
    await x.send(item, 'setTime:', ...time(300));
    return item;
  };
  const items = [await make('12.5'), await make('Hallo', 'de_DE'), await make('Hello', 'eng')], array = await x.send(x.cls('NSMutableArray'), 'array');
  for (const item of items) await x.send(array, 'addObject:', item);
  assert.equal(await x.word(items[0], 'commonKey'), 'title');
  assert.equal(await x.send(await x.send(items[0], 'numberValue'), 'intValue'), 12);
  assert.equal(x.seconds(await x.structure(items[0], 'time', 6)), 0.5);
  const languages = await x.send(x.cls('NSArray'), 'arrayWithObject:', await x.str('en'));
  assert.deepEqual(await x.list(await x.send(x.klass, 'metadataItemsFromArray:filteredAndSortedAccordingToPreferredLanguages:', array, languages)), [items[2], items[0]]);
  const copy = await x.send(items[1], 'mutableCopyWithZone:', 0);
  await x.send(copy, 'setValue:', await x.str('Servus'));
  assert.equal(await x.word(items[1], 'stringValue'), 'Hallo');
  const group = await x.send(await x.send(x.cls('AVMutableTimedMetadataGroup'), 'alloc'), 'initWithItems:timeRange:', array, ...time(0), ...time(600));
  assert.equal((await x.list(await x.send(group, 'items'))).length, 3);
  assert.equal(x.seconds((await x.structure(group, 'timeRange', 12)).slice(6)), 1);
});
for (const [type, name, space] of [['com.apple.quicktime-movie', 'out.mov', 'mdta'], ['com.apple.m4a-audio', 'out.m4a', 'itsk']])
  test(`an export writes metadata into ${name}`, async t => {
    const x = await tagged(t, 'tagged.m4a'), source = await x.asset('tagged.m4a'), mode = await x.str('kCFRunLoopDefaultMode');
    const url = await x.send(x.cls('NSURL'), 'fileURLWithPath:', await x.str('/Documents/' + name));
    const session = await x.send(x.cls('AVAssetExportSession'), 'exportSessionWithAsset:presetName:', source, await x.str('AVAssetExportPresetPassthrough'));
    await x.send(session, 'setOutputURL:', url); await x.send(session, 'setOutputFileType:', await x.str(type));
    const list = await x.send(x.cls('NSMutableArray'), 'array');
    for (const [key, value] of [['title', await x.str('Größe')], ['artist', await x.str('Me')], ['albumName', await x.send(x.cls('NSNumber'), 'numberWithInt:', 7)]]) {
      const item = await x.send(x.cls('AVMutableMetadataItem'), 'metadataItem');
      await x.send(item, 'setKeySpace:', await x.str('comn')); await x.send(item, 'setKey:', await x.str(key)); await x.send(item, 'setValue:', value);
      await x.send(list, 'addObject:', item);
    }
    await x.send(session, 'setMetadata:', list);
    let done = false;
    await x.send(session, 'exportAsynchronouslyWithCompletionHandler:', x.block(() => { done = true; }));
    for (let left = 500; !done; left--) { assert.ok(left); await x.f('_CFRunLoopRunInMode', mode, 0, 0, 0); await new Promise(resolve => setTimeout(resolve, 1)); }
    assert.equal(await x.send(session, 'status'), 3);
    const made = await x.send(x.cls('AVURLAsset'), 'URLAssetWithURL:options:', url, 0), items = await x.send(made, 'commonMetadata');
    assert.deepEqual(await x.common(made), {title: 'Größe', artist: 'Me', albumName: '7'});
    const [title] = await x.find(items, 'title', 'comn');
    assert.equal(await x.word(title, 'keySpace'), space);
  });
