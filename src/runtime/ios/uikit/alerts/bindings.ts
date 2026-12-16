import { Argument } from "../../objc/host";
import { Alerts } from "./model";
import { presentAlert } from "./dialog";
import {
  ALERT_CLASS,
  AlertArgument,
  AlertCallback,
  AlertLimit,
  SHEET_CLASS,
  SheetArgument,
  SheetCallback,
} from "./types";
import type { AlertCallbacks, AlertHost, AlertState } from "./types";

function addButton(host: AlertHost, state: AlertState, pointer: number): number {
  if (state.buttons.length >= AlertLimit.Buttons) throw new Error("Alert button limit exceeded.");
  state.buttons.push(pointer ? host.text(pointer) : "");
  return state.buttons.length - 1;
}
function addOtherButtons(
  host: AlertHost,
  state: AlertState,
  args: (index: number) => number,
  first: number,
): void {
  for (let index = first; ; index++) {
    const title = args(index);
    if (!title) break;
    const button = addButton(host, state, title);
    if (state.firstOther < 0) state.firstOther = button;
  }
}
/** What UIAlertView and UIActionSheet share. */
function commonMethods(
  host: AlertHost,
  className: string,
  alerts: Alerts,
  texts: readonly (readonly ["title" | "message", string])[],
): void {
  for (const [field, setter] of texts) {
    host.method(className, false, field, (self) => {
      const value = alerts.get(self)[field];
      return value === undefined ? 0 : host.string(value);
    });
    host.method(className, false, setter, (self, args) => {
      alerts.get(self)[field] = args(0) ? host.text(args(0)) : undefined;
      alerts.update(self);
    });
  }
  host.method(className, false, "delegate", (self) => alerts.get(self).delegate);
  host.method(className, false, "setDelegate:", (self, args) => {
    alerts.get(self).delegate = args(0);
  });
  host.method(className, false, "cancelButtonIndex", (self) => alerts.get(self).cancel);
  host.method(className, false, "setCancelButtonIndex:", (self, args) => {
    alerts.get(self).cancel = args(0) | 0;
    alerts.update(self);
  });
  host.method(className, false, "firstOtherButtonIndex", (self) => alerts.get(self).firstOther);
  host.method(className, false, "numberOfButtons", (self) => alerts.get(self).buttons.length);
  host.method(className, false, "isVisible", (self) => Number(alerts.visible(self)));
  host.method(className, false, "addButtonWithTitle:", (self, args) => {
    const index = addButton(host, alerts.get(self), args(0));
    alerts.update(self);
    return index;
  });
  host.method(className, false, "buttonTitleAtIndex:", (self, args) => {
    const title = alerts.get(self).buttons[args(0)];
    return title === undefined ? 0 : host.string(title);
  });
  host.method(className, false, "dismissWithClickedButtonIndex:animated:", (self, args) =>
    alerts.dismiss(self, args(0) | 0),
  );
  host.method(className, false, "dealloc", (self) => alerts.destroy(self));
}
function createAlerts(host: AlertHost, className: string, callbacks: AlertCallbacks): Alerts {
  host.hostClass(className, "UIView");
  return new Alerts(
    host,
    (content, select) => {
      if (!host.document) throw new Error(`${className} requires a display document.`);
      return presentAlert(host.document, content, select);
    },
    callbacks,
  );
}

export function installAlerts(host: AlertHost): Alerts {
  const alerts = createAlerts(host, ALERT_CLASS, AlertCallback);
  commonMethods(host, ALERT_CLASS, alerts, [
    ["title", "setTitle:"],
    ["message", "setMessage:"],
  ]);
  host.method(
    ALERT_CLASS,
    false,
    "initWithTitle:message:delegate:cancelButtonTitle:otherButtonTitles:",
    (self, args) => {
      const state = alerts.get(self);
      state.title = args(Argument.First) ? host.text(args(Argument.First)) : undefined;
      state.message = args(Argument.Second) ? host.text(args(Argument.Second)) : undefined;
      state.delegate = args(Argument.Third);
      const cancel = args(AlertArgument.Cancel);
      if (cancel) state.cancel = addButton(host, state, cancel);
      addOtherButtons(host, state, args, AlertArgument.FirstOther);
      return self;
    },
  );
  host.method(ALERT_CLASS, false, "alertViewStyle", () => 0);
  host.method(ALERT_CLASS, false, "setAlertViewStyle:", (_self, args) => {
    if (args(0) !== 0) throw new Error("UIAlertView text input styles are not implemented.");
  });
  host.method(ALERT_CLASS, false, "textFieldAtIndex:", () => 0);
  host.method(ALERT_CLASS, false, "show", (self) => alerts.show(self));
  return alerts;
}

/** UIActionSheet, shown as a dialog whichever view or bar it is presented from. */
export function installActionSheets(host: AlertHost): Alerts {
  const sheets = createAlerts(host, SHEET_CLASS, SheetCallback);
  commonMethods(host, SHEET_CLASS, sheets, [["title", "setTitle:"]]);
  const styles = new Map<number, number>();
  host.method(
    SHEET_CLASS,
    false,
    "initWithTitle:delegate:cancelButtonTitle:destructiveButtonTitle:otherButtonTitles:",
    (self, args) => {
      const state = sheets.get(self);
      state.title = args(Argument.First) ? host.text(args(Argument.First)) : undefined;
      state.delegate = args(Argument.Second);
      const destructive = args(SheetArgument.Destructive),
        cancel = args(SheetArgument.Cancel);
      if (destructive) state.destructive = addButton(host, state, destructive);
      addOtherButtons(host, state, args, SheetArgument.FirstOther);
      if (cancel) state.cancel = addButton(host, state, cancel);
      return self;
    },
  );
  host.method(SHEET_CLASS, false, "destructiveButtonIndex", (self) => sheets.get(self).destructive);
  host.method(SHEET_CLASS, false, "setDestructiveButtonIndex:", (self, args) => {
    sheets.get(self).destructive = args(0) | 0;
    sheets.update(self);
  });
  host.method(SHEET_CLASS, false, "actionSheetStyle", (self) => styles.get(self) ?? 0);
  host.method(SHEET_CLASS, false, "setActionSheetStyle:", (self, args) => {
    styles.set(self, args(0));
  });
  for (const selector of [
    "showInView:",
    "showFromToolbar:",
    "showFromTabBar:",
    "showFromBarButtonItem:animated:",
    "showFromRect:inView:animated:",
  ])
    host.method(SHEET_CLASS, false, selector, (self) => sheets.show(self));
  host.method(SHEET_CLASS, false, "dealloc", (self) => {
    styles.delete(self);
    return sheets.destroy(self);
  });
  return sheets;
}
