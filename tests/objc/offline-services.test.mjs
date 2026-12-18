import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';
import {audioImports} from '../../src/runtime/audio/units/audio.ts';
import {doubleBits} from '../../src/runtime/ios/abi/scalars.ts';

const Guest = {Launch:0x6ff0, Ended:0x7000, Block:0x7011};
const words = value => { const bits = doubleBits(value); return [Number(bits & 0xffffffffn), Number(bits >> 32n)]; };
const double = bits => new DataView(new BigUint64Array([bits]).buffer).getFloat64(0, true);

/** Runs an app whose delegate records every callback, with helpers for blocks and instances. */
async function services(t, selectors = [], options = {}) {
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
  }, new Map(), options, {graphics: () => ({canvas:Object.assign(new EventTarget(),{style:{}})}), signal:stop.signal});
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
  const x = await services(t), store = await x.make('ACAccountStore');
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
  const x = await services(t), block = x.heap.zero(20), copy = x.heap.zero(20), released = [], out = x.heap.zero(4);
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
  const x = await services(t, [], (cpu, heap) => ({audio: audioImports(cpu, heap, async () => 0, () => ({sampleRate: 44100}))})), block = x.heap.zero(20), copy = x.heap.zero(20);
  x.write(copy + 12, Guest.Block);
  x.objc.setDispatch({copy: async value => value && copy, release: async () => {}, pollMain: async () => {}});
  const session = await x.send(x.cls('AVAudioSession'),'sharedInstance');
  await x.send(session,'requestRecordPermission:',block);
  assert.equal(x.calls.length, 0);
  await x.turn();
  const [[pc, [target, granted]]] = x.calls;
  assert.deepEqual([pc, target, granted], [Guest.Block, copy, 0]);
});
