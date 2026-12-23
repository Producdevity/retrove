import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {coreTextFixture, double} from './core-text-fixture.mjs';

const line = async (x, text, attributes) => x.call('CTLineCreateWithAttributedString', await x.attributed(text, attributes));
const width = (x, item) => double(x.call('CTLineGetTypographicBounds', item, 0, 0, 0));

test('a UIFont serves as a CTFont and kern widens every character', async t => {
  const x = await coreTextFixture(t), font = await x.send(x.cls('UIFont'), 'systemFontOfSize:', ...x.F(20));
  assert.equal(width(x, await line(x, 'abcd', [['NSFont', font]])), 40);
  const kern = await x.send(x.cls('NSNumber'), 'numberWithFloat:', ...x.F(3));
  assert.equal(width(x, await line(x, 'abcd', [['NSFont', font], ['NSKern', kern]])), 52);
});

test('an NSParagraphStyle aligns the lines of a frame', async t => {
  const x = await coreTextFixture(t), font = await x.makeFont('Helvetica', 20);
  const style = await x.send(await x.send(x.cls('NSMutableParagraphStyle'), 'alloc'), 'init');
  await x.send(style, 'setAlignment:', 2);
  const setter = await x.call('CTFramesetterCreateWithAttributedString', await x.attributed('ab', [['NSFont', font], ['NSParagraphStyle', style]]));
  const path = x.call('CGPathCreateMutable');
  x.call('CGPathAddRect', path, 0, x.F(0), x.F(0), x.F(100), x.F(100));
  const frame = await x.call('CTFramesetterCreateFrame', setter, 0, 0, path, 0), origins = x.at();
  x.call('CTFrameGetLineOrigins', frame, 0, 0, origins);
  assert.equal(x.floats(origins, 1)[0], 80);
});

test('a line draws its text in a UIColor with an underline under it', async t => {
  const x = await coreTextFixture(t), font = await x.makeFont('Helvetica', 20), boxes = [];
  const context = await x.context();
  new OffscreenCanvas(1, 1).getContext('2d').fillRect = function(...box) { boxes.push([this.fillStyle, ...box]); };
  const red = await x.send(x.cls('UIColor'), 'redColor'), one = await x.number(1);
  await x.call('CTLineDraw', await line(x, 'abc', [['NSFont', font], ['CTForegroundColor', red], ['NSUnderline', one]]), context);
  assert.equal(x.drawn.some(([text]) => text === 'abc'), true);
  assert.equal(boxes.length, 1);
  const [, left, , long, thick] = boxes[0];
  assert.deepEqual([left, long, thick], [0, 30, 1]);
});
