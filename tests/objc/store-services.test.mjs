import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {doubleBits} from '../../src/runtime/ios/abi/scalars.ts';
import {readString} from '../../src/runtime/memory/guest-memory.ts';

const Guest = {Launch:0x6ff0, Updated:0x7000, RestoreFailed:0x7010, Saved:0x7020};
const FAILED = 2;
/** Runs an app, whose delegate is also the observer, so queued callbacks are delivered. */
async function services(t) {
  const calls = [], hooks = new Map(), stop = new AbortController();
  let observer = 0;
  const x = await fixture(t, async (pc, args) => {
    if (pc === Guest.Launch) {
      observer = args[0];
      await x.send(await x.send(await x.send(x.cls('UIWindow'),'alloc'),'init'),'makeKeyAndVisible');
      return 1;
    }
    await hooks.get(pc)?.(args);
    calls.push([pc, args]);
    return 0;
  }, new Map(), {}, {graphics: () => ({canvas:Object.assign(new EventTarget(),{style:{}})}), signal:stop.signal});
  const delegate = x.instance('Observer', [['application:didFinishLaunchingWithOptions:',Guest.Launch],['paymentQueue:updatedTransactions:',Guest.Updated],['paymentQueue:restoreCompletedTransactionsFailedWithError:',Guest.RestoreFailed],['image:didFinishSavingWithError:contextInfo:',Guest.Saved]]);
  x.install({'__objc_classlist':[delegate]});
  const string = value => x.send(x.cls('NSString'),'stringWithUTF8String:',x.heap.string(value));
  const running = x.f('_UIApplicationMain',1,0,0,await string('Observer')).catch(error => { if (!stop.signal.aborted) throw error; });
  const turn = () => Promise.race([running, new Promise(resolve => setTimeout(resolve, 80))]);
  t.onTestFinished(async () => { stop.abort(); await running; });
  await turn();
  return {...x, calls, hooks, turn, observer, string};
}

test('a payment fails as not allowed and stays queued until the app finishes it', async t => {
  const x = await services(t), queue = await x.send(x.cls('SKPaymentQueue'),'defaultQueue'), seen = {};
  const payment = await x.send(x.cls('SKPayment'),'paymentWithProductIdentifier:',await x.string('chapters'));
  x.hooks.set(Guest.Updated, async ([,, sender, transactions]) => {
    seen.queue = sender;
    seen.transaction = await x.send(transactions,'objectAtIndex:',0);
    seen.state = await x.send(seen.transaction,'transactionState');
    seen.payment = await x.send(seen.transaction,'payment');
    seen.code = await x.send(await x.send(seen.transaction,'error'),'code');
  });
  await x.send(queue,'addTransactionObserver:',x.observer);
  await x.send(queue,'addPayment:',payment);
  assert.equal(x.calls.length, 0);
  await x.turn();
  assert.deepEqual([seen.queue, seen.state, seen.payment, seen.code], [queue, FAILED, payment, 4]);
  assert.equal(await x.send(await x.send(queue,'transactions'),'count'), 1);
  await x.send(queue,'finishTransaction:',seen.transaction);
  assert.equal(await x.send(await x.send(queue,'transactions'),'count'), 0);
});
test('restoring purchases reports a failure to the observer', async t => {
  const x = await services(t), queue = await x.send(x.cls('SKPaymentQueue'),'defaultQueue');
  await x.send(queue,'addTransactionObserver:',x.observer);
  await x.send(queue,'restoreCompletedTransactions');
  await x.turn();
  assert.deepEqual(x.calls.map(([pc]) => pc), [Guest.RestoreFailed]);
});
test('an achievement keeps its identifier and progress', async t => {
  const x = await services(t), achievement = await x.send(await x.send(x.cls('GKAchievement'),'alloc'),'initWithIdentifier:',await x.string('ghost'));
  const bits = doubleBits(62.5);
  await x.send(achievement,'setPercentComplete:',Number(bits & 0xffffffffn),Number(bits >> 32n));
  assert.equal(await x.send(achievement,'percentComplete'), bits);
  assert.equal(await x.send(achievement,'isCompleted'), 0);
  assert.equal(readString(x.cpu, await x.send(await x.send(achievement,'identifier'),'UTF8String')), 'ghost');
});
test('saving to the photo album tells the target that access was denied', async t => {
  const x = await services(t);
  let code;
  x.hooks.set(Guest.Saved, async ([,,, error]) => { code = await x.send(error,'code'); });
  x.f('_UIImageWriteToSavedPhotosAlbum',11,x.observer,x.sel('image:didFinishSavingWithError:contextInfo:'),77);
  await x.turn();
  const [[, [,, image,, context]]] = x.calls;
  assert.deepEqual([image, context, code | 0], [11, 77, -3311]);
});
