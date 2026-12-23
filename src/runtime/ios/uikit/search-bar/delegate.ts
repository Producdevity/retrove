import { Argument } from "../../objc/host";
import { truthy } from "../gesture/arbitration";
import type { UiContext } from "../touch/context";
import {
  Action,
  CLASS,
  DISPLAY_CONTROLLER_EVENTS,
  SET_DISPLAY_CONTROLLER,
  Slot,
} from "./constants";

/** The search bar is its text field's delegate and translates those calls to its own delegate. */
export function installDelegateForwarding(ctx: UiContext): void {
  const { stored, send } = ctx,
    method = ctx.method.bind(ctx);
  const ask = async (self: number, selector: string, args: number[] = []): Promise<boolean> => {
    const delegate = stored.get(self, Slot.Delegate);
    if (!delegate || !ctx.helpers.responds(delegate, selector)) return true;
    const result = await send(delegate, selector, [self, ...args]);
    return result === undefined || truthy(result);
  };
  const tell = async (self: number, selector: string, args: number[] = []): Promise<void> => {
    await ask(self, selector, args);
  };
  const inform = async (self: number, event: string, args: number[] = []): Promise<void> => {
    const display = stored.get(self, Slot.Display);
    if (display) await send(display, event, args);
  };
  method(CLASS, false, SET_DISPLAY_CONTROLLER, (self, args) =>
    stored.set(self, Slot.Display, args(Argument.First)),
  );
  const relay = (selector: string, searchBar: string, asks: boolean) =>
    method(CLASS, false, selector, async (self) =>
      asks ? Number(await ask(self, searchBar)) : tell(self, searchBar),
    );
  relay("textFieldShouldBeginEditing:", "searchBarShouldBeginEditing:", true);
  relay("textFieldShouldEndEditing:", "searchBarShouldEndEditing:", true);
  method(CLASS, false, "textFieldDidBeginEditing:", async (self) => {
    await inform(self, DISPLAY_CONTROLLER_EVENTS.Began);
    await tell(self, "searchBarTextDidBeginEditing:");
  });
  relay("textFieldDidEndEditing:", "searchBarTextDidEndEditing:", false);
  method(
    CLASS,
    false,
    "textField:shouldChangeCharactersInRange:replacementString:",
    async (self, args) =>
      Number(
        await ask(self, "searchBar:shouldChangeTextInRange:replacementText:", [
          args(Argument.Second),
          args(Argument.Third),
          args(Argument.Fourth),
        ]),
      ),
  );
  method(CLASS, false, "textFieldShouldReturn:", async (self) => {
    await tell(self, "searchBarSearchButtonClicked:");
    return 1;
  });
  method(CLASS, false, Action.Changed, async (self) => {
    const text = Number(await send(stored.get(self, Slot.Field), "text"));
    await tell(self, "searchBar:textDidChange:", [text]);
    await inform(self, DISPLAY_CONTROLLER_EVENTS.Text, [text]);
  });
  method(CLASS, false, Action.Cancel, async (self) => {
    await tell(self, "searchBarCancelButtonClicked:");
    await inform(self, DISPLAY_CONTROLLER_EVENTS.Cancelled);
  });
  method(CLASS, false, Action.Bookmark, (self) => tell(self, "searchBarBookmarkButtonClicked:"));
  method(CLASS, false, Action.Results, (self) => tell(self, "searchBarResultsListButtonClicked:"));
  method(CLASS, false, Action.Scope, async (self) => {
    const index = Number(await send(stored.get(self, Slot.Scope), "selectedSegmentIndex"));
    stored.set(self, Slot.Scoped, index);
    await tell(self, "searchBar:selectedScopeButtonIndexDidChange:", [index]);
    await inform(self, DISPLAY_CONTROLLER_EVENTS.Scope, [index]);
  });
}
