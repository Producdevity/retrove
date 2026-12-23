import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';

const Guest = {Launch:0x6ff0, Response:0x7000, Finished:0x7010, Failed:0x7020, Closed:0x7030, Restore:0x7040, Block:0x7051};
const SELECTORS = [['productsRequest:didReceiveResponse:',Guest.Response],['requestDidFinish:',Guest.Finished],['request:didFailWithError:',Guest.Failed],['productViewControllerDidFinish:',Guest.Closed],['paymentQueue:restoreCompletedTransactionsFailedWithError:',Guest.Restore]];

/** Runs an app whose delegate is also the store observer. */
async function store(t) {
  const calls = [], hooks = new Map(), stop = new AbortController(), state = {observer:0, root:0};
  const x = await fixture(t, async (pc, args) => {
    if (pc === Guest.Launch) {
      state.observer = args[0];
      const window = await x.send(await x.send(x.cls('UIWindow'),'alloc'),'init');
      state.root = await x.send(await x.send(x.cls('UIViewController'),'alloc'),'init');
      await x.send(window,'setRootViewController:',state.root);
      await x.send(window,'makeKeyAndVisible');
      return 1;
    }
    await hooks.get(pc)?.(args);
    calls.push([pc, args]);
    return 0;
  }, new Map(), {}, {graphics: () => ({canvas:Object.assign(new EventTarget(),{style:{}})}), signal:stop.signal});
  const values = guestValues(x);
  const delegate = x.instance('Observer', [['application:didFinishLaunchingWithOptions:',Guest.Launch], ...SELECTORS]);
  x.install({'__objc_classlist':[delegate]});
  const running = x.f('_UIApplicationMain',1,0,0,await values.str('Observer')).catch(error => { if (!stop.signal.aborted) throw error; });
  const turn = () => Promise.race([running, new Promise(resolve => setTimeout(resolve, 80))]);
  t.onTestFinished(async () => { stop.abort(); await running; });
  await turn();
  const make = async (name, initializer = 'init', ...args) => x.send(await x.send(x.cls(name),'alloc'), initializer, ...args);
  return {...x, ...values, calls, hooks, turn, state, make};
}
const request = async (x, ...ids) => {
  const set = await x.send(x.cls('NSSet'),'setWithArray:',await x.array(await Promise.all(ids.map(id => x.str(id)))));
  const result = await x.make('SKProductsRequest','initWithProductIdentifiers:',set);
  await x.send(result,'setDelegate:',x.state.observer);
  return result;
};

test('a products request finishes with no products and every identifier invalid', async t => {
  const x = await store(t), seen = {}, order = [], pending = await request(x, 'gems', 'chapters');
  x.hooks.set(Guest.Response, async ([,, sender, response]) => {
    seen.sender = sender;
    seen.products = await x.send(await x.send(response,'products'),'count');
    seen.invalid = (await x.texts(await x.send(response,'invalidProductIdentifiers'))).sort();
  });
  await x.send(pending,'start');
  assert.equal(x.calls.length, 0);
  await x.turn();
  for (const [pc] of x.calls) order.push(pc);
  assert.deepEqual(order, [Guest.Response, Guest.Finished]);
  assert.deepEqual([seen.sender, seen.products, seen.invalid], [pending, 0, ['chapters', 'gems']]);
  assert.equal(x.calls[1][1][2], pending);
});

test('a cancelled products request calls nothing back', async t => {
  const x = await store(t), pending = await request(x, 'gems');
  await x.send(pending,'start');
  await x.send(pending,'cancel');
  await x.turn();
  assert.equal(x.calls.length, 0);
});

test('a receipt refresh cannot reach the store', async t => {
  const x = await store(t), properties = await x.send(x.cls('NSDictionary'),'dictionary');
  const refresh = await x.make('SKReceiptRefreshRequest','initWithReceiptProperties:',properties);
  assert.equal(await x.send(await x.send(refresh,'receiptProperties'),'count'), 0);
  await x.send(refresh,'setDelegate:',x.state.observer);
  let code;
  x.hooks.set(Guest.Failed, async ([,,, error]) => { code = await x.send(error,'code'); });
  await x.send(refresh,'start');
  await x.turn();
  assert.deepEqual(x.calls.map(([pc]) => pc), [Guest.Failed]);
  assert.equal(code, 0);
});

test('a mutable payment keeps copies of the username and request data', async t => {
  const x = await store(t), payment = await x.make('SKMutablePayment');
  assert.equal(await x.send(payment,'quantity'), 1);
  assert.equal(await x.send(payment,'applicationUsername'), 0);
  const name = await x.send(x.cls('NSMutableString'),'stringWithString:',await x.str('player-1'));
  await x.send(payment,'setApplicationUsername:',name);
  await x.send(name,'appendString:',await x.str('!'));
  assert.equal(await x.text(await x.send(payment,'applicationUsername')), 'player-1');
  const data = await x.send(x.cls('NSData'),'dataWithBytes:length:',x.heap.string('abc'),3);
  await x.send(payment,'setRequestData:',data);
  assert.equal(await x.send(await x.send(payment,'requestData'),'length'), 3);
  await x.send(payment,'setApplicationUsername:',0);
  assert.equal(await x.send(payment,'applicationUsername'), 0);
  await x.send(payment,'setProductIdentifier:',await x.str('gems'));
  assert.equal(await x.text(await x.send(payment,'productIdentifier')), 'gems');
  await x.send(payment,'release');
});

test('restoring with an application username fails like a plain restore, and downloads are inert', async t => {
  const x = await store(t), queue = await x.send(x.cls('SKPaymentQueue'),'defaultQueue');
  await x.send(queue,'addTransactionObserver:',x.state.observer);
  await x.send(queue,'restoreCompletedTransactionsWithApplicationUsername:',await x.str('player-1'));
  await x.send(queue,'startDownloads:',await x.array([]));
  await x.turn();
  assert.deepEqual(x.calls.map(([pc]) => pc), [Guest.Restore]);
  assert.equal(await x.send(x.cls('SKPaymentQueue'),'canMakePayments'), 0);
});

test('the store product screen fails to load and closes when shown', async t => {
  const x = await store(t), screen = await x.make('SKStoreProductViewController'), block = x.heap.zero(20), copy = x.heap.zero(20);
  x.write(copy + 12, Guest.Block);
  x.objc.setDispatch({copy: async value => value && copy, release: async () => {}, pollMain: async () => {}});
  let result;
  x.hooks.set(Guest.Block, async ([, loaded, error]) => { result = [loaded, await x.send(error,'code'), await x.text(await x.send(error,'domain'))]; });
  await x.send(screen,'loadProductWithParameters:completionBlock:',await x.send(x.cls('NSDictionary'),'dictionary'),block);
  await x.turn();
  assert.deepEqual(result, [0, 0, 'SKErrorDomain']);
  await x.send(screen,'setDelegate:',x.state.observer);
  x.calls.length = 0;
  await x.send(x.state.root,'presentModalViewController:animated:',screen,0);
  await x.turn();
  assert.deepEqual(x.calls.map(([pc, [, , sender]]) => [pc, sender]), [[Guest.Closed, screen]]);
});

test('the StoreKit constants hold their documented text', async t => {
  const x = await store(t);
  for (const [symbol, text] of [['_SKErrorDomain','SKErrorDomain'],['_SKReceiptPropertyIsVolumePurchase','vpp'],['_SKStoreProductParameterITunesItemIdentifier','id']])
    assert.equal(await x.text(x.read(x.objc.resolveData(symbol))), text, symbol);
});

test('an observer that another one removes hears nothing more', async t => {
  const x = await store(t), queue = await x.send(x.cls('SKPaymentQueue'),'defaultQueue'), second = await x.send(x.read(x.state.observer),'new');
  x.hooks.set(Guest.Restore, async ([self]) => { if (self === x.state.observer) await x.send(queue,'removeTransactionObserver:',second); });
  for (const observer of [x.state.observer, second]) await x.send(queue,'addTransactionObserver:',observer);
  await x.send(queue,'restoreCompletedTransactions');
  await x.turn();
  assert.deepEqual(x.calls.map(([pc, [self]]) => [pc, self]), [[Guest.Restore, x.state.observer]]);
});
