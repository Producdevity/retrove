import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {serviceApp, Guest} from './service-app.mjs';
import {constant, withFramework} from './framework.mjs';
import {floatBits, floatFromBits} from '../../src/runtime/ios/abi/scalars.ts';

const Selector = {Present:0, Dismiss:1, Animate:2, Ended:3, Interact:4};
const FROM = '_UITransitionContextFromViewControllerKey', TO = '_UITransitionContextToViewControllerKey';

/** An app whose delegate object animates transitions by moving the arriving view into the container. */
async function app(t, {interactive = false} = {}) {
  const x = await withFramework(await serviceApp(t, [
    'animationControllerForPresentedController:presentingController:sourceController:',
    'animationControllerForDismissedController:', 'animateTransition:', 'animationEnded:',
    ...(interactive ? ['interactionControllerForPresentation:'] : []),
  ]), 'View controller transitions');
  const y = Object.assign(x, {contexts: [], log: []});
  for (const index of [Selector.Present, Selector.Dismiss]) x.hooks.set(x.selectorFor(index), args => { y.log.push(args.slice(2, 5)); return args[0]; });
  x.hooks.set(x.selectorFor(Selector.Animate), async args => {
    const context = args[2], container = await x.send(context, 'containerView');
    const arriving = await x.send(context, 'viewControllerForKey:', x.read(x.objc.resolveData(TO)));
    await x.send(container, 'addSubview:', await x.send(arriving, 'view'));
    y.contexts.push(context);
  });
  y.modal = await x.make('UIViewController');
  await x.send(y.modal, 'setTransitioningDelegate:', x.state.observer);
  y.superview = async controller => x.send(await x.send(controller, 'view'), 'superview');
  y.controller = async (context, key) => x.send(context, 'viewControllerForKey:', x.read(x.objc.resolveData(key)));
  y.frame = async (context, selector, controller) => {
    const at = x.heap.zero(16);
    await x.f('_objc_msgSend_stret', at, context, x.sel(selector), controller);
    return [0, 4, 8, 12].map(offset => floatFromBits(x.read(at + offset)));
  };
  y.blocks = () => x.calls.filter(([pc]) => pc === Guest.Block).length;
  return y;
}

test('an app animates a presentation and its dismissal', async t => {
  const x = await app(t), {root} = x.state, window = await x.superview(root);
  await x.send(root, 'presentViewController:animated:completion:', x.modal, 1, x.block().pointer);
  const [context] = x.contexts, container = await x.send(context, 'containerView');
  assert.deepEqual(x.log, [[x.modal, root, root]]);
  assert.deepEqual([await x.controller(context, FROM), await x.controller(context, TO)], [root, x.modal]);
  assert.deepEqual(await x.frame(context, 'finalFrameForViewController:', x.modal), await x.frame(context, 'initialFrameForViewController:', root));
  assert.deepEqual(await x.frame(context, 'initialFrameForViewController:', x.modal), [0, 0, 0, 0]);
  assert.equal(await x.superview(root), container);
  assert.equal(await x.send(x.modal, 'isBeingPresented'), 1);
  assert.equal(x.blocks(), 0);
  await x.send(context, 'completeTransition:', 1);
  assert.equal(x.blocks(), 1);
  assert.equal(await x.superview(root), window);
  assert.equal(await x.superview(x.modal), container);
  assert.equal(await x.send(root, 'presentedViewController'), x.modal);
  assert.ok(x.calls.some(([pc, args]) => pc === x.selectorFor(Selector.Ended) && args[2] === 1));

  await x.send(root, 'dismissViewControllerAnimated:completion:', 1, x.block().pointer);
  assert.equal(await x.send(x.contexts[1], 'containerView'), container);
  assert.deepEqual([await x.controller(x.contexts[1], FROM), await x.controller(x.contexts[1], TO)], [x.modal, root]);
  await x.send(x.contexts[1], 'completeTransition:', 1);
  assert.equal(x.blocks(), 2);
  assert.equal(await x.superview(root), window);
  assert.equal(await x.superview(x.modal), 0);
  assert.equal(await x.send(root, 'presentedViewController'), 0);
});

test('a transition without animation asks nobody', async t => {
  const x = await app(t), {root} = x.state;
  await x.send(root, 'presentViewController:animated:completion:', x.modal, 0, x.block().pointer);
  assert.deepEqual([x.log, x.blocks()], [[], 1]);
  assert.equal(await x.superview(x.modal), await x.superview(root));
});

test('the player can call off a presentation or see it through', async t => {
  const x = await app(t, {interactive: true}), {root} = x.state;
  const drive = await x.make('UIPercentDrivenInteractiveTransition');
  x.hooks.set(x.selectorFor(Selector.Interact), () => drive);
  await x.send(root, 'presentViewController:animated:completion:', x.modal, 1, 0);
  assert.equal(x.contexts.length, 0);
  await x.send(drive, 'updateInteractiveTransition:', floatBits(0.25));
  assert.equal(await x.send(drive, 'percentComplete'), floatBits(0.25));
  await x.send(drive, 'cancelInteractiveTransition');
  assert.equal(await x.send(root, 'presentedViewController'), 0);
  assert.equal(await x.superview(x.modal), 0);
  await x.send(root, 'presentViewController:animated:completion:', x.modal, 1, 0);
  await x.send(drive, 'finishInteractiveTransition');
  assert.equal(await x.send(x.contexts[0], 'transitionWasCancelled'), 0);
  await x.send(x.contexts[0], 'completeTransition:', 1);
  assert.equal(await x.send(root, 'presentedViewController'), x.modal);
  assert.equal(await constant(x, FROM), 'UITransitionContextFromViewController');
});
