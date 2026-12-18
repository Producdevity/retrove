import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {Guest, serviceApp} from './service-app.mjs';

const NOT_AUTHENTICATED = 6;

/** Calls `selector` with a completion block and returns the arguments the block received. */
async function completion(x, receiver, selector, blockPosition, ...leading) {
  const {pointer} = x.block();
  let received;
  x.hooks.set(Guest.Block, async args => {
    const error = args.at(-1);
    received = {leading: args.slice(1, -1), error: [await x.send(error,'code'), await x.text(await x.send(error,'domain'))]};
  });
  const args = [...leading];
  args.splice(blockPosition, 0, pointer);
  await x.send(receiver, selector, ...args);
  await x.turn();
  x.hooks.delete(Guest.Block);
  return received;
}

test('network requests that need a player report that none is signed in', async t => {
  const x = await serviceApp(t), local = await x.send(x.cls('GKLocalPlayer'),'localPlayer');
  const cases = [
    [local, 'loadChallengableFriendsWithCompletionHandler:', 0, 1],
    [local, 'loadDefaultLeaderboardIdentifierWithCompletionHandler:', 0, 1],
    [local, 'generateIdentityVerificationSignatureWithCompletionHandler:', 0, 5],
    [local, 'setDefaultLeaderboardIdentifier:completionHandler:', 1, 0, await x.str('weekly')],
    [x.cls('GKLeaderboard'), 'loadLeaderboardsWithCompletionHandler:', 0, 1],
    [x.cls('GKLeaderboardSet'), 'loadLeaderboardSetsWithCompletionHandler:', 0, 1],
    [x.cls('GKChallenge'), 'loadReceivedChallengesWithCompletionHandler:', 0, 1],
    [x.cls('GKAchievement'), 'reportAchievements:withCompletionHandler:', 1, 0, await x.array([])],
    [x.cls('GKTurnBasedMatch'), 'loadMatchesWithCompletionHandler:', 0, 1],
    [x.cls('GKTurnBasedMatch'), 'loadMatchWithID:withCompletionHandler:', 1, 1, await x.str('m')],
    [await x.make('GKTurnBasedMatch'), 'endTurnWithNextParticipants:turnTimeout:matchData:completionHandler:', 4, 0, await x.array([]), 0, 0, 0],
    [await x.make('GKTurnBasedMatch'), 'sendExchangeToParticipants:data:localizableMessageKey:arguments:timeout:completionHandler:', 6, 1, 0, 0, 0, 0, 0, 0],
    [await x.send(x.cls('GKMatchmaker'),'sharedMatchmaker'), 'queryActivityWithCompletionHandler:', 0, 1],
  ];
  for (const [receiver, selector, position, nils, ...rest] of cases) {
    const received = await completion(x, receiver, selector, position, ...rest);
    assert.ok(received, selector);
    assert.deepEqual(received.leading, new Array(nils).fill(0), selector);
    assert.deepEqual(received.error, [NOT_AUTHENTICATED, 'GKErrorDomain'], selector);
  }
});

test('the sign-in handler can be read back and nobody is signed in', async t => {
  const x = await serviceApp(t), local = await x.send(x.cls('GKLocalPlayer'),'localPlayer');
  assert.equal(await x.send(local,'authenticateHandler'), 0);
  const {pointer} = x.block();
  await x.send(local,'setAuthenticateHandler:',pointer);
  await x.turn();
  assert.notEqual(await x.send(local,'authenticateHandler'), 0);
  await x.send(local,'registerListener:',x.state.observer);
  await x.send(local,'unregisterAllListeners');
});

test('achievements and scores made for a player keep what they were given', async t => {
  const x = await serviceApp(t);
  const achievement = await x.make('GKAchievement','initWithIdentifier:forPlayer:',await x.str('a1'),await x.str('G:123'));
  assert.equal(await x.text(await x.send(achievement,'playerID')), 'G:123');
  assert.equal(await x.send(achievement,'lastReportedDate'), 0);
  assert.equal(await x.send(achievement,'challengeComposeControllerWithPlayers:message:completionHandler:',0,0,0), 0);
  const score = await x.make('GKScore','initWithLeaderboardIdentifier:forPlayer:',await x.str('top'),await x.str('G:123'));
  assert.equal(await x.text(await x.send(score,'leaderboardIdentifier')), 'top');
});

test('match requests keep their invitation settings', async t => {
  const x = await serviceApp(t), request = await x.make('GKMatchRequest');
  assert.equal(await x.send(x.cls('GKMatchRequest'),'maxPlayersAllowedForMatchOfType:',0), 4);
  assert.equal(await x.send(x.cls('GKMatchRequest'),'maxPlayersAllowedForMatchOfType:',2), 16);
  await x.send(request,'setInviteMessage:',await x.str('join'));
  await x.send(request,'setDefaultNumberOfPlayers:',3);
  assert.equal(await x.text(await x.send(request,'inviteMessage')), 'join');
  assert.equal(await x.send(request,'defaultNumberOfPlayers'), 3);
  const {pointer} = x.block();
  await x.send(request,'setInviteeResponseHandler:',pointer);
  assert.notEqual(await x.send(request,'inviteeResponseHandler'), 0);
  await x.send(request,'setInviteeResponseHandler:',0);
  assert.equal(await x.send(request,'inviteeResponseHandler'), 0);
  await x.send(request,'release');
});

test('turn-based and challenge singletons keep their delegate', async t => {
  const x = await serviceApp(t);
  for (const [name, selector] of [['GKTurnBasedEventHandler','sharedTurnBasedEventHandler'],['GKChallengeEventHandler','challengeEventHandler']]) {
    const shared = await x.send(x.cls(name), selector);
    assert.equal(await x.send(x.cls(name), selector), shared);
    await x.send(shared,'setDelegate:',x.state.observer);
    assert.equal(await x.send(shared,'delegate'), x.state.observer);
  }
  const participant = await x.make('GKTurnBasedParticipant');
  await x.send(participant,'setMatchOutcome:',3);
  assert.equal(await x.send(participant,'matchOutcome'), 3);
});

test('the turn-based and friend request screens close when shown', async t => {
  const screens = {
    GKTurnBasedMatchmakerViewController: ['setTurnBasedMatchmakerDelegate:','turnBasedMatchmakerViewController:didFailWithError:'],
    GKFriendRequestComposeViewController: ['setComposeViewDelegate:','friendRequestComposeViewControllerDidFinish:'],
  };
  const x = await serviceApp(t, Object.values(screens).map(([, selector]) => selector));
  for (const [name, [setter, selector]] of Object.entries(screens)) {
    x.calls.length = 0;
    const screen = await x.make(name);
    await x.send(screen, setter, x.state.observer);
    await x.send(x.state.root,'presentModalViewController:animated:',screen,0);
    await x.turn();
    assert.equal(x.calls.length, 1, name);
    const [pc, [self, command, sender, detail]] = x.calls[0];
    assert.deepEqual([self, command, sender], [x.state.observer, x.sel(selector), screen]);
    if (selector.includes('Error')) assert.equal(await x.send(detail,'code'), NOT_AUTHENTICATED);
    await x.send(x.state.root,'dismissModalViewControllerAnimated:',0);
    await x.send(screen,'release');
    await x.turn();
  }
});

test('a peer-to-peer session never becomes available', async t => {
  const x = await serviceApp(t, ['session:didFailWithError:','session:connectionWithPeerFailed:withError:']);
  const session = await x.make('GKSession','initWithSessionID:displayName:sessionMode:',await x.str('chat'),await x.str('Me'),2);
  assert.equal(await x.text(await x.send(session,'sessionID')), 'chat');
  assert.equal(await x.send(session,'sessionMode'), 2);
  await x.send(session,'setDelegate:',x.state.observer);
  const codes = [];
  x.hooks.set(x.selectorFor(0), async args => { codes.push([await x.send(args[3],'code'), await x.text(await x.send(args[3],'domain'))]); });
  x.hooks.set(x.selectorFor(1), async args => { codes.push([await x.send(args[4],'code')]); });
  await x.send(session,'setAvailable:',1);
  assert.equal(await x.send(session,'isAvailable'), 0);
  await x.send(session,'connectToPeer:withTimeout:',await x.str('peer'),0,0);
  await x.turn();
  assert.deepEqual(x.calls.map(([, [, command]]) => command), [x.sel('session:didFailWithError:'), x.sel('session:connectionWithPeerFailed:withError:')]);
  assert.deepEqual(codes, [[30509, 'com.apple.gamekit.GKSessionErrorDomain'], [30501]]);
  assert.equal(await x.send(await x.send(session,'peersWithConnectionState:',0),'count'), 0);
  const out = x.heap.zero(4);
  assert.equal(await x.send(session,'sendDataToAllPeers:withDataMode:error:',0,0,out), 0);
  assert.equal(await x.send(x.read(out),'code'), 30508);
  await x.send(session,'release');
});

test('the peer picker reports cancellation and voice chat is not allowed', async t => {
  const x = await serviceApp(t, ['peerPickerControllerDidCancel:']);
  const picker = await x.make('GKPeerPickerController');
  await x.send(picker,'setDelegate:',x.state.observer);
  await x.send(picker,'show');
  await x.turn();
  assert.deepEqual(x.calls.map(([, [, command, sender]]) => [command, sender]), [[x.sel('peerPickerControllerDidCancel:'), picker]]);
  assert.equal(await x.send(x.cls('GKVoiceChat'),'isVoIPAllowed'), 0);
  const service = await x.send(x.cls('GKVoiceChatService'),'defaultVoiceChatService');
  await x.send(service,'setMicrophoneMuted:',1);
  assert.equal(await x.send(service,'isMicrophoneMuted'), 1);
  const out = x.heap.zero(4);
  assert.equal(await x.send(service,'startVoiceChatWithParticipantID:error:',await x.str('p'),out), 0);
  assert.equal(await x.text(await x.send(x.read(out),'domain')), 'GKVoiceChatServiceErrorDomain');
});

test('banners finish at once and the timeout constants hold their values', async t => {
  const x = await serviceApp(t), {pointer} = x.block();
  let called = 0;
  x.hooks.set(Guest.Block, async () => { called += 1; });
  await x.send(x.cls('GKNotificationBanner'),'showBannerWithTitle:message:completionHandler:',await x.str('t'),await x.str('m'),pointer);
  await x.turn();
  assert.equal(called, 1);
  const double = name => new DataView(x.cpu.read(x.objc.resolveData(name), 8).slice().buffer).getFloat64(0, true);
  assert.deepEqual([double('_GKTurnTimeoutDefault'), double('_GKTurnTimeoutNone'), double('_GKExchangeTimeoutNone')], [604800, -1, -1]);
  assert.equal(await x.text(x.read(x.objc.resolveData('_GKSessionErrorDomain'))), 'com.apple.gamekit.GKSessionErrorDomain');
});
