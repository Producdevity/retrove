import { doubleFromBits } from "../../abi/scalars";
import type { GuestArguments } from "../../objc/host";
import { SkClass } from "../constants";
import { flag, float, type SkHost } from "../host";
import type { ActionObjects, ActionUses } from "./action-objects";
import {
  Animated,
  groupDuration,
  makeSpec,
  sequenceDuration,
  type ActionBody,
  type AnimatedName,
  type Change,
} from "./spec";

const { X, Y, Rotation, XScale, YScale, Alpha, Speed, Width, Height } = Animated;
type Mode = Change["mode"];
/** Actions that animate numbers: the value each float argument belongs to, then a duration. */
const VALUE_ACTIONS: readonly (readonly [string, Mode, ...AnimatedName[]])[] = [
  ["moveByX:y:duration:", "by", X, Y],
  ["moveBy:duration:", "by", X, Y],
  ["moveTo:duration:", "to", X, Y],
  ["moveToX:duration:", "to", X],
  ["moveToY:duration:", "to", Y],
  ["rotateByAngle:duration:", "by", Rotation],
  ["rotateToAngle:duration:", "to", Rotation],
  ["resizeByWidth:height:duration:", "by", Width, Height],
  ["resizeToWidth:height:duration:", "to", Width, Height],
  ["resizeToWidth:duration:", "to", Width],
  ["resizeToHeight:duration:", "to", Height],
  ["scaleXBy:y:duration:", "times", XScale, YScale],
  ["scaleXTo:y:duration:", "to", XScale, YScale],
  ["scaleXTo:duration:", "to", XScale],
  ["scaleYTo:duration:", "to", YScale],
  ["fadeAlphaBy:duration:", "by", Alpha],
  ["fadeAlphaTo:duration:", "to", Alpha],
  ["speedBy:duration:", "by", Speed],
  ["speedTo:duration:", "to", Speed],
];
/** One factor for both axes. */
const SCALE_ACTIONS = [
  ["scaleBy:duration:", "times"],
  ["scaleTo:duration:", "to"],
] as const;

const Index = { First: 0, Second: 1, Third: 2, Fourth: 3, Fifth: 4 } as const;
/** An NSTimeInterval, which is not aligned to an even argument. */
const seconds = (args: GuestArguments, index: number): number =>
  doubleFromBits(args(index), args(index + 1));

type Creator = (selector: string, make: (args: GuestArguments) => Made | Promise<Made>) => void;
interface Made extends ActionUses {
  readonly body: ActionBody;
  readonly duration?: number;
}

function installValueActions(create: Creator): void {
  for (const [selector, mode, ...names] of VALUE_ACTIONS)
    create(selector, (args) => ({
      body: {
        kind: "change",
        changes: names.map((name, index) => ({ name, mode, amount: float(args, index) })),
      },
      duration: seconds(args, names.length),
    }));
  for (const [selector, mode] of SCALE_ACTIONS)
    create(selector, (args) => ({
      body: {
        kind: "change",
        changes: [XScale, YScale].map((name) => ({ name, mode, amount: float(args, 0) })),
      },
      duration: seconds(args, Index.Second),
    }));
  create("rotateToAngle:duration:shortestUnitArc:", (args) => ({
    body: {
      kind: "change",
      changes: [
        {
          name: Rotation,
          mode: flag(args, Index.Fourth) ? "shortest" : "to",
          amount: float(args, 0),
        },
      ],
    },
    duration: seconds(args, Index.Second),
  }));
  for (const [selector, amount] of [
    ["fadeInWithDuration:", 1],
    ["fadeOutWithDuration:", 0],
  ] as const)
    create(selector, (args) => ({
      body: {
        kind: "change",
        changes: [{ name: Alpha, mode: "to", amount, back: 1 - amount }],
      },
      duration: seconds(args, 0),
    }));
}

function installSpriteActions(host: SkHost, create: Creator): void {
  create("colorizeWithColor:colorBlendFactor:duration:", (args) => ({
    body: { kind: "colorize", color: host.rgba(args(0)), blendFactor: float(args, Index.Second) },
    duration: seconds(args, Index.Third),
  }));
  create("colorizeWithColorBlendFactor:duration:", (args) => ({
    body: { kind: "colorize", color: undefined, blendFactor: float(args, 0) },
    duration: seconds(args, Index.Second),
  }));
  const animate = (args: GuestArguments, resize: boolean, restore: boolean): Made => {
    const textures = [...host.items(args(0))];
    return {
      body: { kind: "textures", textures, resize, restore },
      duration: textures.length * seconds(args, Index.Second),
      objects: textures,
    };
  };
  create("animateWithTextures:timePerFrame:", (args) => animate(args, false, false));
  create("animateWithTextures:timePerFrame:resize:restore:", (args) =>
    animate(args, flag(args, Index.Fourth), flag(args, Index.Fifth)),
  );
  for (const [selector, resizes] of [
    ["setTexture:", false],
    ["setTexture:resize:", true],
  ] as const)
    create(selector, (args) => ({
      body: {
        kind: "texture",
        texture: args(0),
        resize: resizes && flag(args, Index.Second),
      },
      objects: [args(0)],
    }));
}

function installPathActions(host: SkHost, create: Creator): void {
  const follow = (path: number, offset: boolean, orient: boolean, duration: number): Made => {
    const segments = path ? host.graphics().pathSegments(path) : undefined;
    if (!segments) return host.invalid("followPath: needs a CGPath");
    return {
      body: { kind: "path", segments: [...segments], offset, orient, backwards: false },
      duration,
    };
  };
  create("followPath:duration:", (args) =>
    follow(args(0), true, true, seconds(args, Index.Second)),
  );
  create("followPath:asOffset:orientToPath:duration:", (args) =>
    follow(args(0), flag(args, Index.Second), flag(args, Index.Third), seconds(args, Index.Fourth)),
  );
}

function installAppActions(host: SkHost, create: Creator): void {
  create("runBlock:", async (args) => {
    const block = await host.copyBlock(args(0));
    return { body: { kind: "block", block, queue: 0 }, blocks: [block] };
  });
  create("runBlock:queue:", async (args) => {
    const block = await host.copyBlock(args(0));
    return { body: { kind: "block", block, queue: args(Index.Second) }, blocks: [block] };
  });
  create("customActionWithDuration:actionBlock:", async (args) => {
    const block = await host.copyBlock(args(Index.Third));
    return { body: { kind: "custom", block }, duration: seconds(args, 0), blocks: [block] };
  });
  create("performSelector:onTarget:", (args) => ({
    body: {
      kind: "perform",
      selector: host.core.memory.cString(args(0)),
      target: args(Index.Second),
    },
    objects: [args(Index.Second)],
  }));
  create("removeFromParent", () => ({ body: { kind: "remove" } }));
  create("playSoundFileNamed:waitForCompletion:", (args) => ({
    body: { kind: "sound", file: host.text(args(0)), wait: flag(args, Index.Second) },
  }));
}

function installCompoundActions(host: SkHost, actions: ActionObjects, create: Creator): void {
  for (const [selector, kind, total] of [
    ["sequence:", "sequence", sequenceDuration],
    ["group:", "group", groupDuration],
  ] as const)
    create(selector, (args) => {
      const objects = [...host.items(args(0))];
      const inner = objects.map((action) => actions.spec(action));
      return { body: { kind, actions: inner }, duration: total(inner), objects };
    });
  create("repeatAction:count:", (args) => {
    const action = actions.spec(args(0)),
      count = args(Index.Second);
    return {
      body: { kind: "repeat", action, count },
      duration: action.duration * count,
      objects: [args(0)],
    };
  });
  create("repeatActionForever:", (args) => ({
    body: { kind: "repeat", action: actions.spec(args(0)), count: Infinity },
    duration: Infinity,
    objects: [args(0)],
  }));
  create("runAction:onChildWithName:", (args) => ({
    body: {
      kind: "child",
      action: actions.spec(args(0)),
      source: args(0),
      name: host.text(args(Index.Second)),
    },
    objects: [args(0)],
  }));
  create("waitForDuration:", (args) => ({
    body: { kind: "idle", range: 0 },
    duration: seconds(args, 0),
  }));
  create("waitForDuration:withRange:", (args) => ({
    body: { kind: "idle", range: seconds(args, Index.Third) },
    duration: seconds(args, 0),
  }));
}

/** SKAction's class methods, each of which returns an autoreleased action. */
export function installActionFactories(host: SkHost, actions: ActionObjects): void {
  const create: Creator = (selector, make) =>
    host.method(SkClass.Action, true, selector, async (_, args) => {
      const { body, duration, ...uses } = await make(args);
      return host.autorelease(actions.create(makeSpec(body, duration), uses));
    });
  installValueActions(create);
  installSpriteActions(host, create);
  installPathActions(host, create);
  installAppActions(host, create);
  installCompoundActions(host, actions, create);
}
