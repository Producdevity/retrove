import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';
import {floatBits, floatFromBits} from '../../src/runtime/ios/abi/scalars.ts';

const Attribute = {Left:1, Right:2, Top:3, Bottom:4, Leading:5, Trailing:6, Width:7, Height:8, CenterX:9, CenterY:10};
const Relation = {Less:-1, Equal:0, Greater:1};
const rect = values => values.map(floatBits);

async function setup(t, call) {
  const x = await fixture(t, call), v = guestValues(x);
  const view = async (frame = [0, 0, 0, 0], name = 'UIView') => {
    const made = await x.send(await x.send(typeof name === 'string' ? x.cls(name) : name, 'alloc'), 'initWithFrame:', ...rect(frame));
    await x.send(made, 'setTranslatesAutoresizingMaskIntoConstraints:', 0);
    return made;
  };
  const frame = async pointer => {
    const at = x.heap.zero(16);
    await x.f('_objc_msgSend_stret', at, pointer, x.sel('frame'));
    return [0, 4, 8, 12].map(offset => floatFromBits(x.read(at + offset)));
  };
  const link = (item, attribute, relation, other, otherAttribute, multiplier, constant, priority) =>
    x.send(x.cls('NSLayoutConstraint'), 'constraintWithItem:attribute:relatedBy:toItem:attribute:multiplier:constant:',
      item, attribute, relation >>> 0, other, otherAttribute, floatBits(multiplier), floatBits(constant))
      .then(async constraint => {
        if (priority !== undefined) await x.send(constraint, 'setPriority:', floatBits(priority));
        return constraint;
      });
  const dictionary = async entries => {
    const result = await x.send(x.cls('NSMutableDictionary'), 'dictionary');
    for (const [key, value] of Object.entries(entries)) await x.send(result, 'setObject:forKey:', value, await v.str(key));
    return result;
  };
  const number = value => x.send(x.cls('NSNumber'), 'numberWithFloat:', floatBits(value));
  const stretSize = async (pointer, selector, ...args) => {
    const at = x.heap.zero(8);
    await x.f('_objc_msgSend_stret', at, pointer, x.sel(selector), ...args);
    return [floatFromBits(x.read(at)), floatFromBits(x.read(at + 4))];
  };
  return {x, v, view, frame, link, dictionary, number, stretSize};
}

test('constraints created in code position a view at the next layout pass', async t => {
  const {x, view, frame, link} = await setup(t);
  const root = await view([0, 0, 320, 480]), box = await view();
  await x.send(root, 'addSubview:', box);
  await x.send(root, 'addConstraints:', await x.send(x.cls('NSArray'), 'arrayWithObjects:', ...[
    await link(box, Attribute.Left, Relation.Equal, root, Attribute.Left, 1, 20),
    await link(root, Attribute.Right, Relation.Equal, box, Attribute.Right, 1, 20),
    await link(box, Attribute.Top, Relation.Equal, root, Attribute.Top, 1, 40),
    await link(box, Attribute.Height, Relation.Equal, 0, 0, 1, 50),
    0,
  ]));
  await x.send(root, 'layoutIfNeeded');
  assert.deepEqual(await frame(box), [20, 40, 280, 50]);
  assert.equal(await x.send(await x.send(root, 'constraints'), 'count'), 4);
});

test('a constant changed after installation moves the view', async t => {
  const {x, view, frame, link} = await setup(t);
  const root = await view([0, 0, 200, 200]), box = await view();
  await x.send(root, 'addSubview:', box);
  const left = await link(box, Attribute.Left, Relation.Equal, root, Attribute.Left, 1, 10);
  for (const constraint of [left, await link(box, Attribute.Width, Relation.Equal, 0, 0, 1, 30),
    await link(box, Attribute.Top, Relation.Equal, root, Attribute.Top, 1, 0), await link(box, Attribute.Height, Relation.Equal, 0, 0, 1, 30)])
    await x.send(root, 'addConstraint:', constraint);
  await x.send(root, 'layoutIfNeeded');
  assert.equal((await frame(box))[0], 10);
  await x.send(left, 'setConstant:', floatBits(70));
  await x.send(root, 'layoutIfNeeded');
  assert.equal((await frame(box))[0], 70);
  assert.equal(floatFromBits(await x.send(left, 'constant')), 70);
  assert.equal(await x.send(left, 'firstItem'), box);
  assert.equal(await x.send(left, 'secondAttribute'), Attribute.Left);
  await x.send(root, 'removeConstraint:', left);
  assert.equal(await x.send(await x.send(root, 'constraints'), 'count'), 3);
});

test('visual format strings build the constraints, with metrics and priorities', async t => {
  const {x, v, view, frame, dictionary, number} = await setup(t);
  const root = await view([0, 0, 300, 100]), one = await view(), two = await view();
  await x.send(root, 'addSubview:', one);
  await x.send(root, 'addSubview:', two);
  const views = await dictionary({one, two});
  const metrics = await dictionary({gap: await number(10), side: await number(5)});
  const horizontal = await x.send(x.cls('NSLayoutConstraint'), 'constraintsWithVisualFormat:options:metrics:views:',
    await v.str('H:|-(side)-[one(60)]-(gap)-[two]-(side)-|'), 0, metrics, views);
  const vertical = await x.send(x.cls('NSLayoutConstraint'), 'constraintsWithVisualFormat:options:metrics:views:',
    await v.str('V:|-[one(20)]'), 0, 0, views);
  await x.send(root, 'addConstraints:', horizontal);
  await x.send(root, 'addConstraints:', vertical);
  await x.send(root, 'layoutIfNeeded');
  assert.deepEqual(await frame(one), [5, 8, 60, 20]);
  assert.deepEqual((await frame(two)).slice(0, 3), [75, 0, 220]);
});

test('invalid pairings and formats raise NSInvalidArgumentException', async t => {
  const {x, v, view, link, dictionary} = await setup(t);
  const root = await view([0, 0, 100, 100]), box = await view(), outside = await view();
  await x.send(root, 'addSubview:', box);
  await assert.rejects(() => link(box, Attribute.Left, Relation.Equal, root, Attribute.Top, 1, 0), /Invalid pairing/);
  await assert.rejects(() => link(box, Attribute.Left, Relation.Equal, root, Attribute.Leading, 1, 0), /Invalid pairing/);
  const stray = await link(outside, Attribute.Width, Relation.Equal, 0, 0, 1, 10);
  await assert.rejects(() => x.send(root, 'addConstraint:', stray), /outside the subtree/);
  const views = await dictionary({box});
  const parse = format => x.send(x.cls('NSLayoutConstraint'), 'constraintsWithVisualFormat:options:metrics:views:', format, 0, 0, views);
  await assert.rejects(async () => parse(await v.str('H:[box')), /Unable to parse constraint format/);
  await assert.rejects(async () => parse(await v.str('H:[missing]')), /Unknown view 'missing'/);
});

test('priorities decide between conflicting constraints', async t => {
  const {x, view, frame, link} = await setup(t);
  const root = await view([0, 0, 200, 200]), box = await view();
  await x.send(root, 'addSubview:', box);
  for (const constraint of [
    await link(box, Attribute.Left, Relation.Equal, root, Attribute.Left, 1, 0),
    await link(box, Attribute.Top, Relation.Equal, root, Attribute.Top, 1, 0),
    await link(box, Attribute.Height, Relation.Equal, 0, 0, 1, 10),
    await link(box, Attribute.Width, Relation.Equal, 0, 0, 1, 100, 250),
    await link(box, Attribute.Width, Relation.Equal, 0, 0, 1, 140, 750),
  ]) await x.send(root, 'addConstraint:', constraint);
  await x.send(root, 'layoutIfNeeded');
  assert.equal((await frame(box))[2], 140);
});

test('a switch keeps its intrinsic size when nothing else sizes it', async t => {
  const {x, view, frame, link, stretSize} = await setup(t);
  const root = await view([0, 0, 300, 100]), toggle = await view([0, 0, 0, 0], 'UISwitch');
  await x.send(root, 'addSubview:', toggle);
  assert.deepEqual(await stretSize(toggle, 'intrinsicContentSize'), [51, 31]);
  for (const constraint of [
    await link(toggle, Attribute.Left, Relation.Equal, root, Attribute.Left, 1, 10),
    await link(toggle, Attribute.Top, Relation.Equal, root, Attribute.Top, 1, 10),
  ]) await x.send(root, 'addConstraint:', constraint);
  await x.send(root, 'layoutIfNeeded');
  assert.deepEqual(await frame(toggle), [10, 10, 51, 31]);
  await x.send(root, 'addConstraint:', await link(root, Attribute.Right, Relation.Equal, toggle, Attribute.Right, 1, 10));
  await x.send(root, 'layoutIfNeeded');
  assert.equal((await frame(toggle))[2], 280);
});

test('systemLayoutSizeFittingSize measures the content of a constraint-sized view', async t => {
  const {x, view, link, stretSize} = await setup(t);
  const root = await view([0, 0, 50, 50]), box = await view();
  await x.send(root, 'addSubview:', box);
  for (const constraint of [
    await link(box, Attribute.Left, Relation.Equal, root, Attribute.Left, 1, 10),
    await link(root, Attribute.Right, Relation.Equal, box, Attribute.Right, 1, 10),
    await link(box, Attribute.Top, Relation.Equal, root, Attribute.Top, 1, 5),
    await link(root, Attribute.Bottom, Relation.Equal, box, Attribute.Bottom, 1, 5),
    await link(box, Attribute.Width, Relation.Equal, 0, 0, 1, 100),
    await link(box, Attribute.Height, Relation.Equal, 0, 0, 1, 30),
  ]) await x.send(root, 'addConstraint:', constraint);
  await x.send(root, 'setTranslatesAutoresizingMaskIntoConstraints:', 1);
  assert.deepEqual(await stretSize(root, 'systemLayoutSizeFittingSize:', ...rect([0, 0])), [50, 50]);
  await x.send(root, 'setTranslatesAutoresizingMaskIntoConstraints:', 0);
  assert.deepEqual(await stretSize(root, 'systemLayoutSizeFittingSize:', ...rect([0, 0])), [120, 40]);
});

test('updateConstraints runs for a view that asks for it', async t => {
  const calls = [];
  const {x, view} = await setup(t, (pc, args) => { if (pc === 0x7000) calls.push(args[0]); return 0; });
  const custom = x.instance('Custom', [['updateConstraints', 0x7000]], [], x.cls('UIView'));
  x.install({'__objc_classlist': [custom]});
  const root = await view([0, 0, 10, 10]), child = await view([0, 0, 0, 0], custom);
  await x.send(root, 'addSubview:', child);
  await x.send(child, 'setNeedsUpdateConstraints');
  assert.equal(await x.send(child, 'needsUpdateConstraints'), 1);
  await x.send(root, 'layoutIfNeeded');
  assert.deepEqual(calls, [child]);
});

// A keyed archive of a view whose subview is sized and placed by four archived constraints,
// as Interface Builder stores them: attributes, constants and priorities at their defaults omitted.
const archivedView = Buffer.from('YnBsaXN0MDDUAQIDBAUGTVBZJGFyY2hpdmVyWCRvYmplY3RzVCR0b3BYJHZlcnNpb25fEA9OU0tleWVkQXJjaGl2ZXKtBwgPFBshKCsuLz1DSFUkbnVsbNMJCgsMDQ5WJGNsYXNzWlVJU3Vidmlld3NfEBtVSVZpZXdBdXRvbGF5b3V0Q29uc3RyYWludHOABYACgAPSCRARElpOUy5vYmplY3RzgAahE4AE0gkQFRaABqQXGBkagAmACoALgAzTCRwdHh8gXxAcVUlWaWV3Q29udGVudEh1Z2dpbmdQcmlvcml0eV8QNVVJVmlld0RvZXNOb3RUcmFuc2xhdGVBdXRvcmVzaXppbmdNYXNrSW50b0NvbnN0cmFpbnRzgAWACAnSIiMkJVgkY2xhc3Nlc1okY2xhc3NuYW1loyUmJ1ZVSVZpZXdbVUlSZXNwb25kZXJYTlNPYmplY3TSIiMpKqIqJ1dOU0FycmF50iIjLC2iLSdfEBJOU0xheW91dENvbnN0cmFpbnRaezc1MCwgMjUwfdgJMDEyMzQ1Njc4ODk6OTs8Wk5TQ29uc3RhbnRcTlNDb25zdGFudFYyXxAQTlNGaXJzdEF0dHJpYnV0ZVtOU0ZpcnN0SXRlbV8QEU5TU2Vjb25kQXR0cmlidXRlXE5TU2Vjb25kSXRlbV8QEk5TU2hvdWxkQmVBcmNoaXZlZIAHI0AoAAAAAAAAEAGABIABCNgJMDEyMzQ1Nj4/P0BBQEI8gAcjQD4AAAAAAAAQA4AEgAHWCTAxMjM2REVFRkc8gAcjQFkAAAAAAAAQB4AE1gkwMTIzNklKSktMPIAHI0BEAAAAAAAAEAiABNFOT1Ryb290gAESAAGGoAAIABEAGwAkACkAMgBEAFIAWABfAGYAcQCPAJEAkwCVAJoApQCnAKkAqwCwALIAtwC5ALsAvQC/AMYA5QEdAR8BIQEiAScBMAE7AT8BRgFSAVsBYAFjAWsBcAFzAYgBkwGkAa8BvAHPAdsB7wH8AhECEwIcAh4CIAIiAiMCNAI2Aj8CQQJDAkUCUgJUAl0CXwJhAm4CcAJ5AnsCfQKAAoUChwAAAAAAAAIBAAAAAAAAAFEAAAAAAAAAAAAAAAAAAAKM', 'base64');
test('constraints archived in a nib are decoded and solved', async t => {
  const {x, frame} = await setup(t);
  const bytes = archivedView, memory = x.heap.alloc(bytes.length);
  x.cpu.write(memory, bytes);
  const data = await x.send(x.cls('NSData'), 'dataWithBytes:length:', memory, bytes.length);
  const root = await x.send(x.cls('NSKeyedUnarchiver'), 'unarchiveObjectWithData:', data);
  await x.send(root, 'setFrame:', ...rect([0, 0, 320, 480]));
  const [child] = await guestValues(x).list(await x.send(root, 'subviews'));
  assert.equal(await x.send(child, 'translatesAutoresizingMaskIntoConstraints'), 0);
  assert.equal(await x.send(child, 'contentHuggingPriorityForAxis:', 0), floatBits(750));
  assert.equal(await x.send(await x.send(root, 'constraints'), 'count'), 4);
  await x.send(root, 'layoutIfNeeded');
  assert.deepEqual(await frame(child), [12, 30, 100, 40]);
});
