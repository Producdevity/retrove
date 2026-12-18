import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';
import {floatBits, floatFromBits} from '../../src/runtime/ios/abi/scalars.ts';

const Guest = {Callback:0x7000};
const frame = values => values.map(floatBits);
async function setup(t, call) {
  const x = await fixture(t, call), v = guestValues(x);
  const view = async (name, rect = [0,0,100,100]) => x.send(await x.send(typeof name === 'string' ? x.cls(name) : name,'alloc'),'initWithFrame:',...frame(rect));
  return {x, v, view};
}

test('a view reports its ancestry and keeps the properties an app stores', async t => {
  const {x, v, view} = await setup(t);
  const parent = await view('UIView'), child = await view('UIView'), other = await view('UIView');
  await x.send(parent,'addSubview:',child);
  assert.deepEqual([await x.send(child,'isDescendantOfView:',parent), await x.send(child,'isDescendantOfView:',child), await x.send(parent,'isDescendantOfView:',child), await x.send(other,'isDescendantOfView:',parent)], [1,1,0,0]);
  await x.send(child,'setAccessibilityIdentifier:',await v.str('child'));
  assert.equal(await v.text(await x.send(child,'accessibilityIdentifier')), 'child');
  assert.equal(await x.send(child,'tintAdjustmentMode'), 1);
  await x.send(parent,'setTintAdjustmentMode:',2);
  assert.equal(await x.send(child,'tintAdjustmentMode'), 2);
  assert.equal(await x.send(child,'translatesAutoresizingMaskIntoConstraints'), 1);
  await x.send(child,'setTranslatesAutoresizingMaskIntoConstraints:',0);
  assert.equal(await x.send(child,'translatesAutoresizingMaskIntoConstraints'), 0);
  assert.equal(await x.send(child,'contentHuggingPriorityForAxis:',0), floatBits(250));
  await x.send(child,'setContentHuggingPriority:forAxis:',floatBits(900),1);
  assert.equal(await x.send(child,'contentHuggingPriorityForAxis:',1), floatBits(900));
  assert.equal(await x.send(child,'contentHuggingPriorityForAxis:',0), floatBits(250));
  const at = x.heap.zero(8);
  await x.f('_objc_msgSend_stret', at, child, x.sel('intrinsicContentSize'));
  assert.deepEqual([floatFromBits(x.read(at)), floatFromBits(x.read(at + 4))], [-1,-1]);
});

test('motion effects are kept in order and removed by identity', async t => {
  const {x, v, view} = await setup(t);
  const target = await view('UIView');
  const effect = await x.send(await x.send(x.cls('UIInterpolatingMotionEffect'),'alloc'),'initWithKeyPath:type:',await v.str('center.x'),0);
  const second = await x.send(x.cls('UIMotionEffectGroup'),'new');
  await x.send(target,'addMotionEffect:',effect);
  await x.send(target,'addMotionEffect:',second);
  assert.deepEqual(await v.list(await x.send(target,'motionEffects')), [effect, second]);
  await x.send(target,'removeMotionEffect:',effect);
  assert.deepEqual(await v.list(await x.send(target,'motionEffects')), [second]);
  assert.equal(await v.text(await x.send(effect,'keyPath')), 'center.x');
});

test('a view tells its subclass when it moves to a superview', async t => {
  const calls = [];
  const names = new Map([[0x7000,'willMoveToSuperview:'],[0x7010,'didMoveToSuperview'],[0x7020,'didAddSubview:'],[0x7030,'willRemoveSubview:']]);
  const {x, view} = await setup(t, (pc, args) => { if (names.has(pc)) calls.push([names.get(pc), args[0], args[2] ?? 0]); return pc === 0x7040 ? 1 : 0; });
  const watched = x.instance('Watched', [['willMoveToSuperview:',0x7000],['didMoveToSuperview',0x7010],['didAddSubview:',0x7020],['willRemoveSubview:',0x7030]], [], x.cls('UIView'));
  x.install({'__objc_classlist':[watched]});
  const parent = await view(watched), child = await view(watched);
  await x.send(parent,'addSubview:',child);
  assert.deepEqual(calls.map(([name, self, argument]) => [name, self === child ? 'child' : 'parent', argument === parent ? 'parent' : argument === child ? 'child' : 0]),
    [['willMoveToSuperview:','child','parent'],['didAddSubview:','parent','child'],['didMoveToSuperview','child',0]]);
  calls.length = 0;
  await x.send(child,'removeFromSuperview');
  assert.deepEqual(calls.map(([name]) => name), ['willRemoveSubview:','willMoveToSuperview:','didMoveToSuperview']);
});

test('endEditing resigns the first responder in the subtree only', async t => {
  const {x, view} = await setup(t, pc => pc === 0x7040 ? 1 : 0);
  const root = await view('UIView'), mine = await view('UIView'), outside = await view('UIView');
  const focusable = x.instance('Focusable', [['canBecomeFirstResponder',0x7040]], [], x.cls('UIView'));
  x.install({'__objc_classlist':[focusable]});
  const field = await view(focusable);
  await x.send(root,'addSubview:',mine);
  await x.send(mine,'addSubview:',field);
  assert.equal(await x.send(root,'endEditing:',1), 0);
  assert.equal(await x.send(field,'becomeFirstResponder'), 1);
  assert.equal(await x.send(outside,'endEditing:',1), 0);
  assert.equal(await x.send(field,'isFirstResponder'), 1);
  assert.equal(await x.send(root,'endEditing:',1), 1);
  assert.equal(await x.send(field,'isFirstResponder'), 0);
});

test('the system delete animation removes the views it is given', async t => {
  const {x, v, view} = await setup(t);
  const parent = await view('UIView'), child = await view('UIView');
  await x.send(parent,'addSubview:',child);
  await x.send(x.cls('UIView'),'performSystemAnimation:onViews:options:animations:completion:',0,await v.array([child]),0,0,0);
  assert.equal(await x.send(child,'superview'), 0);
});
