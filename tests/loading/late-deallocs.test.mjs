import {expect, test, vi} from 'vite-plus/test';
import {appProgram, LIBRARIES} from './app-program.mjs';
import {run} from './harness.mjs';
import {ipa, macho} from './package.mjs';

/**
 * Apps whose framework objects let go of the last reference to an object of the app, whose dealloc sleeps before it
 * leaves its digit, 2. The trail of digits is the exit status: 1 before the call that lets go, 3 after it.
 */
const SELECTORS = {
  alloc: 'alloc', init: 'init', string: 'stringWithUTF8String:', dealloc: 'dealloc', release: 'release', dictionary: 'dictionaryWithObject:forKey:',
  attributed: 'initWithString:attributes:', thing: 'thing', add: 'addObserver:forKeyPath:options:context:', will: 'willChangeValueForKey:',
};
const CLASSES = ['NSObject', 'NSString', 'NSAttributedString', 'NSDictionary', 'NSMutableData', 'public.png'];
const WORDS = ['held', 'kept', 'owner', 'value', 'type', 'class', 'target'];
const SLEEP_US = 3000, RETAIN = 1, OLD = 2;
const FRAMEWORKS = ['CoreText', 'ImageIO', 'CoreGraphics', 'CoreFoundation'].map(name => `/System/Library/Frameworks/${name}.framework/${name}`);

/** A canvas on which every text measures the same. */
class Canvas {
  getContext() { return {canvas: this, putImageData() {}, scale() {}, translate() {}, setTransform() {}, measureText: () => ({width: 8, actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 2, actualBoundingBoxLeft: 0, actualBoundingBoxRight: 8, fontBoundingBoxAscent: 8, fontBoundingBoxDescent: 2})}; }
}
async function trail(main) {
  vi.stubGlobal('OffscreenCanvas', Canvas);
  const program = appProgram({selectors: SELECTORS, classes: CLASSES, words: WORDS}, out => {
    out.define('class', 'Made', () => out.cls('NSObject'), {dealloc: 'gone'});
    out.define('target', 'Sub', () => out.cls('NSObject'), {thing: 'thing'}, false, 'object types');
    out.make(() => out.load(0, 'class'), 'held');
    main(out);
  }, {functions: {gone: out => { out.pause(SLEEP_US); out.mark(2); }, thing: out => out.load(0, 'held')}});
  return (await run(ipa(macho({...program, libraries: [...LIBRARIES, ...FRAMEWORKS]})), {timeoutMs: 15_000})).result.exitStatus;
}
const drop = (out, word) => { out.load(0, word); out.send('release'); };
/** Lets go of a Core Foundation object that has the app's object as its last owner. */
const letGo = (out, word) => { out.mark(1); out.load(0, word); out.call('_CFRelease'); out.mark(3); };

test('a line of CoreText waits for the dealloc of an attribute it held', async () => {
  expect(await trail(out => {
    const {call, load, send, store} = out;
    call('_objc_autoreleasePoolPush'); store(0, 'kept');
    out.cls('NSDictionary'); load(2, 'held'); load(3, 'name'); send('dictionary'); store(0, 'value');
    out.cls('NSAttributedString'); send('alloc'); load(2, 'name'); load(3, 'value'); send('attributed'); store(0, 'owner');
    load(0, 'owner'); call('_CTLineCreateWithAttributedString'); store(0, 'type');
    drop(out, 'owner'); drop(out, 'held'); load(0, 'kept'); call('_objc_autoreleasePoolPop'); letGo(out, 'type');
  })).toBe(123);
}, 20_000);
test('an image destination waits for the dealloc of what its data held', async () => {
  expect(await trail(out => {
    const {a, address, call, load, send, store} = out;
    out.cls('NSString'); address(2, 'public.png'); send('string'); store(0, 'type');
    out.make(() => out.cls('NSMutableData'), 'owner');
    load(0, 'owner'); address(1, 'kept'); load(2, 'held'); a.movImm(3, RETAIN); call('_objc_setAssociatedObject'); drop(out, 'held');
    load(0, 'owner'); load(1, 'type'); a.movImm(2, 1).movImm(3, 0); call('_CGImageDestinationCreateWithData'); store(0, 'value');
    drop(out, 'owner'); letGo(out, 'value');
  })).toBe(123);
}, 20_000);
/** Leaves `owner` observed for `thing`, with a change begun that keeps the old value, `held`. */
const beginChange = out => {
  const {a, load, selector, send, store} = out;
  out.cls('NSString'); selector(2, 'thing'); send('string'); store(0, 'type');
  out.make(() => out.load(0, 'target'), 'owner');
  a.subImm(13, 13, 8).movImm(0, OLD).str(0, 13, 0).movImm(0, 0).str(0, 13, 4);
  load(0, 'owner'); load(2, 'name'); load(3, 'type'); send('add'); a.addImm(13, 13, 8);
  load(0, 'owner'); load(2, 'type'); send('will');
};

test('the old value of a change that an observed object did not end goes with the autorelease pool', async () => {
  expect(await trail(out => {
    const {call, load, store} = out;
    beginChange(out); drop(out, 'held');
    call('_objc_autoreleasePoolPush'); store(0, 'kept'); drop(out, 'owner'); out.mark(1);
    load(0, 'kept'); call('_objc_autoreleasePoolPop'); out.mark(3);
  })).toBe(123);
}, 20_000);
test('the old Core Graphics value of such a change is let go too', async () => {
  expect(await trail(out => {
    const {call, load, store} = out;
    call('_CGPathCreateMutable'); store(0, 'held');
    beginChange(out);
    load(0, 'held'); call('_CFGetRetainCount'); out.digit(); drop(out, 'owner');
    load(0, 'held'); call('_CFGetRetainCount'); out.digit();
  })).toBe(21);
}, 20_000);
