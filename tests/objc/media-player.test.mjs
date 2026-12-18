import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';

const Guest = {Launch:0x6ff0, Cancelled:0x7000};

/** Runs an app whose delegate records every picker callback. */
async function player(t) {
  const calls = [], stop = new AbortController(), state = {observer:0, root:0};
  const x = await fixture(t, async (pc, args) => {
    if (pc === Guest.Launch) {
      state.observer = args[0];
      const window = await x.send(await x.send(x.cls('UIWindow'),'alloc'),'init');
      state.root = await x.send(await x.send(x.cls('UIViewController'),'alloc'),'init');
      await x.send(window,'setRootViewController:',state.root);
      await x.send(window,'makeKeyAndVisible');
      return 1;
    }
    calls.push([pc, args]);
    return 0;
  }, new Map(), {}, {graphics: () => ({canvas:Object.assign(new EventTarget(),{style:{}})}), signal:stop.signal});
  const values = guestValues(x);
  const delegate = x.instance('Observer', [['application:didFinishLaunchingWithOptions:',Guest.Launch],['mediaPickerDidCancel:',Guest.Cancelled]]);
  x.install({'__objc_classlist':[delegate]});
  const running = x.f('_UIApplicationMain',1,0,0,await values.str('Observer')).catch(error => { if (!stop.signal.aborted) throw error; });
  const turn = () => Promise.race([running, new Promise(resolve => setTimeout(resolve, 80))]);
  t.onTestFinished(async () => { stop.abort(); await running; });
  await turn();
  const make = async (name, initializer = 'init', ...args) => x.send(await x.send(x.cls(name),'alloc'), initializer, ...args);
  return {...x, ...values, calls, turn, state, make};
}

test('the remote command center keeps one disabled command per control', async t => {
  const x = await player(t), center = await x.send(x.cls('MPRemoteCommandCenter'),'sharedCommandCenter');
  assert.equal(await x.send(x.cls('MPRemoteCommandCenter'),'sharedCommandCenter'), center);
  const play = await x.send(center,'playCommand');
  assert.equal(await x.send(center,'playCommand'), play);
  assert.notEqual(await x.send(center,'pauseCommand'), play);
  assert.equal(await x.send(play,'isEnabled'), 0);
  await x.send(play,'setEnabled:',1);
  assert.equal(await x.send(play,'isEnabled'), 1);
  const skip = await x.send(center,'skipForwardCommand');
  const intervals = await x.array([await x.number(15)]);
  await x.send(skip,'setPreferredIntervals:',intervals);
  assert.equal(await x.send(skip,'preferredIntervals'), intervals);
  const rating = await x.send(center,'ratingCommand');
  assert.equal(await x.send(rating,'maximumRating'), 0x40a00000);
});

test('a command keeps handler targets until they are removed', async t => {
  const x = await player(t), center = await x.send(x.cls('MPRemoteCommandCenter'),'sharedCommandCenter');
  const command = await x.send(center,'nextTrackCommand'), block = x.heap.zero(20), released = [];
  x.objc.setDispatch({copy: async value => value, release: async value => { released.push(value); }, pollMain: async () => {}});
  const first = await x.send(command,'addTargetWithHandler:',block);
  assert.notEqual(first, 0);
  await x.send(command,'addTargetWithHandler:',block);
  await x.send(command,'removeTarget:',first);
  assert.equal(released.length, 1);
  await x.send(command,'removeTarget:',0);
  assert.equal(released.length, 2);
  await x.send(command,'addTarget:action:',x.state.observer,x.sel('play:'));
  await x.send(command,'removeTarget:action:',x.state.observer,x.sel('play:'));
  assert.equal(released.length, 2);
});

test('now playing information is stored as a copy', async t => {
  const x = await player(t), center = await x.send(x.cls('MPNowPlayingInfoCenter'),'defaultCenter');
  assert.equal(await x.send(x.cls('MPNowPlayingInfoCenter'),'defaultCenter'), center);
  assert.equal(await x.send(center,'nowPlayingInfo'), 0);
  const info = await x.send(x.cls('NSMutableDictionary'),'dictionary');
  await x.send(info,'setObject:forKey:',await x.str('Song'),await x.str('title'));
  await x.send(center,'setNowPlayingInfo:',info);
  await x.send(info,'removeAllObjects');
  const stored = await x.send(center,'nowPlayingInfo');
  assert.equal(await x.send(stored,'count'), 1);
  assert.equal(await x.text(await x.send(stored,'objectForKey:',await x.str('title'))), 'Song');
  await x.send(center,'setNowPlayingInfo:',0);
  assert.equal(await x.send(center,'nowPlayingInfo'), 0);
});

test('the media property constants hold the keys Apple documents', async t => {
  const x = await player(t);
  for (const [symbol, key] of [['_MPMediaItemPropertyTitle','title'],['_MPMediaItemPropertyPlaybackDuration','playbackDuration'],['_MPMediaItemPropertyAlbumPersistentID','albumPersistentID'],['_MPMediaEntityPropertyPersistentID','persistentID'],['_MPNowPlayingInfoPropertyElapsedPlaybackTime','MPNowPlayingInfoPropertyElapsedPlaybackTime']])
    assert.equal(await x.text(x.read(x.objc.resolveData(symbol))), key, symbol);
  const item = x.cls('MPMediaItem');
  assert.equal(await x.text(await x.send(item,'titlePropertyForGroupingType:',1)), 'albumTitle');
  assert.equal(await x.text(await x.send(item,'persistentIDPropertyForGroupingType:',7)), 'podcastPersistentID');
  assert.equal(await x.text(await x.send(item,'titlePropertyForGroupingType:',6)), 'name');
  assert.equal(await x.send(item,'canFilterByProperty:',await x.str('title')), 1);
  assert.equal(await x.send(item,'canFilterByProperty:',await x.str('playbackDuration')), 0);
});

test('queries match nothing and keep the predicates they were given', async t => {
  const x = await player(t), songs = await x.send(x.cls('MPMediaQuery'),'songsQuery');
  assert.equal(await x.send(songs,'items'), 0);
  assert.equal(await x.send(songs,'collections'), 0);
  assert.equal(await x.send(songs,'groupingType'), 0);
  const preset = await x.send(songs,'filterPredicates');
  assert.equal(await x.send(preset,'count'), 1);
  const [mediaType] = await x.list(await x.send(preset,'allObjects'));
  assert.equal(await x.text(await x.send(mediaType,'property')), 'mediaType');
  assert.equal(await x.send(await x.send(mediaType,'value'),'intValue'), 1);
  const album = await x.send(x.cls('MPMediaQuery'),'albumsQuery');
  assert.equal(await x.send(album,'groupingType'), 1);
  const predicate = await x.send(x.cls('MPMediaPropertyPredicate'),'predicateWithValue:forProperty:comparisonType:',await x.str('Abbey'),await x.str('albumTitle'),1);
  assert.equal(await x.send(predicate,'comparisonType'), 1);
  await x.send(songs,'addFilterPredicate:',predicate);
  assert.equal(await x.send(await x.send(songs,'filterPredicates'),'count'), 2);
  await x.send(songs,'removeFilterPredicate:',predicate);
  assert.equal(await x.send(await x.send(songs,'filterPredicates'),'count'), 1);
  const empty = await x.make('MPMediaQuery');
  assert.equal(await x.send(empty,'filterPredicates'), 0);
  const playlists = await x.send(x.cls('MPMediaQuery'),'playlistsQuery');
  assert.equal(await x.send(playlists,'filterPredicates'), 0);
  assert.equal(await x.send(playlists,'groupingType'), 6);
});

test('a collection holds the items it was made with', async t => {
  const x = await player(t), library = await x.send(x.cls('MPMediaLibrary'),'defaultMediaLibrary');
  assert.equal(await x.send(x.cls('MPMediaLibrary'),'defaultMediaLibrary'), library);
  await x.send(library,'beginGeneratingLibraryChangeNotifications');
  assert.notEqual(await x.send(library,'lastModifiedDate'), 0);
  const empty = await x.send(x.cls('MPMediaItemCollection'),'collectionWithItems:',await x.array([]));
  assert.equal(await x.send(empty,'count'), 0);
  assert.equal(await x.send(empty,'representativeItem'), 0);
  const item = await x.make('MPMediaItem'), one = await x.send(x.cls('MPMediaItemCollection'),'collectionWithItems:',await x.array([item]));
  assert.equal(await x.send(one,'count'), 1);
  assert.equal(await x.send(one,'representativeItem'), item);
  assert.equal(await x.send(item,'valueForProperty:',await x.str('title')), 0);
});

test('the media picker reports that the user cancelled', async t => {
  const x = await player(t), picker = await x.make('MPMediaPickerController','initWithMediaTypes:',1);
  assert.equal(await x.send(picker,'showsCloudItems'), 1);
  await x.send(picker,'setDelegate:',x.state.observer);
  await x.send(x.state.root,'presentModalViewController:animated:',picker,0);
  await x.turn();
  assert.equal(x.calls.length, 1);
  const [pc, [self, command, sender]] = x.calls[0];
  assert.deepEqual([pc, self, command, sender], [Guest.Cancelled, x.state.observer, x.sel('mediaPickerDidCancel:'), picker]);
});

test('a volume view is a view with sliders and no wireless routes', async t => {
  const x = await player(t), view = await x.make('MPVolumeView');
  assert.equal(await x.send(view,'showsRouteButton'), 1);
  await x.send(view,'setShowsVolumeSlider:',0);
  assert.equal(await x.send(view,'showsVolumeSlider'), 0);
  assert.equal(await x.send(view,'areWirelessRoutesAvailable'), 0);
  assert.equal(await x.send(view,'isWirelessRouteActive'), 0);
  const image = await x.make('UIImage');
  await x.send(view,'setVolumeThumbImage:forState:',image,0);
  assert.equal(await x.send(view,'volumeThumbImageForState:',0), image);
  assert.equal(await x.send(view,'volumeThumbImageForState:',1), 0);
  await x.send(view,'setVolumeThumbImage:forState:',0,0);
  assert.equal(await x.send(view,'volumeThumbImageForState:',0), 0);
  await x.send(view,'release');
});

test('content items and the music player report their documented defaults', async t => {
  const x = await player(t), item = await x.make('MPContentItem','initWithIdentifier:',await x.str('track-1'));
  assert.equal(await x.text(await x.send(item,'identifier')), 'track-1');
  await x.send(item,'setPlayable:',1);
  assert.equal(await x.send(item,'isPlayable'), 1);
  assert.equal(await x.send(item,'isContainer'), 0);
  const music = await x.send(x.cls('MPMusicPlayerController'),'applicationMusicPlayer');
  assert.equal(await x.send(music,'indexOfNowPlayingItem'), 0x7fffffff);
  assert.equal(await x.send(music,'currentPlaybackRate'), 0x3f800000);
  await x.send(music,'prepareToPlay');
  assert.equal(await x.send(music,'isPreparedToPlay'), 0);
  const artwork = await x.make('MPMediaItemArtwork','initWithImage:',await x.make('UIImage'));
  assert.notEqual(await x.send(artwork,'imageWithSize:',0), 0);
});
