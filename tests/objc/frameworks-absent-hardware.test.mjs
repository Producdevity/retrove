import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {serviceApp, Guest} from './service-app.mjs';
import {constant, withFramework} from './framework.mjs';
import {demandedFrameworks} from '../../src/runtime/ios/frameworks/catalog.ts';

/** Keeps the error a callback gets last, which is released once the callback returns. */
const keepError = (x, pc) => x.hooks.set(pc, async args => { await x.send(args.at(-1), 'retain'); });
const app = async (t, framework, selectors = [], options) => withFramework(await serviceApp(t, selectors, options), framework);
const blockArgs = x => x.calls.filter(([pc]) => pc === Guest.Block).map(([, [, ...args]]) => args);
const errorOf = async (x, error) => [await x.text(await x.send(error, 'domain')), await x.send(error, 'code')];

test('only apps that link a framework load it', () => {
  const names = list => demandedFrameworks(list.map(name => ({name, library: null}))).map(({name}) => name);
  assert.deepEqual(names(['_objc_msgSend', '_OBJC_CLASS_$_UIView', '_CFRelease', '_CCCrypt']), []);
  assert.deepEqual(names(['_OBJC_METACLASS_$_CBPeripheral']), ['CoreBluetooth']);
  assert.deepEqual(names(['_kMCSessionMaximumNumberOfPeers', '_ALAssetPropertyDate']), ['AssetsLibrary', 'MultipeerConnectivity']);
});

test('no accessory is attached, and the picker finds none', async t => {
  const x = await app(t, 'ExternalAccessory');
  const manager = await x.send(x.cls('EAAccessoryManager'), 'sharedAccessoryManager');
  assert.equal(await x.send(x.cls('EAAccessoryManager'), 'sharedAccessoryManager'), manager);
  assert.equal(await x.send(await x.send(manager, 'connectedAccessories'), 'count'), 0);
  await x.send(manager, 'registerForLocalNotifications');
  keepError(x, Guest.Block);
  await x.send(manager, 'showBluetoothAccessoryPickerWithNameFilter:completion:', 0, x.block().pointer);
  await x.turn();
  const [[error]] = blockArgs(x);
  assert.equal((await errorOf(x, error))[1], 1);
  assert.equal(await x.make('EASession', 'initWithAccessory:forProtocol:', 0, await x.str('com.pad')), 0);
  assert.equal(await constant(x, '_EAAccessoryKey'), 'EAAccessoryKey');
});

test('Bluetooth managers report once that the device has no radio', async t => {
  const x = await app(t, 'CoreBluetooth', ['centralManagerDidUpdateState:', 'peripheralManagerDidUpdateState:']);
  const central = await x.make('CBCentralManager', 'initWithDelegate:queue:', x.state.observer, 0);
  const peripheral = await x.make('CBPeripheralManager', 'initWithDelegate:queue:options:', x.state.observer, 0, 0);
  await x.turn();
  assert.deepEqual(x.calls.map(([pc, args]) => [pc, args[2]]), [[x.selectorFor(0), central], [x.selectorFor(1), peripheral]]);
  assert.equal(await x.send(central, 'state'), 2);
  await x.send(central, 'scanForPeripheralsWithServices:options:', 0, 0);
  assert.equal(await x.send(peripheral, 'isAdvertising'), 0);
  assert.equal(await x.send(await x.send(central, 'retrievePeripheralsWithIdentifiers:', 0), 'count'), 0);
});

test('a manager with a dispatch queue tells its delegate there', async t => {
  const queued = [];
  const x = await app(t, 'CoreBluetooth', ['centralManagerDidUpdateState:'], () => ({hostGate: () => 0x9990}));
  x.objc.setDispatch({enqueueFunction: (...args) => queued.push(args)});
  const central = await x.make('CBCentralManager', 'initWithDelegate:queue:', x.state.observer, 0x4440);
  assert.deepEqual(queued, [[0x4440, 0x9990, [x.state.observer, x.sel('centralManagerDidUpdateState:'), central]]]);
});

test('Bluetooth identifiers compare by value, and attributes keep what they describe', async t => {
  const x = await app(t, 'CoreBluetooth');
  const id = async text => x.send(x.cls('CBUUID'), 'UUIDWithString:', await x.str(text));
  const heart = await id('180d');
  assert.equal(await x.text(await x.send(heart, 'UUIDString')), '180D');
  assert.equal(await x.send(heart, 'isEqual:', await id('180D')), 1);
  assert.equal(await x.send(heart, 'isEqual:', await id('180F')), 0);
  assert.equal(await x.send(heart, 'hash'), await x.send(await id('180D'), 'hash'));
  const data = await x.send(heart, 'data');
  assert.deepEqual([...x.bytes(await x.send(data, 'bytes'), 2)], [0x18, 0x0d]);
  assert.equal(await x.send(await x.send(x.cls('CBUUID'), 'UUIDWithData:', data), 'isEqual:', heart), 1);
  const full = '0000180D-0000-1000-8000-00805F9B34FB';
  const cf = await x.f('_CFUUIDCreateFromString', 0, await x.str(full));
  assert.equal(await x.text(await x.send(await x.send(x.cls('CBUUID'), 'UUIDWithCFUUID:', cf), 'UUIDString')), full);
  await assert.rejects(id('heart'), /valid UUID/);
  const service = await x.make('CBMutableService', 'initWithType:primary:', heart, 1);
  assert.equal(await x.send(service, 'UUID'), heart);
  assert.equal(await x.send(service, 'isPrimary'), 1);
  const characteristic = await x.make('CBMutableCharacteristic', 'initWithType:properties:value:permissions:', heart, 2, data, 1);
  await x.send(service, 'setCharacteristics:', await x.array([characteristic]));
  assert.deepEqual(await Promise.all(['properties', 'value', 'permissions'].map(name => x.send(characteristic, name))), [2, data, 1]);
  assert.equal(await constant(x, '_CBUUIDCharacteristicUserDescriptionString'), '2901');
});

test('photos are denied to reads and writes alike', async t => {
  const x = await app(t, 'AssetsLibrary');
  assert.equal(await x.send(x.cls('ALAssetsLibrary'), 'authorizationStatus'), 2);
  const library = await x.make('ALAssetsLibrary');
  keepError(x, Guest.Block);
  await x.send(library, 'enumerateGroupsWithTypes:usingBlock:failureBlock:', 0xffffffff, 0, x.block().pointer);
  await x.send(library, 'writeImageToSavedPhotosAlbum:orientation:completionBlock:', 0, 0, x.block().pointer);
  await x.turn();
  const [[read], [url, write]] = blockArgs(x);
  for (const error of [read, write]) assert.deepEqual(await errorOf(x, error), ['ALAssetsLibraryErrorDomain', -3311]);
  assert.equal(url, 0);
});

test('Passbook is unavailable and no pass can be read', async t => {
  const x = await app(t, 'PassKit');
  assert.equal(await x.send(x.cls('PKPassLibrary'), 'isPassLibraryAvailable'), 0);
  const slot = x.heap.zero(4);
  assert.equal(await x.make('PKPass', 'initWithData:error:', 0, slot), 0);
  assert.deepEqual(await errorOf(x, x.read(slot)), ['PKPassKitErrorDomain', 3]);
  assert.equal(await x.send(await x.send(await x.make('PKPassLibrary'), 'passes'), 'count'), 0);
});

test('a multipeer session stays alone, and discovery says it cannot start', async t => {
  const x = await app(t, 'MultipeerConnectivity', ['advertiser:didNotStartAdvertisingPeer:', 'browser:didNotStartBrowsingForPeers:', 'browserViewControllerWasCancelled:']);
  const peer = await x.make('MCPeerID', 'initWithDisplayName:', await x.str('Player 1'));
  assert.equal(await x.text(await x.send(peer, 'displayName')), 'Player 1');
  const session = await x.make('MCSession', 'initWithPeer:', peer);
  assert.equal(await x.send(session, 'myPeerID'), peer);
  const slot = x.heap.zero(4);
  assert.equal(await x.send(session, 'sendData:toPeers:withMode:error:', 0, await x.send(session, 'connectedPeers'), 0, slot), 0);
  assert.deepEqual(await errorOf(x, x.read(slot)), ['MCErrorDomain', 1]);
  keepError(x, x.selectorFor(0));
  const advertiser = await x.make('MCNearbyServiceAdvertiser', 'initWithPeer:discoveryInfo:serviceType:', peer, 0, await x.str('game'));
  await x.send(advertiser, 'setDelegate:', x.state.observer);
  await x.send(advertiser, 'startAdvertisingPeer');
  const browser = await x.make('MCNearbyServiceBrowser', 'initWithPeer:serviceType:', peer, await x.str('game'));
  await x.send(browser, 'setDelegate:', x.state.observer);
  await x.send(browser, 'startBrowsingForPeers');
  await x.turn();
  assert.deepEqual(x.calls.map(([pc]) => pc), [x.selectorFor(0), x.selectorFor(1)]);
  assert.deepEqual(await errorOf(x, x.calls[0][1][3]), ['MCErrorDomain', 6]);
  const screen = await x.make('MCBrowserViewController', 'initWithServiceType:session:', await x.str('game'), session);
  assert.equal(await x.send(screen, 'maximumNumberOfPeers'), 8);
  await x.send(screen, 'setDelegate:', x.state.observer);
  await x.send(x.state.root, 'presentViewController:animated:completion:', screen, 0, 0);
  await x.turn();
  assert.equal(x.calls.at(-1)[0], x.selectorFor(2));
  assert.equal(x.read(x.objc.resolveData('_kMCSessionMinimumNumberOfPeers')), 2);
});

test('a class looked up by name loads the framework that has it', async t => {
  const x = await serviceApp(t);
  assert.notEqual(await x.f('_NSClassFromString', await x.str('PKPassLibrary')), 0);
  assert.equal(await x.f('_objc_getClass', x.heap.string('CBNothing')), 0);
  assert.equal(await x.f('_NSClassFromString', await x.str('MyOwnClass')), 0);
});
