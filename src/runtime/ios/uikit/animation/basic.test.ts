import { expect, test } from "vite-plus/test";
import { floatBits } from "../../abi/scalars";
import type { HostMethod } from "../../objc/host";
import { installBasicAnimations } from "./basic";
import { AnimationSymbols } from "./animation-state";
import type { PresentedLayer } from "./presentation";
import { LINEAR } from "./timing-functions";

const LAYER = 9;
const DELEGATE = 70;
const [PICTURE_A, PICTURE_B, PICTURES] = [80, 81, 90];
const setup = () => {
  const methods = new Map<string, HostMethod>(),
    sent: [number, string, number[]][] = [],
    references = new Map<number, number>(),
    numbers = new Map([
      [60, 0],
      [61, Math.PI],
    ]),
    texts = new Map<number, string>([
      [50, "opacity"],
      [51, "fade"],
      [52, AnimationSymbols._kCAFillModeForwards],
      [53, "transform.rotation.z"],
      [54, "contents"],
      [55, "strokeEnd"],
    ]),
    layer: PresentedLayer & { needsDisplay?: boolean } = {
      alpha: 1,
      transform: [1, 0, 0, 1, 0, 0],
    };
  /** What the delegate does when it hears of an end. */
  const delegate: { stopped?: (() => Promise<void>) | undefined } = {};
  let now = 0,
    next = 100;
  const count = (pointer: number, change: number) =>
    references.set(pointer, (references.get(pointer) ?? 0) + change);
  const animations = installBasicAnimations({
    hostClass: () => 0,
    method: (className, classMethod, selector, implementation) =>
      methods.set(`${classMethod ? "+" : "-"}[${className} ${selector}]`, implementation),
    alloc: () => next++,
    destroy: () => undefined,
    retain: (pointer) => {
      count(pointer, 1);
      return pointer;
    },
    release: async (pointer) => void count(pointer, -1),
    autorelease: (pointer) => pointer,
    text: (pointer) => texts.get(pointer) ?? "",
    string: () => 0,
    send: async (receiver, selector, args = []) => {
      sent.push([receiver, selector, args]);
      if (selector === "animationDidStop:finished:") await delegate.stopped?.();
      return selector === "floatValue" ? floatBits(numbers.get(receiver) ?? 0) : 0;
    },
    responds: (receiver) => receiver === DELEGATE,
    layer: () => layer,
    picture: () => layer,
    isPicture: (pointer) => pointer === PICTURE_A || pointer === PICTURE_B,
    items: (pointer) => (pointer === PICTURES ? [PICTURE_A, PICTURE_B] : []),
    curve: () => LINEAR,
    retainGraphics: () => undefined,
    releaseGraphics: async () => undefined,
    now: () => now,
  });
  const call = async (name: string, self: number, ...args: number[]) =>
    methods.get(name)?.(self, (index) => args[index] ?? 0);
  const create = async (keyPath: number, kind = "CAPropertyAnimation") =>
    Number(await call(`+[${kind} animationWithKeyPath:]`, 1, keyPath));
  const pass = async (ms: number) => {
    now += ms;
    await animations.pump();
  };
  return { animations, call, create, sent, layer, pass, references, delegate };
};

test("a forward-filled animation shows its end state until it is removed", async () => {
  const { animations, call, create, sent, layer, pass, references } = setup();
  const animation = await create(50);
  await call("-[CAAnimation setDuration:]", animation, 0, 0x3fe00000);
  await call("-[CAAnimation setToValue:]", animation, 60);
  await call("-[CAAnimation setRemovedOnCompletion:]", animation, 0);
  await call("-[CAAnimation setFillMode:]", animation, 52);
  await call("-[CAAnimation setDelegate:]", animation, DELEGATE);
  await call("-[CALayer addAnimation:forKey:]", LAYER, animation, 51);
  expect(await call("-[CALayer animationForKey:]", LAYER, 51)).toBe(animation);
  await pass(250);
  expect(layer).toMatchObject({ alpha: 1, presented: { alpha: 0.5 } });
  expect(sent.some(([, selector]) => selector === "animationDidStop:finished:")).toBe(false);
  await pass(250);
  expect(sent.at(-1)).toEqual([DELEGATE, "animationDidStop:finished:", [animation, 1]]);
  expect(layer.presented?.alpha).toBe(0);
  expect(animations.pending()).toBe(false);
  expect(references.get(LAYER)).toBe(0);
  await call("-[CALayer removeAnimationForKey:]", LAYER, 51);
  expect(layer.presented).toBeUndefined();
  expect(sent.filter(([, selector]) => selector === "animationDidStop:finished:")).toHaveLength(1);
  expect(references.get(animation)).toBe(0);
});

test("removing an animation stops it unfinished and leaves the model value alone", async () => {
  const { call, create, sent, layer } = setup();
  const animation = await create(50);
  await call("-[CAAnimation setToValue:]", animation, 60);
  await call("-[CAAnimation setDelegate:]", animation, DELEGATE);
  await call("-[CALayer addAnimation:forKey:]", LAYER, animation, 51);
  expect(layer.alpha).toBe(1);
  await call("-[CALayer removeAllAnimations]", LAYER);
  expect(layer.presented).toBeUndefined();
  expect(sent.at(-1)).toEqual([DELEGATE, "animationDidStop:finished:", [animation, 0]]);
});

test("speed shortens a rotation, which then returns to the layer's own transform", async () => {
  const { call, create, layer, pass } = setup();
  const animation = await create(53);
  await call("-[CAAnimation setDuration:]", animation, 0, 0x3ff00000);
  await call("-[CAAnimation setSpeed:]", animation, floatBits(2));
  await call("-[CAAnimation setToValue:]", animation, 61);
  await call("-[CALayer addAnimation:forKey:]", LAYER, animation, 0);
  await pass(250);
  expect(layer.presented?.transform?.map((value) => Math.round(value) + 0)).toEqual([
    0, 1, -1, 0, 0, 0,
  ]);
  await pass(250);
  expect(layer.presented).toBeUndefined();
});

test("picture keyframes repeat forever without keeping their layer alive", async () => {
  const { animations, call, create, layer, pass, references } = setup();
  const animation = await create(54, "CAPropertyAnimation");
  await call("-[CAAnimation setDuration:]", animation, 0, 0x3ff00000);
  await call("-[CAAnimation setRepeatCount:]", animation, floatBits(Infinity));
  await call("-[CAAnimation setValues:]", animation, PICTURES);
  await call("-[CALayer addAnimation:forKey:]", LAYER, animation, 0);
  expect(layer.presented?.contents).toBe(PICTURE_A);
  layer.needsDisplay = false;
  await pass(100);
  expect(layer.needsDisplay).toBe(false);
  await pass(500);
  expect(layer).toMatchObject({ needsDisplay: true, presented: { contents: PICTURE_B } });
  await pass(100_500);
  expect(layer.presented?.contents).toBe(PICTURE_A);
  expect(references.get(LAYER)).toBeUndefined();
  await animations.forget(LAYER);
  expect(layer.presented).toBeUndefined();
  expect(references.get(animation)).toBe(0);
});

test("a stored layer value such as strokeEnd animates from its model value", async () => {
  const { call, create, layer, pass } = setup();
  layer.extras = { numbers: new Map([["strokeEnd", [1]]]) };
  const animation = await create(55);
  await call("-[CAAnimation setDuration:]", animation, 0, 0x3fe00000);
  await call("-[CAAnimation setToValue:]", animation, 60);
  await call("-[CALayer addAnimation:forKey:]", LAYER, animation, 0);
  await pass(250);
  expect(layer.presented?.numbers?.get("strokeEnd")).toBeCloseTo(0.5);
  expect(layer.needsDisplay).toBe(true);
  expect(layer.alpha).toBe(1);
  await pass(250);
  expect(layer.presented).toBeUndefined();
});

test("attached keys identify an animation", async () => {
  const { call, create, references } = setup();
  const animation = await create(50);
  await call("-[CAAnimation setValue:forKey:]", animation, 77, 51);
  expect(await call("-[CAAnimation valueForKey:]", animation, 51)).toBe(77);
  await call("-[CAAnimation dealloc]", animation);
  expect(references.get(77)).toBe(0);
});

test("a delegate that runs the main loop hears there of the animations that ended with it", async () => {
  const { call, create, sent, pass, references, delegate } = setup();
  const stopped = () =>
    sent
      .filter(([, selector]) => selector === "animationDidStop:finished:")
      .map(([, , [who]]) => who);
  const animations = [await create(50), await create(53)];
  for (const animation of animations) {
    await call("-[CAAnimation setDuration:]", animation, 0, 0x3fe00000);
    await call("-[CAAnimation setToValue:]", animation, 60);
    await call("-[CAAnimation setDelegate:]", animation, DELEGATE);
    await call("-[CALayer addAnimation:forKey:]", LAYER, animation, 0);
  }
  delegate.stopped = async () => {
    delegate.stopped = undefined;
    await pass(0);
    expect(stopped()).toEqual(animations);
  };
  await pass(500);
  expect(stopped()).toEqual(animations);
  expect(animations.map((animation) => references.get(animation))).toEqual([0, 0]);
});
