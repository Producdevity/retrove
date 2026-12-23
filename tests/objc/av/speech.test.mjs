import {afterEach, test, vi} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {avFixture, float} from './fixture.mjs';

afterEach(() => vi.unstubAllGlobals());
/** A browser voice that a test moves on by hand. */
class Voice extends EventTarget {
  said = []; log = []; silent = false; speaking = false; pending = false;
  getVoices() { return [{lang: 'en_US', localService: true}, {lang: 'de-DE'}, {lang: 'en-US', default: true}]; }
  speak(text) { this.said.push(text); if (this.silent) return; this.speaking = true; text.onstart?.({}); }
  end() { this.speaking = false; this.said.at(-1).onend({}); }
  word(charIndex) { this.said.at(-1).onboundary({name: 'word', charIndex}); }
  cancel() { this.log.push('cancel'); this.speaking = false; this.said.at(-1)?.onerror({error: 'canceled'}); }
  pause() { this.log.push('pause'); }
  resume() { this.log.push('resume'); }
}
const EVENTS = ['didStartSpeechUtterance:', 'didFinishSpeechUtterance:', 'didPauseSpeechUtterance:', 'didContinueSpeechUtterance:', 'didCancelSpeechUtterance:', 'willSpeakRangeOfSpeechString:utterance:'];
async function speaking(t) {
  const voice = new Voice(), heard = [];
  vi.stubGlobal('speechSynthesis', voice);
  vi.stubGlobal('SpeechSynthesisUtterance', class { constructor(text) { this.text = text; } });
  const x = await avFixture(t), listener = x.instance('SpeechListener', EVENTS.map(name => ['speechSynthesizer:' + name, x.callback((_self, _selector, _from, ...args) => { heard.push([name.split(/(?=[A-Z])/)[1], ...(name.startsWith('will') ? args.slice(0, 2) : [])].join(' ')); return 0; })]));
  x.install({'__objc_classlist': [listener]});
  const synthesizer = await x.send(x.cls('AVSpeechSynthesizer'), 'new');
  await x.send(synthesizer, 'setDelegate:', await x.send(listener, 'new'));
  const utterance = async text => x.send(x.cls('AVSpeechUtterance'), 'speechUtteranceWithString:', await x.str(text));
  const say = async text => { const made = await utterance(text); await x.send(synthesizer, 'speakUtterance:', made); return made; };
  const mode = await x.str('kCFRunLoopDefaultMode'), turn = () => x.f('_CFRunLoopRunInMode', mode, 0, 0, 0);
  return {...x, voice, heard, synthesizer, utterance, say, turn};
}
test('texts are spoken one after another and the delegate hears of it', async t => {
  const x = await speaking(t), first = await x.utterance('two words');
  await x.send(first, 'setRate:', float(1)); await x.send(first, 'setPitchMultiplier:', float(9));
  await x.send(first, 'setVoice:', await x.send(x.cls('AVSpeechSynthesisVoice'), 'voiceWithLanguage:', await x.str('de-DE')));
  await x.send(x.synthesizer, 'speakUtterance:', first);
  await x.say('next');
  assert.equal(x.voice.said.length, 1);
  const {rate, pitch, volume, lang} = x.voice.said[0];
  assert.deepEqual({rate, pitch, volume, lang}, {rate: 4, pitch: 2, volume: 1, lang: 'de-DE'});
  x.voice.word(4); x.voice.end();
  assert.deepEqual([x.voice.said[1].text, x.voice.said[1].rate], ['next', 1]);
  x.voice.end();
  assert.equal(await x.send(x.synthesizer, 'isSpeaking'), 0);
  await x.turn();
  assert.deepEqual(x.heard, ['Start', 'Speak 4 5', 'Finish', 'Start', 'Finish']);
});
test('speech pauses, goes on and stops', async t => {
  const x = await speaking(t), state = async () => [await x.send(x.synthesizer, 'isSpeaking'), await x.send(x.synthesizer, 'isPaused')];
  assert.equal(await x.send(x.synthesizer, 'pauseSpeakingAtBoundary:', 0), 0);
  await x.say('one two three'); await x.say('never');
  assert.equal(await x.send(x.synthesizer, 'pauseSpeakingAtBoundary:', 1), 1);
  assert.deepEqual(await state(), [1, 0]);
  x.voice.word(4);
  assert.deepEqual(await state(), [1, 1]);
  assert.equal(await x.send(x.synthesizer, 'continueSpeaking'), 1);
  assert.equal(await x.send(x.synthesizer, 'stopSpeakingAtBoundary:', 0), 1);
  assert.deepEqual(await state(), [0, 0]);
  assert.deepEqual([x.voice.said.length, x.voice.log], [1, ['pause', 'resume', 'cancel']]);
  await x.turn();
  assert.deepEqual(x.heard, ['Start', 'Pause', 'Speak 4 3', 'Continue', 'Cancel']);
});
test('a browser that keeps silent speaks after a tap, or the app hears that nothing was said', async t => {
  vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']}); t.onTestFinished(() => vi.useRealTimers());
  const taps = new EventTarget();
  vi.stubGlobal('addEventListener', taps.addEventListener.bind(taps)); vi.stubGlobal('removeEventListener', taps.removeEventListener.bind(taps));
  const x = await speaking(t); x.voice.silent = true;
  await x.say('hello');
  vi.advanceTimersByTime(1000);
  assert.equal(x.voice.said.length, 1);
  taps.dispatchEvent(new Event('touchend')); taps.dispatchEvent(new Event('keydown'));
  assert.equal(x.voice.said.length, 2);
  vi.advanceTimersByTime(1000);
  await x.turn();
  assert.deepEqual(x.heard, ['Cancel']);
});
test('voices are listed once for each language', async t => {
  const x = await speaking(t), cls = x.cls('AVSpeechSynthesisVoice'), voices = await x.list(await x.send(cls, 'speechVoices'));
  assert.deepEqual(await Promise.all(voices.map(async voice => x.text(await x.send(voice, 'language')))), ['de-DE', 'en-US']);
  assert.equal(await x.send(cls, 'voiceWithLanguage:', await x.str('en')), voices[1]);
  assert.equal(await x.send(cls, 'voiceWithLanguage:', await x.str('xx-XX')), 0);
  assert.match(await x.text(await x.send(cls, 'currentLanguageCode')), /^[a-z]{2}/);
});
test('an utterance is refused while it waits to be spoken', async t => {
  const x = await speaking(t), made = await x.say('hello');
  await assert.rejects(x.send(x.synthesizer, 'speakUtterance:', made), /enqueued twice/);
});
