import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {serviceApp, Guest} from './service-app.mjs';
import {doubleBits, floatBits, floatFromBits} from '../../src/runtime/ios/abi/scalars.ts';
import {beaconAdvertisement} from '../../src/runtime/ios/services/beacon-advertisement.ts';

const structure = async (x, words, self, selector, ...args) => {
  const at = x.heap.zero(words * 4);
  await x.f('_objc_msgSend_stret', at, self, x.sel(selector), ...args);
  return Array.from({length: words}, (_, index) => x.read(at + index * 4));
};
const floats = async (...args) => (await structure(...args)).map(floatFromBits);
const constant = async (x, name) => x.text(x.read(x.objc.resolveData(name)));
const words = value => { const bits = doubleBits(value); return [Number(bits & 0xffffffffn), Number(bits >> 32n)]; };

test('an ad banner has the size of its type', async t => {
  const x = await serviceApp(t);
  const banner = await x.make('ADBannerView', 'initWithAdType:', 1);
  assert.equal(await x.send(banner, 'adType'), 1);
  assert.deepEqual(await floats(x, 4, banner, 'frame'), [0, 0, 300, 250]);
  await x.send(banner, 'setAdvertisingSection:', await x.str('menu'));
  assert.equal(await x.text(await x.send(banner, 'advertisingSection')), 'menu');
});

test('an account keeps its token, and none can be removed or renewed', async t => {
  const x = await serviceApp(t);
  const credential = await x.make('ACAccountCredential', 'initWithOAuth2Token:refreshToken:expiryDate:', await x.str('token'), 0, 0);
  assert.equal(await x.text(await x.send(credential, 'oauthToken')), 'token');
  const store = await x.make('ACAccountStore');
  await x.send(store, 'renewCredentialsForAccount:completion:', 0, x.block().pointer);
  await x.send(store, 'removeAccount:withCompletionHandler:', 0, x.block().pointer);
  await x.turn();
  const answers = x.calls.filter(([pc]) => pc === Guest.Block).map(([, args]) => args[1]);
  assert.deepEqual(answers, [2, 0]);
  assert.equal(await constant(x, '_ACFacebookAppIdKey'), 'ACFacebookAppIdKey');
});

test('a leaderboard asks for the 25 best scores unless told otherwise', async t => {
  const x = await serviceApp(t);
  const board = await x.make('GKLeaderboard');
  assert.deepEqual(await structure(x, 2, board, 'range'), [1, 25]);
  await x.send(board, 'setRange:', 26, 50);
  assert.deepEqual(await structure(x, 2, board, 'range'), [26, 50]);
  await x.send(board, 'release');
});

test('movie thumbnails are reported as failed for each time, unless cancelled', async t => {
  const x = await serviceApp(t, ['thumbnail:']);
  const player = await x.make('MPMoviePlayerController');
  const name = x.read(x.objc.resolveData('_MPMoviePlayerThumbnailImageRequestDidFinishNotification'));
  const center = await x.send(x.cls('NSNotificationCenter'), 'defaultCenter');
  await x.send(center, 'addObserver:selector:name:object:', x.state.observer, x.sel('thumbnail:'), name, 0);
  const times = [];
  x.hooks.set(x.selectorFor(0), async args => {
    const info = await x.send(args[2], 'userInfo');
    const value = async key => x.send(info, 'objectForKey:', x.read(x.objc.resolveData(key)));
    if (times.length === 2) await x.send(player, 'cancelAllThumbnailImageRequests');
    times.push([await x.send(await value('_MPMoviePlayerThumbnailTimeKey'), 'intValue'), await value('_MPMoviePlayerThumbnailErrorKey') !== 0, await value('_MPMoviePlayerThumbnailImageKey')]);
  });
  await x.send(player, 'requestThumbnailImagesAtTimes:timeOption:', await x.array([await x.number(1), await x.number(3)]), 0);
  await x.turn();
  assert.deepEqual(times, [[1, true, 0], [3, true, 0]]);
  await x.send(player, 'requestThumbnailImagesAtTimes:timeOption:', await x.array([await x.number(5), await x.number(6)]), 0);
  await x.turn();
  assert.deepEqual(times.map(([time]) => time), [1, 3, 5]);
});

test('media values that need a library are empty', async t => {
  const x = await serviceApp(t);
  const item = await x.make('MPMediaItem');
  assert.equal(await x.send(item, 'title'), 0);
  assert.equal(await x.send(item, 'playbackDuration'), 0n);
  const artwork = await x.make('MPMediaItemArtwork', 'initWithImage:', 0);
  assert.deepEqual(await floats(x, 4, artwork, 'bounds'), [0, 0, 0, 0]);
  const volume = await x.make('MPVolumeView');
  const bounds = [10, 5, 200, 40].map(floatBits);
  assert.deepEqual(await floats(x, 4, volume, 'volumeSliderRectForBounds:', ...bounds), [10, 5, 200, 40]);
  assert.deepEqual(await floats(x, 4, volume, 'volumeThumbRectForBounds:volumeSliderRect:value:', ...bounds, ...bounds, floatBits(1)), [179, 9.5, 31, 31]);
  assert.equal(x.f('_MPVolumeSettingsAlertIsVisible'), 0);
});

test('a beacon region describes what it would advertise', async t => {
  const x = await serviceApp(t);
  const text = '01020304-0506-0708-090A-0B0C0D0E0F10';
  const uuid = await x.make('NSUUID', 'initWithUUIDString:', await x.str(text));
  const region = await x.make('CLBeaconRegion', 'initWithProximityUUID:major:minor:identifier:', uuid, 0x1234, 7, await x.str('door'));
  const data = await x.send(await x.send(region, 'peripheralDataWithMeasuredPower:', 0), 'objectForKey:', await x.str('kCBAdvDataAppleBeaconKey'));
  assert.equal(await x.send(data, 'length'), 21);
  assert.deepEqual([...x.bytes(await x.send(data, 'bytes'), 21)], [...beaconAdvertisement(text, 0x1234, 7, -59)]);
  assert.deepEqual([...beaconAdvertisement(text, 0x1234, 7, -59)], [1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,0x12,0x34,0,7,197]);
  const invalid = x.objc.resolveData('_kCLLocationCoordinate2DInvalid');
  assert.deepEqual([x.read(invalid), x.read(invalid + 4)], words(-180));
});

test('a message composer takes no attachments, and a bad receipt ends the app', async t => {
  const x = await serviceApp(t);
  const composer = await x.make('MFMessageComposeViewController');
  assert.equal(await x.send(composer, 'addAttachmentURL:withAlternateFilename:', 0, 0), 0);
  assert.equal(await x.send(composer, 'attachments'), 0);
  assert.deepEqual(x.f('_SKTerminateForInvalidReceipt'), {exit: 173});
});
