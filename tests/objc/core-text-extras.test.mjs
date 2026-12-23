import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {coreTextFixture, double, float} from './core-text-fixture.mjs';
import {fontFile} from './font-file.mjs';
import {withFramework} from './framework.mjs';

const PATH = '/var/mobile/Documents/guest.ttf';
const Key = {Name: 'NSFontNameAttribute', Family: 'NSFontFamilyAttribute', Size: 'NSFontSizeAttribute', Traits: 'NSCTFontTraitsAttribute'};
const setup = async (t, options) => {
  const x = await coreTextFixture(t, options);
  await withFramework(x, 'CoreTextExtras');
  const make = async (selector, ...args) => x.send(x.cls('NSMutableDictionary'), selector, ...args);
  const dictionary = async entries => {
    const made = await make('dictionary');
    for (const [key, value] of entries) await x.send(made, 'setObject:forKey:', value, await x.str(key));
    return made;
  };
  const fontName = async font => x.text(await x.call('CTFontCopyPostScriptName', font));
  const url = async path => x.send(x.cls('NSURL'), 'fileURLWithPath:isDirectory:', await x.str(path), 0);
  return {...x, x, dictionary, fontName, url};
};

test('run delegates size their characters in lines and frames and are told when they go', async t => {
  const log = [], sizes = {0x7101: 30, 0x7201: 6, 0x7301: 50};
  const x = await setup(t, {guest: (pc, args) => { log.push([pc, args[0]]); return pc in sizes ? x.F(sizes[pc])[0] : 0; }});
  const delegate = await x.call('CTRunDelegateCreate', x.at([1, 0x7001, 0x7101, 0x7201, 0x7301]), 99);
  assert.equal(await x.call('CTRunDelegateGetRefCon', delegate), 99);
  assert.equal(await x.call('CFGetTypeID', delegate), await x.call('CTRunDelegateGetTypeID'));
  const pool = await x.f('_objc_autoreleasePoolPush');
  const string = await x.attributed('a\ufffcb', [['NSFont', await x.makeFont('Helvetica', 20)], ['CTRunDelegate', delegate, 1, 1]]);
  const line = await x.call('CTLineCreateWithAttributedString', string), ascent = x.at(), descent = x.at();
  assert.equal(double(x.call('CTLineGetTypographicBounds', line, ascent, descent, 0)), 10 + 50 + 10);
  assert.deepEqual([float(x.read(ascent)), float(x.read(descent))], [30, 6]);
  assert.equal(float(x.call('CTLineGetOffsetForStringIndex', line, 2, 0)), 60);
  await x.call('CFRelease', line);
  await x.send(string, 'release');
  await x.f('_objc_autoreleasePoolPop', pool);
  log.length = 0;
  await x.call('CFRelease', delegate);
  assert.deepEqual(log, [[0x7001, 99]]);
});

test('text tabs are NSTextTab objects with CoreText alignments, and lines stop at them', async t => {
  const x = await setup(t);
  const tab = await x.call('CTTextTabCreate', 1, x.D(100), 0);
  assert.equal(await x.call('CTTextTabGetAlignment', tab), 1);
  assert.equal(await x.send(tab, 'alignment'), 2);
  assert.equal(double(await x.call('CTTextTabGetLocation', tab)), 100);
  assert.equal(await x.call('CFGetTypeID', tab), await x.call('CTTextTabGetTypeID'));
  const stops = await x.array([tab]);
  const style = await x.call('CTParagraphStyleCreate', x.at([4, 4, x.at([stops])]), 1);
  const string = await x.attributed('a\tbc', [['NSFont', await x.makeFont('Helvetica', 20)], ['NSParagraphStyle', style]]);
  const line = await x.call('CTLineCreateWithAttributedString', string);
  assert.equal(float(x.call('CTLineGetOffsetForStringIndex', line, 2, 0)), 80);
  const setter = await x.call('CTTypesetterCreateWithAttributedStringAndOptions', string, 0);
  const offset = await x.call('CTTypesetterCreateLineWithOffset', setter, 0, 4, x.D(40));
  assert.equal(float(x.call('CTLineGetOffsetForStringIndex', offset, 2, 0)), 40);
  assert.equal(await x.call('CTTypesetterSuggestClusterBreakWithOffset', setter, 2, x.D(10), x.D(0)), 1);
});

test('descriptors are UIFontDescriptors that find fonts by name, family and traits', async t => {
  const x = await setup(t);
  const descriptor = await x.call('CTFontDescriptorCreateWithNameAndSize', await x.str('Courier'), x.F(15));
  assert.equal(await x.call('CFGetTypeID', descriptor), await x.call('CTFontDescriptorGetTypeID'));
  assert.equal(float(await x.send(descriptor, 'pointSize')), 15);
  const font = await x.call('CTFontCreateWithFontDescriptor', descriptor, x.F(0), 0);
  assert.equal(await x.fontName(font), 'Courier');
  assert.equal(float(x.call('CTFontGetSize', font)), 15);
  const bold = await x.call('CTFontDescriptorCreateCopyWithSymbolicTraits', descriptor, 2, 2);
  assert.equal(await x.fontName(await x.call('CTFontCreateWithFontDescriptor', bold, x.F(9), 0)), 'Courier-Bold');
  const family = await x.call('CTFontDescriptorCreateWithAttributes', await x.dictionary([[Key.Family, await x.str('Georgia')]]));
  assert.equal(await x.text(await x.call('CTFontDescriptorCopyAttribute', family, await x.str(Key.Name))), 'Georgia');
  assert.equal(await x.call('CTFontDescriptorCreateCopyWithFamily', family, await x.str('No Such Family')), 0);
  const all = await x.call('CTFontDescriptorCreateMatchingFontDescriptors', family, 0);
  assert.equal(await x.send(all, 'count'), 4);
  const none = await x.call('CTFontDescriptorCreateWithNameAndSize', await x.str('Nothing'), x.F(0));
  const keys = await x.send(x.cls('NSSet'), 'setWithObject:', await x.str(Key.Name));
  assert.equal(await x.call('CTFontDescriptorCreateMatchingFontDescriptor', none, keys), 0);
  const again = await x.call('CTFontCopyFontDescriptor', font);
  assert.equal(await x.text(await x.call('CTFontDescriptorCopyAttribute', again, await x.str(Key.Name))), 'Courier');
  const ui = await x.send(x.cls('UIFont'), 'fontWithDescriptor:size:', bold, ...x.F(0));
  assert.equal(await x.text(await x.send(ui, 'fontName')), 'Courier-Bold');
});

test('files are described without registering their fonts, and several register at once', async t => {
  const x = await setup(t, {files: new Map([[PATH, fontFile()]])});
  const list = await x.call('CTFontManagerCreateFontDescriptorsFromURL', await x.url(PATH));
  const [descriptor] = await x.list(list), font = await x.call('CTFontCreateWithFontDescriptor', descriptor, x.F(10), 0);
  assert.equal(await x.fontName(font), 'Guest-Regular');
  assert.equal(await x.send(x.cls('UIFont'), 'fontWithName:size:', await x.str('Guest-Regular'), ...x.F(10)), 0);
  const errors = x.at(), urls = await x.array([await x.url(PATH), await x.url('/none')]);
  assert.equal(await x.call('CTFontManagerRegisterFontsForURLs', urls, 1, errors), 0);
  const failed = await x.list(x.read(errors));
  assert.deepEqual([failed.length, await x.send(failed[0], 'code')], [1, 101]);
  assert.notEqual(await x.send(x.cls('UIFont'), 'fontWithName:size:', await x.str('Guest-Regular'), ...x.F(10)), 0);
  const bytes = fontFile({family: 'Data'}), at = x.heap.zero(bytes.length);
  x.cpu.write(at, bytes);
  const data = await x.send(x.cls('NSData'), 'dataWithBytes:length:', at, bytes.length);
  const loose = await x.call('CTFontManagerCreateFontDescriptorFromData', data);
  assert.equal(await x.fontName(await x.call('CTFontCreateWithFontDescriptor', loose, x.F(10), 0)), 'Data-Regular');
});

test('a font tells its names, tables, traits and glyphs', async t => {
  const x = await setup(t, {files: new Map([[PATH, fontFile({bold: true})]])});
  await x.call('CTFontManagerRegisterFontsForURL', await x.url(PATH), 1, 0);
  const font = await x.makeFont('Guest-Regular', 10), system = await x.makeFont('Helvetica-Oblique', 20);
  const name = async (of, key) => { const found = await x.call('CTFontCopyName', of, await x.str(key)); return found && x.text(found); };
  assert.equal(await name(font, 'CTFontSubFamilyName'), 'Regular');
  assert.equal(await name(font, 'CTFontCopyrightName'), 0);
  assert.equal(await name(system, 'CTFontSubFamilyName'), 'Oblique');
  const tables = await x.call('CTFontCopyAvailableTables', font);
  assert.equal(x.call('CFArrayGetCount', tables), 8);
  const head = await x.call('CTFontCopyTable', font, 0x68656164, 0);
  assert.equal(await x.send(head, 'length'), 54);
  assert.equal(await x.call('CTFontCopyTable', system, 0x68656164, 0), 0);
  const traits = await x.call('CTFontCopyTraits', font);
  assert.equal(await x.send(await x.send(traits, 'objectForKey:', await x.str('NSCTFontSymbolicTrait')), 'intValue'), 2);
  assert.ok(Math.abs(float(await x.send(await x.send(traits, 'objectForKey:', await x.str('NSCTFontWeightTrait')), 'floatValue')) - 0.4) < 1e-6);
  assert.equal(await x.call('CTFontGetGlyphCount', font), 27);
  assert.equal(await x.call('CTFontGetGlyphWithName', font, await x.str('B')), 2);
  assert.equal(await x.text(await x.call('CTFontCopyNameForGlyph', system, 0x21)), 'exclam');
  assert.equal(float(await x.call('CTFontGetSlantAngle', system)), -12);
  const set = await x.call('CTFontCopyCharacterSet', font);
  assert.deepEqual([await x.send(set, 'characterIsMember:', 65), await x.send(set, 'characterIsMember:', 97)], [1, 0]);
  const moved = x.at();
  await x.call('CTFontGetVerticalTranslationsForGlyphs', font, x.at([1]), moved, 1);
  assert.deepEqual(x.floats(moved, 2), [-3.5, -8]);
  assert.equal(await x.call('CTFontCreatePathForGlyph', system, 65, 0), 0);
});

test('fonts are chosen for text and for a purpose', async t => {
  const x = await setup(t, {files: new Map([[PATH, fontFile()]])});
  await x.call('CTFontManagerRegisterFontsForURL', await x.url(PATH), 1, 0);
  const font = await x.makeFont('Guest-Regular', 10), text = await x.str('ABé');
  assert.equal(await x.fontName(await x.call('CTFontCreateForString', font, text, 0, 2)), 'Guest-Regular');
  assert.equal(await x.fontName(await x.call('CTFontCreateForString', font, text, 0, 3)), 'Helvetica');
  const label = await x.call('CTFontCreateUIFontForLanguage', 3, x.F(0), 0);
  assert.equal(await x.fontName(label), 'Helvetica-Bold');
});

test('collections list the fonts that fit, in the order the app sorts them', async t => {
  const x = await setup(t, {guest: async (_pc, [first, second]) => {
    const name = async each => x.text(await x.send(each, 'postscriptName'));
    return (await name(first)) < (await name(second)) ? 1 : -1;
  }});
  const family = await x.call('CTFontDescriptorCreateWithAttributes', await x.dictionary([[Key.Family, await x.str('Helvetica')]]));
  const collection = await x.call('CTFontCollectionCreateWithFontDescriptors', await x.array([family]), 0);
  assert.equal(await x.call('CFGetTypeID', collection), await x.call('CTFontCollectionGetTypeID'));
  const sorted = await x.list(await x.call('CTFontCollectionCreateMatchingFontDescriptorsSortedWithCallback', collection, 0x7001, 0));
  const names = [];
  for (const each of sorted) names.push(await x.text(await x.send(each, 'postscriptName')));
  assert.deepEqual(names, ['Helvetica-Oblique', 'Helvetica-Light', 'Helvetica-BoldOblique', 'Helvetica-Bold', 'Helvetica']);
  const all = await x.call('CTFontCollectionCreateFromAvailableFonts', 0);
  assert.ok((await x.send(await x.call('CTFontCollectionCreateMatchingFontDescriptors', all), 'count')) > 40);
});

test('frames give back their path and attributes, and lines their box', async t => {
  const x = await setup(t), font = await x.makeFont('Helvetica', 20), string = await x.attributed('abc', [['NSFont', font]]);
  const path = x.call('CGPathCreateMutable');
  x.call('CGPathAddRect', path, 0, x.F(0), x.F(0), x.F(100), x.F(100));
  const attributes = await x.dictionary([]), setter = await x.call('CTFramesetterCreateWithAttributedString', string);
  const frame = await x.call('CTFramesetterCreateFrame', setter, 0, 0, path, attributes);
  assert.equal(await x.call('CTFrameGetPath', frame), path);
  assert.equal(await x.call('CTFrameGetFrameAttributes', frame), attributes);
  const line = await x.call('CTLineCreateWithAttributedString', string), box = x.at();
  await x.call('CTLineGetBoundsWithOptions', box, line, 0);
  const ascent = float(x.call('CTFontGetAscent', font)), descent = float(x.call('CTFontGetDescent', font));
  const [left, bottom, width, height] = x.floats(box, 4);
  assert.deepEqual([left, width], [0, 30]);
  assert.ok(Math.abs(bottom + descent) < 0.01 && Math.abs(height - ascent - descent) < 0.01);
  await x.call('CTLineGetBoundsWithOptions', box, line, 8);
  assert.deepEqual(x.floats(box, 4).map(value => value || 0), [0, 0, 30, 14]);
  const info = await x.call('CTGlyphInfoCreateWithGlyphName', await x.str('exclam'), font, await x.str('!'));
  assert.equal(await x.text(await x.call('CTGlyphInfoGetGlyphName', info)), 'exclam');
  assert.equal(await x.call('CTGlyphInfoGetCharacterIdentifier', info), 0x21);
});
