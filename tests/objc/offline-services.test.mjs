import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {withFramework} from './framework.mjs';
import {guestValues} from './guest-values.mjs';
import {audioImports} from '../../src/runtime/audio/units/audio.ts';
import {doubleBits} from '../../src/runtime/ios/abi/scalars.ts';
import {readString} from '../../src/runtime/memory/guest-memory.ts';
import { pumpedThreads } from '../../src/runtime/audio/testing/pumped-threads.ts';

const Guest = {Launch:0x6ff0, Ended:0x7000, Block:0x7011};
const words = value => { const bits = doubleBits(value); return [Number(bits & 0xffffffffn), Number(bits >> 32n)]; };
const double = bits => new DataView(new BigUint64Array([bits]).buffer).getFloat64(0, true);

/** Runs an app whose delegate records every callback, with helpers for blocks and instances. */
async function services(t, selectors = [], options = {}, info = {}) {
  const calls = [], stop = new AbortController();
  const state = {observer: 0, window: 0};
  const x = await fixture(t, async (pc, args) => {
    if (pc === Guest.Launch) {
      state.observer = args[0];
      state.window = await x.send(await x.send(x.cls('UIWindow'),'alloc'),'init');
      state.root = await x.send(await x.send(x.cls('UIViewController'),'alloc'),'init');
      await x.send(state.window,'setRootViewController:',state.root);
      await x.send(state.window,'makeKeyAndVisible');
      return 1;
    }
    calls.push([pc, args]);
    await state.onCall?.(args);
    return 0;
  }, new Map(), options, {graphics: () => ({canvas:Object.assign(new EventTarget(),{style:{}})}), signal:stop.signal, info});
  const values = guestValues(x);
  const delegate = x.instance('Observer', [['application:didFinishLaunchingWithOptions:',Guest.Launch], ...selectors.map(name => [name, Guest.Ended])]);
  x.install({'__objc_classlist':[delegate]});
  const running = x.f('_UIApplicationMain',1,0,0,await values.str('Observer')).catch(error => { if (!stop.signal.aborted) throw error; });
  const turn = () => Promise.race([running, new Promise(resolve => setTimeout(resolve, 80))]);
  t.onTestFinished(async () => { stop.abort(); await running; });
  await turn();
  const make = async (name, initializer = 'init', ...args) => x.send(await x.send(x.cls(name),'alloc'), initializer, ...args);
  return {...x, ...values, calls, turn, state, make};
}

test('scores and leaderboard queries keep what the app sets and have no server values', async t => {
  const x = await services(t), score = await x.make('GKScore','initWithCategory:',await x.str('jump'));
  await x.send(score,'setValue:',5,1);
  assert.equal(await x.send(score,'value'), 0x100000005n);
  assert.equal(await x.text(await x.send(score,'leaderboardIdentifier')), 'jump');
  assert.equal(await x.send(score,'rank'), 0);
  const board = await x.make('GKLeaderboard');
  await x.send(board,'setCategory:',await x.str('weekly'));
  assert.equal(await x.text(await x.send(board,'category')), 'weekly');
  assert.equal(await x.send(board,'localPlayerScore'), 0);
  await x.send(score,'release'); await x.send(board,'release');
});

test('a cancelled sign-in also posts the authentication notification', async t => {
  const x = await services(t, ['signedIn:']), player = await x.send(x.cls('GKLocalPlayer'),'localPlayer');
  const center = await x.send(x.cls('NSNotificationCenter'),'defaultCenter');
  await x.send(center,'addObserver:selector:name:object:',x.state.observer,x.sel('signedIn:'),await x.str('GKPlayerAuthenticationDidChangeNotificationName'),0);
  await x.send(player,'authenticateWithCompletionHandler:',0);
  await x.turn();
  assert.deepEqual(x.calls.map(([, args]) => args[1]), [x.sel('signedIn:')]);
  assert.equal(await x.send(player,'isAuthenticated'), 0);
});

test('returning to the foreground signs in again with the handler the app gave first', async t => {
  const ownerDocument = Object.assign(new EventTarget(), {hidden:false});
  const x = await services(t, [], {mediaHost:{ownerDocument, querySelector:() => null, querySelectorAll:() => []}}), player = await x.send(x.cls('GKLocalPlayer'),'localPlayer');
  const handler = x.heap.zero(20);
  x.write(handler + 12, Guest.Block);
  x.objc.setDispatch({copy: async value => value, release: async () => {}, pollMain: async () => {}});
  await x.send(player,'authenticateWithCompletionHandler:',handler);
  await x.turn();
  assert.equal(x.calls.filter(([pc]) => pc === Guest.Block).length, 1);
  for (const hidden of [true, false]) {
    ownerDocument.hidden = hidden;
    ownerDocument.dispatchEvent(new Event('visibilitychange'));
    await x.turn();
  }
  assert.equal(x.calls.filter(([pc]) => pc === Guest.Block).length, 2);
});

test('screens that cannot work tell their delegate as soon as they appear', async t => {
  const ended = {
    GKLeaderboardViewController: ['setLeaderboardDelegate:','leaderboardViewControllerDidFinish:'],
    GKMatchmakerViewController: ['setMatchmakerDelegate:','matchmakerViewController:didFailWithError:'],
    MFMailComposeViewController: ['setMailComposeDelegate:','mailComposeController:didFinishWithResult:error:'],
    MFMessageComposeViewController: ['setMessageComposeDelegate:','messageComposeViewController:didFinishWithResult:']
  };
  const x = await services(t, Object.values(ended).map(([, selector]) => selector));
  for (const [name, [setter, selector]] of Object.entries(ended)) {
    x.calls.length = 0;
    const screen = await x.make(name);
    await x.send(screen,setter,x.state.observer);
    await x.send(x.state.root,'presentModalViewController:animated:',screen,0);
    await x.turn();
    assert.equal(x.calls.length, 1, name);
    const [, [self, command, sender, detail]] = x.calls[0];
    assert.deepEqual([self, command, sender], [x.state.observer, x.sel(selector), screen]);
    if (name.startsWith('GK') && selector.includes('Error')) assert.equal(await x.send(detail,'code'), 6);
    else if (name.startsWith('MF')) assert.equal(detail, 0);
    await x.send(x.state.root,'dismissModalViewControllerAnimated:',0);
    await x.send(screen,'release');
    await x.turn();
  }
});

test('a composer with no delegate closes itself', async t => {
  const x = await services(t), mail = await x.make('MFMailComposeViewController');
  await x.send(mail,'setSubject:',await x.str('Hi'));
  await x.send(x.state.root,'presentModalViewController:animated:',mail,0);
  assert.equal(await x.send(x.state.root,'modalViewController'), mail);
  await x.turn(); await x.turn();
  assert.equal(await x.send(x.state.root,'modalViewController'), 0);
});

test('matchmaking has a shared instance and keeps the request', async t => {
  const x = await services(t), shared = await x.send(x.cls('GKMatchmaker'),'sharedMatchmaker');
  assert.equal(await x.send(x.cls('GKMatchmaker'),'sharedMatchmaker'), shared);
  assert.equal(await x.send(shared,'inviteHandler'), 0);
  const request = await x.make('GKMatchRequest');
  await x.send(request,'setMaxPlayers:',4);
  assert.deepEqual([await x.send(request,'minPlayers'), await x.send(request,'maxPlayers')], [2, 4]);
  const screen = await x.make('GKMatchmakerViewController','initWithMatchRequest:',request);
  assert.equal(await x.send(screen,'matchRequest'), request);
});

test('locations made by the app report their coordinate and distance', async t => {
  const x = await services(t);
  const place = (latitude, longitude) => x.make('CLLocation','initWithLatitude:longitude:',...words(latitude),...words(longitude));
  const amsterdam = await place(52.37, 4.9), london = await place(51.51, -0.13), out = x.heap.zero(16);
  await x.f('_objc_msgSend_stret',out,amsterdam,x.sel('coordinate'));
  const coordinate = new Float64Array(x.cpu.read(out,16).slice().buffer);
  assert.deepEqual([...coordinate], [52.37, 4.9]);
  const meters = double(await x.send(amsterdam,'distanceFromLocation:',london));
  assert.ok(Math.abs(meters - 358_000) < 3000, String(meters));
  assert.equal(double(await x.send(amsterdam,'distanceFromLocation:',amsterdam)), 0);
});

test('location managers keep their settings and fixes keep course, speed and timestamp', async t => {
  const x = await services(t), manager = await x.make('CLLocationManager');
  assert.equal(double(await x.send(manager, 'desiredAccuracy')), -1);
  await x.send(manager, 'setDesiredAccuracy:', ...words(100));
  await x.send(manager, 'setDistanceFilter:', ...words(25));
  await x.send(manager, 'setPausesLocationUpdatesAutomatically:', 0);
  assert.deepEqual([double(await x.send(manager, 'desiredAccuracy')), double(await x.send(manager, 'distanceFilter'))], [100, 25]);
  assert.deepEqual([await x.send(manager, 'pausesLocationUpdatesAutomatically'), await x.send(manager, 'activityType')], [0, 1]);
  await x.send(manager, 'setPurpose:', await x.str('maps'));
  assert.equal(await x.text(await x.send(manager, 'purpose')), 'maps');
  assert.equal(await x.send(await x.send(manager, 'monitoredRegions'), 'count'), 0);
  assert.equal(double(await x.send(manager, 'maximumRegionMonitoringDistance')), -1);
  const date = await x.send(x.cls('NSDate'), 'date');
  const fix = await x.make('CLLocation', 'initWithCoordinate:altitude:horizontalAccuracy:verticalAccuracy:course:speed:timestamp:',
    ...words(1), ...words(2), ...words(3), ...words(4), ...words(5), ...words(90), ...words(12), date);
  assert.deepEqual([double(await x.send(fix, 'course')), double(await x.send(fix, 'speed')), double(await x.send(fix, 'verticalAccuracy'))], [90, 12, 5]);
  assert.equal(await x.send(fix, 'timestamp'), date);
  const plain = await x.make('CLLocation', 'initWithLatitude:longitude:', ...words(1), ...words(2));
  assert.notEqual(await x.send(plain, 'timestamp'), 0);
  assert.equal(double(await x.send(plain, 'course')), -1);
});

test('calendar events keep their values but are refused when saved', async t => {
  const x = await services(t), store = await x.make('EKEventStore'), error = x.heap.zero(4);
  const event = await x.send(x.cls('EKEvent'),'eventWithEventStore:',store), date = await x.send(x.cls('NSDate'),'date');
  await x.send(event,'setTitle:',await x.str('Launch'));
  await x.send(event,'setStartDate:',date);
  assert.equal(await x.text(await x.send(event,'title')), 'Launch');
  assert.equal(await x.send(event,'startDate'), date);
  assert.equal(await x.send(store,'defaultCalendarForNewEvents'), 0);
  assert.equal(await x.send(store,'saveEvent:span:error:',event,0,error), 0);
  assert.equal(await x.send(x.read(error),'code'), 29);
});

test('the account store has no accounts and the address book no people', async t => {
  const x = await withFramework(await services(t), 'AddressBook'), store = await x.make('ACAccountStore');
  const type = await x.send(store,'accountTypeWithAccountTypeIdentifier:',await x.str('com.apple.twitter'));
  assert.equal(await x.text(await x.send(type,'identifier')), 'com.apple.twitter');
  assert.equal(await x.send(await x.send(store,'accountsWithAccountType:',type),'count'), 0);
  const book = await x.f('_ABAddressBookCreate'), people = await x.f('_ABAddressBookCopyArrayOfAllPeople',book);
  assert.equal(await x.f('_CFArrayGetCount',people), 0);
  assert.equal(await x.f('_ABRecordGetRecordID',0), -1);
  await x.f('_CFRelease',people); await x.f('_CFRelease',book);
});

test('account requests and shown tweet composers call their block with a refusal', async t => {
  const x = await services(t), block = x.heap.zero(20), copy = x.heap.zero(20), released = [];
  x.write(copy + 12, Guest.Block);
  x.objc.setDispatch({copy: async value => value && copy, release: async value => { released.push(value); }, pollMain: async () => {}});
  const store = await x.make('ACAccountStore');
  let code;
  x.state.onCall = async ([, , error]) => { code = await x.send(error,'code'); };
  await x.send(store,'requestAccessToAccountsWithType:withCompletionHandler:',0,block);
  assert.equal(x.calls.length, 0);
  await x.turn();
  const [[pc, [target, granted]]] = x.calls;
  assert.deepEqual([pc, target, granted], [Guest.Block, copy, 0]);
  assert.equal(code, 6);
  x.state.onCall = undefined;
  x.calls.length = 0;
  const tweet = await x.make('TWTweetComposeViewController');
  assert.equal(await x.send(x.cls('TWTweetComposeViewController'),'canSendTweet'), 0);
  await x.send(tweet,'setCompletionHandler:',block);
  await x.send(x.state.root,'presentModalViewController:animated:',tweet,0);
  await x.turn();
  assert.deepEqual(x.calls, [[Guest.Block, [copy, 0]]]);
  assert.ok(released.includes(copy));
});

test('address book authorization is denied: creation fails and access requests are refused later', async t => {
  const x = await withFramework(await services(t), 'AddressBook'), block = x.heap.zero(20), copy = x.heap.zero(20), released = [], out = x.heap.zero(4);
  x.write(copy + 12, Guest.Block);
  x.objc.setDispatch({copy: async value => value && copy, release: async value => { released.push(value); }, pollMain: async () => {}});
  assert.equal(await x.f('_ABAddressBookGetAuthorizationStatus'), 2);
  assert.equal(await x.f('_ABAddressBookCreateWithOptions', 0, out), 0);
  assert.equal(await x.send(x.read(out),'code'), 1);
  assert.equal(await x.text(await x.send(x.read(out),'domain')), 'ABAddressBookErrorDomain');
  assert.equal(await x.f('_ABAddressBookCreateWithOptions', 0, 0), 0);
  let code, domain;
  x.state.onCall = async ([, , error]) => { code = await x.send(error,'code'); domain = await x.text(await x.send(error,'domain')); };
  await x.f('_ABAddressBookRequestAccessWithCompletion', 0, block);
  assert.equal(x.calls.length, 0);
  await x.turn();
  const [[pc, [target, granted]]] = x.calls;
  assert.deepEqual([pc, target, granted], [Guest.Block, copy, 0]);
  assert.deepEqual([code, domain], [1, 'ABAddressBookErrorDomain']);
  assert.ok(released.includes(copy));
  x.state.onCall = undefined;
  x.calls.length = 0;
  await x.f('_ABAddressBookRequestAccessWithCompletion', 0, 0);
  await x.turn();
  assert.equal(x.calls.length, 0);
});

test('AVAudioSession answers microphone permission with NO on a later run loop turn', async t => {
  const x = await services(t, [], (cpu, heap) => ({audio: audioImports(cpu, heap, async () => 0, () => ({sampleRate: 44100}), pumpedThreads())})), block = x.heap.zero(20), copy = x.heap.zero(20);
  x.write(copy + 12, Guest.Block);
  x.objc.setDispatch({copy: async value => value && copy, release: async () => {}, pollMain: async () => {}});
  const session = await x.send(x.cls('AVAudioSession'),'sharedInstance');
  await x.send(session,'requestRecordPermission:',block);
  assert.equal(x.calls.length, 0);
  await x.turn();
  const [[pc, [target, granted]]] = x.calls;
  assert.deepEqual([pc, target, granted], [Guest.Block, copy, 0]);
});

/** Installs a dispatch service whose block copy is `copy` and that records what the host enqueues. */
function fakeDispatch(x, copy = 0) {
  const queued = [], retained = [], released = [];
  if (copy) x.write(copy + 12, Guest.Block);
  x.objc.setDispatch({
    copy: async value => value && (copy || value), release: async () => {}, pollMain: async () => {},
    enqueueFunction: (queue, fn, args) => queued.push([queue, fn, args]),
    retainQueue: queue => retained.push(queue),
    releaseQueue: async queue => { released.push(queue); },
  });
  return {queued, retained, released};
}

test('reachability calls back on its dispatch queue once and stops when the queue is cleared', async t => {
  const x = await services(t), {queued, retained, released} = fakeDispatch(x), queue = 0x5150, callback = 0x7777, info = 0x1234;
  const reachability = name => x.f('_SCNetworkReachabilityCreateWithName', 0, x.heap.string(name));
  const local = await reachability('localhost'), context = x.heap.zero(16);
  x.write(context + 4, info);
  assert.equal(await x.f('_SCNetworkReachabilitySetCallback', local, callback, context), 1);
  assert.equal(await x.f('_SCNetworkReachabilitySetDispatchQueue', local, queue), 1);
  assert.deepEqual(queued, [[queue, callback, [local, 0x30002, info]]]);
  assert.equal(await x.f('_SCNetworkReachabilitySetDispatchQueue', local, 0x99), 0);
  assert.equal(await x.f('_SCNetworkReachabilityScheduleWithRunLoop', local, 1, 2), 0);
  assert.equal(await x.f('_SCNetworkReachabilitySetDispatchQueue', local, 0), 1);
  assert.deepEqual([retained, released], [[queue], [queue]]);
  assert.equal(await x.f('_SCNetworkReachabilitySetDispatchQueue', local, 0), 0);
  assert.equal(await x.f('_SCNetworkReachabilityScheduleWithRunLoop', local, 1, 2), 1);
  assert.equal(await x.f('_SCNetworkReachabilitySetDispatchQueue', local, queue), 0);
  queued.length = 0;
  const remote = await reachability('example.com');
  await x.f('_SCNetworkReachabilitySetCallback', remote, callback, 0);
  await x.f('_SCNetworkReachabilitySetDispatchQueue', remote, queue);
  assert.deepEqual(queued, [[queue, callback, [remote, 0, 0]]]);
  assert.equal(await x.f('_SCNetworkReachabilityGetTypeID'), 0x5343);
});

test('reachability address pairs use the remote address and a failing call sets the SC error', async t => {
  const x = await services(t), address = octets => { const sockaddr = x.heap.zero(16); x.cpu.write(sockaddr, Uint8Array.of(16, 2, 0, 0, ...octets)); return sockaddr; };
  assert.equal(await x.f('_SCError'), 0);
  const pair = await x.f('_SCNetworkReachabilityCreateWithAddressPair', 0, address([10, 0, 0, 1]), address([127, 0, 0, 1])), flags = x.heap.zero(4);
  assert.equal(await x.f('_SCNetworkReachabilityGetFlags', pair, flags), 1);
  assert.equal(x.read(flags), 0x30002);
  assert.equal(await x.f('_SCNetworkReachabilityCreateWithAddressPair', 0, 0, 0), 0);
  assert.equal(await x.f('_SCError'), 1002);
  assert.equal(readString(x.cpu, await x.f('_SCErrorString', 1002)), 'Invalid argument');
  assert.equal(readString(x.cpu, await x.f('_SCErrorString', 4001)), 'Network reachability cannot be determined');
  const error = await x.f('_SCCopyLastError');
  assert.equal(await x.send(error, 'code'), 1002);
  assert.equal(await x.text(await x.send(error, 'domain')), 'com.apple.SystemConfiguration');
  for (const name of ['_CNCopySupportedInterfaces', '_CNMarkPortalOnline', '_CNMarkPortalOffline']) assert.equal(await x.f(name, 0), 0, name);
  assert.equal(await x.f('_CNCopyCurrentNetworkInfo', 0), 0);
  assert.equal(await x.f('_CNSetSupportedSSIDs', 0), 0);
});

test('coordinates are made through the result pointer and validated by range', async t => {
  const x = await services(t), out = x.heap.zero(16);
  await x.f('_CLLocationCoordinate2DMake', out, ...words(-33.87), ...words(151.21));
  assert.deepEqual([...new Float64Array(x.cpu.read(out, 16).slice().buffer)], [-33.87, 151.21]);
  const valid = (latitude, longitude) => x.f('_CLLocationCoordinate2DIsValid', ...words(latitude), ...words(longitude));
  assert.deepEqual(await Promise.all([valid(90, -180), valid(-90, 180), valid(0, 0)]), [1, 1, 1]);
  assert.deepEqual(await Promise.all([valid(90.5, 0), valid(0, -180.5), valid(NaN, 0)]), [0, 0, 0]);
});

test('circular regions keep their values and contain coordinates within the radius', async t => {
  const x = await services(t), identifier = await x.str('home');
  const region = await x.make('CLCircularRegion', 'initWithCenter:radius:identifier:', ...words(52.37), ...words(4.9), ...words(1000), identifier);
  const contains = (latitude, longitude) => x.send(region, 'containsCoordinate:', ...words(latitude), ...words(longitude));
  assert.deepEqual([await contains(52.375, 4.9), await contains(52.5, 4.9)], [1, 0]);
  assert.equal(await x.text(await x.send(region, 'identifier')), 'home');
  assert.equal(double(await x.send(region, 'radius')), 1000);
  assert.deepEqual([await x.send(region, 'notifyOnEntry'), await x.send(region, 'notifyOnExit')], [1, 1]);
  await x.send(region, 'setNotifyOnEntry:', 0);
  assert.equal(await x.send(region, 'notifyOnEntry'), 0);
  const out = x.heap.zero(16);
  await x.f('_objc_msgSend_stret', out, region, x.sel('center'));
  assert.deepEqual([...new Float64Array(x.cpu.read(out, 16).slice().buffer)], [52.37, 4.9]);
  const beacon = await x.make('CLBeaconRegion', 'initWithProximityUUID:major:minor:identifier:', await x.str('uuid'), 7, 9, identifier);
  assert.deepEqual([await x.send(await x.send(beacon, 'major'), 'intValue'), await x.send(await x.send(beacon, 'minor'), 'intValue')], [7, 9]);
  assert.equal(await x.send(beacon, 'containsCoordinate:', ...words(52.37), ...words(4.9)), 0);
  assert.equal(await x.send(x.cls('CLLocationManager'), 'isRangingAvailable'), 0);
});

test('geocoding completes later with a network error, or a cancellation, and no placemarks', async t => {
  const x = await services(t), block = x.heap.zero(20), copy = x.heap.zero(20);
  fakeDispatch(x, copy);
  const geocoder = await x.make('CLGeocoder'), errors = [];
  x.state.onCall = async ([, placemarks, error]) => { errors.push([placemarks, await x.send(error, 'code'), await x.text(await x.send(error, 'domain'))]); };
  assert.equal(await x.send(geocoder, 'isGeocoding'), 0);
  await x.send(geocoder, 'geocodeAddressString:completionHandler:', await x.str('Amsterdam'), block);
  assert.equal(await x.send(geocoder, 'isGeocoding'), 1);
  assert.equal(x.calls.length, 0);
  await x.turn();
  assert.deepEqual(errors, [[0, 2, 'kCLErrorDomain']]);
  assert.equal(await x.send(geocoder, 'isGeocoding'), 0);
  const location = await x.make('CLLocation', 'initWithLatitude:longitude:', ...words(1), ...words(2));
  await x.send(geocoder, 'reverseGeocodeLocation:completionHandler:', location, block);
  await x.send(geocoder, 'cancelGeocode');
  await x.turn();
  assert.deepEqual(errors[1], [0, 10, 'kCLErrorDomain']);
  assert.equal(await x.send(geocoder, 'isGeocoding'), 0);
  const placemark = await x.make('CLPlacemark');
  assert.equal(await x.send(placemark, 'locality'), 0);
});

test('a device with no SIM has no carrier, radio technology or call, and keeps its handlers', async t => {
  const x = await services(t), copy = x.heap.zero(20), block = x.heap.zero(20);
  fakeDispatch(x, copy);
  const info = await x.make('CTTelephonyNetworkInfo');
  assert.deepEqual([await x.send(info, 'subscriberCellularProvider'), await x.send(info, 'currentRadioAccessTechnology')], [0, 0]);
  await x.send(info, 'setSubscriberCellularProviderDidUpdateNotifier:', block);
  assert.equal(await x.send(info, 'subscriberCellularProviderDidUpdateNotifier'), copy);
  const center = await x.make('CTCallCenter');
  await x.send(center, 'setCallEventHandler:', block);
  assert.deepEqual([await x.send(center, 'currentCalls'), await x.send(center, 'callEventHandler')], [0, copy]);
  const carrier = await x.make('CTCarrier');
  assert.deepEqual([await x.send(carrier, 'carrierName'), await x.send(carrier, 'allowsVOIP')], [0, 0]);
  const subscriber = await x.send(x.cls('CTSubscriberInfo'), 'subscriber');
  assert.notEqual(subscriber, 0);
  assert.equal(await x.send(subscriber, 'carrierToken'), 0);
  await x.turn();
  assert.equal(x.calls.length, 0);
});

test('social and Twitter requests fail for want of an account; composers are never available', async t => {
  const x = await services(t), copy = x.heap.zero(20), block = x.heap.zero(20);
  fakeDispatch(x, copy);
  const url = await x.send(x.cls('NSURL'), 'URLWithString:', await x.str('https://example.com/post'));
  const service = await x.str('com.apple.social.twitter');
  const social = await x.send(x.cls('SLRequest'), 'requestForServiceType:requestMethod:URL:parameters:', service, 1, url, 0);
  const twitter = await x.make('TWRequest', 'initWithURL:parameters:requestMethod:', url, 0, 1);
  const failures = [];
  x.state.onCall = async ([, data, response, error]) => { failures.push([data, response, await x.send(error, 'code'), await x.text(await x.send(error, 'domain'))]); };
  for (const request of [social, twitter]) {
    assert.deepEqual([await x.send(request, 'URL'), await x.send(request, 'requestMethod'), await x.send(request, 'account')], [url, 1, 0]);
    await x.send(request, 'performRequestWithHandler:', block);
  }
  assert.equal(x.calls.length, 0);
  await x.turn();
  assert.deepEqual(failures, [[0, 0, 6, 'com.apple.accounts'], [0, 0, 6, 'com.apple.accounts']]);
  assert.equal(await x.send(social, 'preparedURLRequest'), 0);
  assert.equal(await x.send(twitter, 'signedURLRequest'), 0);
  const composer = x.cls('SLComposeViewController');
  assert.equal(await x.send(composer, 'isAvailableForServiceType:', service), 0);
  const made = await x.send(composer, 'composeViewControllerForServiceType:', service);
  assert.equal(await x.text(await x.send(made, 'serviceType')), 'com.apple.social.twitter');
  assert.equal(await x.send(composer, 'composeViewControllerForServiceType:', await x.str('com.example.unknown')), 0);
});

test('the iAd client reports that no install was attributed to an ad', async t => {
  const x = await services(t), copy = x.heap.zero(20), block = x.heap.zero(20);
  fakeDispatch(x, copy);
  const client = await x.send(x.cls('ADClient'), 'sharedClient');
  assert.notEqual(client, 0);
  assert.equal(await x.send(x.cls('ADClient'), 'sharedClient'), client);
  await x.send(client, 'determineAppInstallationAttributionWithCompletionHandler:', block);
  assert.equal(x.calls.length, 0);
  await x.turn();
  assert.deepEqual(x.calls, [[Guest.Block, [copy, 0]]]);
  await x.send(client, 'addClientToSegments:replaceExisting:', 0, 1);
});

test('only a type the app exports has the app bundle as its declaring bundle', async t => {
  const x = await services(t, [], {}, {UTExportedTypeDeclarations: [{UTTypeIdentifier: 'com.test.save'}, 'ignored']});
  const declaring = async identifier => x.f('_UTTypeCopyDeclaringBundleURL', await x.str(identifier));
  assert.equal(await declaring('public.jpeg'), 0);
  assert.equal(await declaring('com.test.other'), 0);
  const url = await declaring('COM.TEST.SAVE');
  const main = await x.send(await x.send(x.cls('NSBundle'), 'mainBundle'), 'bundleURL');
  assert.notEqual(url, 0);
  assert.equal(await x.text(await x.send(url, 'path')), await x.text(await x.send(main, 'path')));
});

test('event store reports denied access, has no data and refuses every change', async t => {
  const x = await services(t), block = x.heap.zero(20), copy = x.heap.zero(20), error = x.heap.zero(4);
  x.write(copy + 12, Guest.Block);
  x.objc.setDispatch({copy: async value => value && copy, release: async () => {}, pollMain: async () => {}});
  const cls = x.cls('EKEventStore'), store = await x.make('EKEventStore');
  assert.equal(await x.send(cls,'authorizationStatusForEntityType:',0), 2);
  const count = async (self, ...rest) => x.send(await x.send(store, self, ...rest),'count');
  assert.equal(await count('calendarsForEntityType:',0), 0);
  assert.equal(await count('sources'), 0);
  const start = await x.send(x.cls('NSDate'),'date'), predicate = await x.send(store,'predicateForEventsWithStartDate:endDate:calendars:',start,start,0);
  assert.ok(predicate);
  assert.equal(await x.send(predicate,'evaluateWithObject:',start), 0);
  assert.equal(await count('eventsMatchingPredicate:',predicate), 0);
  assert.equal(await x.send(store,'eventWithIdentifier:',await x.str('1')), 0);
  const event = await x.send(x.cls('EKEvent'),'eventWithEventStore:',store), reminder = await x.send(x.cls('EKReminder'),'reminderWithEventStore:',store);
  const calendar = await x.send(x.cls('EKCalendar'),'calendarForEntityType:eventStore:',1,store);
  for (const [selector, ...args] of [['saveEvent:span:commit:error:',event,0,1],['removeEvent:span:error:',event,0],['saveReminder:commit:error:',reminder,1],['removeReminder:commit:error:',reminder,1],['saveCalendar:commit:error:',calendar,1],['commit:']]) {
    x.write(error, 0);
    assert.equal(await x.send(store,selector,...args,error), 0, selector);
    assert.equal(await x.send(x.read(error),'code'), 29, selector);
    assert.equal(await x.text(await x.send(x.read(error),'domain')), 'EKErrorDomain');
  }
  await x.send(store,'requestAccessToEntityType:completion:',0,block);
  assert.equal(x.calls.length, 0);
  await x.turn();
  assert.deepEqual(x.calls, [[Guest.Block, [copy, 0, 0]]]);
  x.calls.length = 0;
  await x.send(store,'fetchRemindersMatchingPredicate:completion:',await x.send(store,'predicateForRemindersInCalendars:',0),block);
  let reminders;
  x.state.onCall = async ([, list]) => { reminders = await x.send(list,'count'); };
  await x.turn();
  assert.equal(reminders, 0);
});

test('calendar items, events, reminders and calendars store their properties', async t => {
  const x = await services(t), store = await x.make('EKEventStore');
  const event = await x.send(x.cls('EKEvent'),'eventWithEventStore:',store), alarm = await x.send(await x.send(x.cls('NSObject'),'alloc'),'init');
  assert.equal(await x.send(event,'hasAlarms'), 0);
  assert.equal(await x.send(event,'alarms'), 0);
  await x.send(event,'addAlarm:',alarm);
  assert.equal(await x.send(event,'hasAlarms'), 1);
  assert.equal(await x.send(await x.send(event,'alarms'),'count'), 1);
  await x.send(event,'removeAlarm:',alarm);
  assert.equal(await x.send(event,'hasAlarms'), 0);
  await x.send(event,'setAlarms:',await x.array([alarm]));
  assert.equal(await x.send(event,'hasAlarms'), 1);
  const url = await x.send(x.cls('NSURL'),'URLWithString:',await x.str('http://a.example/'));
  await x.send(event,'setURL:',url); await x.send(event,'setNotes:',await x.str('n')); await x.send(event,'setAllDay:',1);
  assert.equal(await x.send(event,'URL'), url);
  assert.deepEqual([await x.send(event,'hasNotes'), await x.send(event,'isAllDay'), await x.send(event,'eventIdentifier')], [1, 1, 0]);
  const id = await x.text(await x.send(event,'calendarItemIdentifier'));
  assert.equal(await x.text(await x.send(event,'calendarItemIdentifier')), id);
  const early = await x.send(x.cls('NSDate'),'dateWithTimeIntervalSince1970:',...words(1)), late = await x.send(x.cls('NSDate'),'dateWithTimeIntervalSince1970:',...words(2));
  const other = await x.send(x.cls('EKEvent'),'eventWithEventStore:',store);
  await x.send(event,'setStartDate:',early); await x.send(other,'setStartDate:',late);
  assert.equal(await x.send(event,'compareStartDateWithEvent:',other) | 0, -1);
  const reminder = await x.send(x.cls('EKReminder'),'reminderWithEventStore:',store);
  await x.send(reminder,'setPriority:',5); await x.send(reminder,'setCompleted:',1); await x.send(reminder,'setTitle:',await x.str('Buy'));
  assert.deepEqual([await x.send(reminder,'priority'), await x.send(reminder,'isCompleted')], [5, 1]);
  assert.equal(await x.text(await x.send(reminder,'title')), 'Buy');
  const calendar = await x.send(x.cls('EKCalendar'),'calendarForEntityType:eventStore:',1,store);
  await x.send(calendar,'setTitle:',await x.str('Work'));
  assert.equal(await x.text(await x.send(calendar,'title')), 'Work');
  assert.equal(await x.send(calendar,'allowedEntityTypes'), 2);
  assert.equal(await x.send(await x.send(x.cls('EKCalendar'),'calendarWithEventStore:',store),'allowedEntityTypes'), 1);
  for (const object of [event, other, reminder, calendar, alarm]) await x.send(object,'release');
});

test('a reachability callback set while the old context is released replaces it', async t => {
  const x = await services(t), released = [], RELEASE = 0x7780;
  let again;
  x.state.onCall = async ([info]) => { released.push(info); const next = again; again = undefined; await next?.(); };
  const {queued} = fakeDispatch(x), local = await x.f('_SCNetworkReachabilityCreateWithName', 0, x.heap.string('localhost'));
  const set = info => { const context = x.heap.zero(20); x.write(context + 4, info); x.write(context + 12, RELEASE); return x.f('_SCNetworkReachabilitySetCallback', local, 0x7777, context); };
  await set(1);
  again = () => set(3);
  await set(2);
  assert.deepEqual(released, [1, 2]);
  await x.f('_SCNetworkReachabilitySetDispatchQueue', local, 0x5150);
  assert.deepEqual(queued.map(([,, args]) => args[2]), [3]);
});

test('a stream client set while the old one is released replaces it', async t => {
  const x = await services(t), released = [], stream = await x.f('_CFReadStreamCreateForHTTPRequest', 0, await x.f('_CFHTTPMessageCreateEmpty', 0, 1));
  const set = info => { const context = x.heap.zero(20); x.write(context + 4, info); x.write(context + 12, 0x7780); return x.f('_CFReadStreamSetClient', stream, 8, 0x7777, context); };
  let again = () => set(3);
  x.state.onCall = async ([info]) => { released.push(info); const next = again; again = undefined; await next?.(); };
  await set(1);
  await set(2);
  await set(4);
  assert.deepEqual(released, [1, 2, 3]);
});
