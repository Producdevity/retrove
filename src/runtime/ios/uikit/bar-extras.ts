import { floatBits, floatFromBits, WORD_BYTES } from "../abi/scalars";
import { Argument } from "../objc/host";
import { callImplementation } from "../objc/registrars";
import { structureMethod } from "./host";
import type { StoredRow } from "./stored-values";
import { classPointer, type UiContext } from "./touch/context";

const NAVIGATION = "UINavigationController";
const BAR = "UINavigationBar";
const ITEM = "UINavigationItem";
const TAB_CONTROLLER = "UITabBarController";
const TAB_BAR = "UITabBar";
const TAB_ITEM = "UITabBarItem";
const BAR_ITEM = "UIBarItem";
const BAR_BUTTON = "UIBarButtonItem";
const TOOLBAR = "UIToolbar";
const SEGMENTED = "UISegmentedControl";
const IMAGE_VIEW = "UIImageView";
const YES = 1;
const NIL = 0;
const OFFSET_FIELDS = 2;
/** How many words of key follow the value in a keyed setter. */
const Keys = { One: 1, Two: 2, Three: 3 } as const;

/** What UIBarItem gives bar button items and tab bar items alike. */
const BAR_ITEM_ROWS: readonly StoredRow[] = [
  { kind: "object", name: "landscapeImagePhone" },
  { kind: "object", name: "accessibilityIdentifier", copy: true },
  { kind: "floats", name: "imageInsets", fallback: [0, 0, 0, 0] },
  { kind: "floats", name: "landscapeImagePhoneInsets", fallback: [0, 0, 0, 0] },
];
const ROWS: Readonly<Record<string, readonly StoredRow[]>> = {
  [NAVIGATION]: [
    {
      kind: "word",
      name: "toolbarHidden",
      getter: "isToolbarHidden",
      fallback: YES,
      setters: ["setToolbarHidden:", "setToolbarHidden:animated:"],
    },
  ],
  [BAR]: [
    { kind: "object", name: "barTintColor" },
    { kind: "object", name: "backIndicatorImage" },
    { kind: "object", name: "backIndicatorTransitionMaskImage" },
    { kind: "object", name: "shadowImage" },
    { kind: "object", name: "titleTextAttributes", copy: true },
  ],
  [ITEM]: [{ kind: "word", name: "leftItemsSupplementBackButton" }],
  [TAB_CONTROLLER]: [{ kind: "object", name: "customizableViewControllers", copy: true }],
  [TAB_BAR]: [
    { kind: "object", name: "items", setters: ["setItems:", "setItems:animated:"] },
    { kind: "word", name: "selectedItem" },
    { kind: "word", name: "delegate" },
    { kind: "word", name: "itemPositioning" },
    { kind: "word", name: "itemSpacing" },
    { kind: "word", name: "itemWidth" },
    { kind: "object", name: "barTintColor" },
    { kind: "object", name: "selectedImageTintColor" },
    { kind: "object", name: "backgroundImage" },
    { kind: "object", name: "selectionIndicatorImage" },
    { kind: "object", name: "shadowImage" },
  ],
  [TAB_ITEM]: [
    { kind: "object", name: "selectedImage" },
    { kind: "object", name: "finishedSelectedImage" },
    { kind: "object", name: "finishedUnselectedImage" },
    { kind: "floats", name: "titlePositionAdjustment", fallback: [0, 0] },
  ],
  [BAR_ITEM]: BAR_ITEM_ROWS,
  [BAR_BUTTON]: [{ kind: "object", name: "possibleTitles" }],
  [TOOLBAR]: [
    { kind: "object", name: "barTintColor" },
    { kind: "word", name: "delegate" },
  ],
  [SEGMENTED]: [{ kind: "word", name: "apportionsSegmentWidthsByContent" }],
  [IMAGE_VIEW]: [{ kind: "object", name: "highlightedAnimationImages", copy: true }],
};
/** Objects keyed by the arguments that follow the value: [getter, setter, how many key words]. */
const KEYED_OBJECTS: Readonly<Record<string, readonly (readonly [string, string, number])[]>> = {
  [BAR]: [
    ["backgroundImageForBarMetrics:", "setBackgroundImage:forBarMetrics:", Keys.One],
    [
      "backgroundImageForBarPosition:barMetrics:",
      "setBackgroundImage:forBarPosition:barMetrics:",
      Keys.Two,
    ],
  ],
  [BAR_ITEM]: [["titleTextAttributesForState:", "setTitleTextAttributes:forState:", Keys.One]],
  [TOOLBAR]: [
    [
      "backgroundImageForToolbarPosition:barMetrics:",
      "setBackgroundImage:forToolbarPosition:barMetrics:",
      Keys.Two,
    ],
    ["shadowImageForToolbarPosition:", "setShadowImage:forToolbarPosition:", Keys.One],
  ],
  [SEGMENTED]: [
    ["titleTextAttributesForState:", "setTitleTextAttributes:forState:", Keys.One],
    ["backgroundImageForState:barMetrics:", "setBackgroundImage:forState:barMetrics:", Keys.Two],
    [
      "dividerImageForLeftSegmentState:rightSegmentState:barMetrics:",
      "setDividerImage:forLeftSegmentState:rightSegmentState:barMetrics:",
      Keys.Three,
    ],
  ],
  [BAR_BUTTON]: [
    ["backgroundImageForState:barMetrics:", "setBackgroundImage:forState:barMetrics:", Keys.Two],
    [
      "backgroundImageForState:style:barMetrics:",
      "setBackgroundImage:forState:style:barMetrics:",
      Keys.Three,
    ],
    [
      "backButtonBackgroundImageForState:barMetrics:",
      "setBackButtonBackgroundImage:forState:barMetrics:",
      Keys.Two,
    ],
  ],
};
/** Metric-keyed CGFloats: [getter, setter]; the key is the one metrics word after the value. */
const KEYED_FLOATS: Readonly<Record<string, readonly (readonly [string, string])[]>> = {
  [BAR]: [
    [
      "titleVerticalPositionAdjustmentForBarMetrics:",
      "setTitleVerticalPositionAdjustment:forBarMetrics:",
    ],
  ],
  [BAR_BUTTON]: [
    [
      "backgroundVerticalPositionAdjustmentForBarMetrics:",
      "setBackgroundVerticalPositionAdjustment:forBarMetrics:",
    ],
    [
      "backButtonBackgroundVerticalPositionAdjustmentForBarMetrics:",
      "setBackButtonBackgroundVerticalPositionAdjustment:forBarMetrics:",
    ],
  ],
};
/** Keyed pairs of floats, UIOffset or CGSize: class, getter, setter and how many key words follow. */
const KEYED_OFFSETS: readonly (readonly [string, string, string, number])[] = [
  [
    BAR_BUTTON,
    "titlePositionAdjustmentForBarMetrics:",
    "setTitlePositionAdjustment:forBarMetrics:",
    Keys.One,
  ],
  [
    BAR_BUTTON,
    "backButtonTitlePositionAdjustmentForBarMetrics:",
    "setBackButtonTitlePositionAdjustment:forBarMetrics:",
    Keys.One,
  ],
  [
    SEGMENTED,
    "contentPositionAdjustmentForSegmentType:barMetrics:",
    "setContentPositionAdjustment:forSegmentType:barMetrics:",
    Keys.Two,
  ],
  [SEGMENTED, "contentOffsetForSegmentAtIndex:", "setContentOffset:forSegmentAtIndex:", Keys.One],
];

/** Bars, bar items and tab bars: what an app sets is kept, and nothing draws it. */
export function installBarExtras(ctx: UiContext): void {
  for (const [className, rows] of Object.entries(ROWS)) ctx.stored.install(className, rows);
  installKeyed(ctx);
  installNavigationExtras(ctx);
  installItemExtras(ctx);
  // UIBarItem has no dealloc of its own: its two subclasses drop what it stores.
  for (const className of Object.keys(ROWS))
    if (className !== BAR_ITEM) chainDealloc(ctx, className);
}

/** Drops a class's stored values from its own dealloc, which does not know about them. */
function chainDealloc(ctx: UiContext, className: string): void {
  const own = ctx.lookup(classPointer(ctx.names, className), "dealloc");
  ctx.method(className, false, "dealloc", async (self, args) => {
    await ctx.stored.dispose(self);
    return callImplementation(own, self, args);
  });
}

function installKeyed(ctx: UiContext): void {
  const { method, stored } = ctx;
  const key = (name: string, args: (index: number) => number, from: number, count: number) =>
    `${name}:${Array.from({ length: count }, (_, index) => args(from + index)).join(":")}`;
  for (const [className, rows] of Object.entries(KEYED_OBJECTS))
    for (const [getter, setter, keys] of rows) {
      method(className, false, getter, (self, args) =>
        stored.get(self, key(getter, args, 0, keys)),
      );
      method(className, false, setter, (self, args) =>
        stored.hold(self, key(getter, args, Argument.Second, keys), args(Argument.First)),
      );
    }
  for (const [className, rows] of Object.entries(KEYED_FLOATS))
    for (const [getter, setter] of rows) {
      method(className, false, getter, (self, args) => stored.get(self, key(getter, args, 0, 1)));
      method(className, false, setter, (self, args) => {
        stored.set(self, key(getter, args, Argument.Second, 1), args(Argument.First));
      });
    }
  for (const [className, getter, setter, keys] of KEYED_OFFSETS) {
    method(
      className,
      false,
      getter,
      structureMethod((self, args, out) => {
        stored
          .floats(self, key(getter, args, 0, keys), [0, 0])
          .forEach((value, index) => ctx.write(out + index * WORD_BYTES, floatBits(value)));
      }),
    );
    method(className, false, setter, (self, args) => {
      const offset = [Argument.First, Argument.Second].map((index) => floatFromBits(args(index)));
      stored.set(self, key(getter, args, OFFSET_FIELDS, keys), offset);
    });
  }
}

function installNavigationExtras(ctx: UiContext): void {
  const { method, stored, send, alloc, names } = ctx;
  method(NAVIGATION, false, "initWithNavigationBarClass:toolbarClass:", (self) =>
    send(self, "init"),
  );
  method(NAVIGATION, false, "interactivePopGestureRecognizer", () => NIL);
  method(NAVIGATION, false, "toolbar", async (self) => {
    let toolbar = stored.get(self, "toolbar");
    if (!toolbar) {
      toolbar = Number(await send(alloc(classPointer(names, "UIToolbar")), "init"));
      await stored.hold(self, "toolbar", toolbar);
      await ctx.releaseFromHost(toolbar);
    }
    return toolbar;
  });
  method(TAB_CONTROLLER, false, "moreNavigationController", () => NIL);
  method(BAR, false, "barPosition", () => NIL);
  method(TOOLBAR, false, "barPosition", async (self) => {
    const delegate = stored.get(self, "delegate");
    return delegate ? Number(await send(delegate, "positionForBar:", [self], true)) : NIL;
  });
  method(TAB_BAR, false, "isCustomizing", () => NIL);
  method(TAB_BAR, false, "beginCustomizingItems:", () => undefined);
  method(TAB_BAR, false, "endCustomizingAnimated:", () => NIL);
  for (const [getter, setter] of [
    ["leftBarButtonItems", "left"],
    ["rightBarButtonItems", "right"],
  ] as const) {
    const single = `${setter}BarButtonItem`;
    const kept = `${setter}BarButtonItems`;
    method(ITEM, false, getter, async (self) => {
      const item = Number(await send(self, single));
      const list = stored.get(self, kept);
      const first = list ? (ctx.collections.items(list)[0] ?? NIL) : NIL;
      if (list && first === item) return list;
      return item ? ctx.autorelease(ctx.collections.collection("NSArray", [item])) : NIL;
    });
    for (const selector of [
      `set${setter === "left" ? "Left" : "Right"}BarButtonItems:`,
      `set${setter === "left" ? "Left" : "Right"}BarButtonItems:animated:`,
    ])
      method(ITEM, false, selector, async (self, args) => {
        const list = args(Argument.First);
        await stored.hold(self, kept, list);
        await send(self, `set${setter === "left" ? "Left" : "Right"}BarButtonItem:`, [
          list ? (ctx.collections.items(list)[0] ?? NIL) : NIL,
        ]);
      });
  }
  method(ITEM, false, "initWithCoder:", (self) => send(self, "initWithTitle:", [NIL]));
}

function installItemExtras(ctx: UiContext): void {
  const { method, stored, send } = ctx;
  method(TAB_ITEM, false, "init", (self) =>
    send(self, "initWithTitle:image:tag:", [NIL, NIL, NIL]),
  );
  method(TAB_ITEM, false, "initWithCoder:", (self) => send(self, "init"));
  method(TAB_ITEM, false, "initWithTitle:image:selectedImage:", async (self, args) => {
    await send(self, "initWithTitle:image:tag:", [
      args(Argument.First),
      args(Argument.Second),
      NIL,
    ]);
    await send(self, "setSelectedImage:", [args(Argument.Third)]);
    return self;
  });
  method(
    TAB_ITEM,
    false,
    "setFinishedSelectedImage:withFinishedUnselectedImage:",
    async (self, args) => {
      await stored.hold(self, "finishedSelectedImage", args(Argument.First));
      await stored.hold(self, "finishedUnselectedImage", args(Argument.Second));
    },
  );
  method(BAR_ITEM, false, "initWithCoder:", (self) => send(self, "init"));
  method(BAR_BUTTON, false, "initWithCoder:", (self) => send(self, "init"));
  method(
    BAR_BUTTON,
    false,
    "initWithImage:landscapeImagePhone:style:target:action:",
    async (self, args) => {
      await send(self, "initWithImage:style:target:action:", [
        args(Argument.First),
        args(Argument.Third),
        args(Argument.Fourth),
        args(Argument.Fifth),
      ]);
      await send(self, "setLandscapeImagePhone:", [args(Argument.Second)]);
      return self;
    },
  );
}
