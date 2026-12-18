import { Argument } from "../../objc/host";
import type { UiContext } from "../touch/context";
import { CLASS, Slot } from "./constants";
import type { SearchLayout } from "./layout";

type Row = readonly [getter: string, setter: string, slot: string];
const SYNCED_FLAGS: readonly Row[] = [
  ["showsCancelButton", "setShowsCancelButton:", Slot.Cancels],
  ["showsBookmarkButton", "setShowsBookmarkButton:", Slot.Bookmarks],
  ["showsSearchResultsButton", "setShowsSearchResultsButton:", Slot.ResultsList],
  ["barStyle", "setBarStyle:", Slot.Style],
];
const FIELD_FORWARDS: readonly (readonly [string, string])[] = [
  ["text", "setText:"],
  ["placeholder", "setPlaceholder:"],
  ["keyboardType", "setKeyboardType:"],
  ["autocapitalizationType", "setAutocapitalizationType:"],
  ["autocorrectionType", "setAutocorrectionType:"],
  ["spellCheckingType", "setSpellCheckingType:"],
  ["enablesReturnKeyAutomatically", "setEnablesReturnKeyAutomatically:"],
  ["returnKeyType", "setReturnKeyType:"],
  ["keyboardAppearance", "setKeyboardAppearance:"],
  ["isSecureTextEntry", "setSecureTextEntry:"],
];
const FIRST_RESPONDER: readonly string[] = [
  "canBecomeFirstResponder",
  "becomeFirstResponder",
  "resignFirstResponder",
  "isFirstResponder",
];

/** What the app set on the bar: kept, forwarded to the text field, or reflected in the layout. */
export function installSearchRows(ctx: UiContext, layout: SearchLayout): void {
  const { stored, send } = ctx,
    method = ctx.method.bind(ctx),
    field = (self: number) => stored.get(self, Slot.Field);
  stored.install(CLASS, [
    { kind: "word", name: "delegate" },
    { kind: "word", name: "searchBarStyle" },
    { kind: "word", name: "translucent", getter: "isTranslucent" },
    { kind: "word", name: "searchResultsButtonSelected", getter: "isSearchResultsButtonSelected" },
    { kind: "word", name: "barPosition" },
    { kind: "object", name: "backgroundImage" },
    { kind: "object", name: "scopeBarBackgroundImage" },
    { kind: "object", name: "inputAccessoryView" },
  ]);
  for (const [getter, setter, slot] of SYNCED_FLAGS) {
    method(CLASS, false, getter, (self) => stored.get(self, slot));
    method(CLASS, false, setter, async (self, args) => {
      stored.set(self, slot, args(Argument.First));
      await layout.sync(self);
    });
  }
  method(CLASS, false, "setShowsCancelButton:animated:", async (self, args) => {
    stored.set(self, Slot.Cancels, args(Argument.First));
    await layout.sync(self);
  });
  method(CLASS, false, "showsScopeBar", (self) => stored.get(self, Slot.ScopeBar));
  method(CLASS, false, "setShowsScopeBar:", async (self, args) => {
    stored.set(self, Slot.ScopeBar, args(Argument.First));
    await layout.rebuild(self);
  });
  for (const [getter, setter, slot] of [
    ["scopeButtonTitles", "setScopeButtonTitles:", Slot.Titles],
    ["prompt", "setPrompt:", Slot.PromptText],
    ["barTintColor", "setBarTintColor:", Slot.Tint],
  ] as const) {
    method(CLASS, false, getter, (self) => stored.get(self, slot));
    method(CLASS, false, setter, async (self, args) => {
      await stored.hold(self, slot, args(Argument.First));
      await layout.rebuild(self);
    });
  }
  method(CLASS, false, "selectedScopeButtonIndex", (self) => stored.get(self, Slot.Scoped, -1));
  method(CLASS, false, "setSelectedScopeButtonIndex:", async (self, args) => {
    stored.set(self, Slot.Scoped, args(Argument.First));
    const control = stored.get(self, Slot.Scope);
    if (control) await send(control, "setSelectedSegmentIndex:", [args(Argument.First)]);
  });
  for (const [getter, setter] of FIELD_FORWARDS) {
    method(CLASS, false, getter, async (self) => send(field(self), getter));
    method(CLASS, false, setter, async (self, args) => {
      await send(field(self), setter, [args(Argument.First)]);
    });
  }
  for (const selector of FIRST_RESPONDER)
    method(CLASS, false, selector, (self) => send(field(self), selector));
}
