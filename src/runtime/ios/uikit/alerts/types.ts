import type { UIKitHost } from "../host";
export const ALERT_CLASS = "UIAlertView";
export const AlertLimit = { Buttons: 64 } as const;
export const AlertArgument = { Cancel: 3, FirstOther: 4 } as const;
export const AlertCallback = {
  WillPresent: "willPresentAlertView:",
  DidPresent: "didPresentAlertView:",
  Click: "alertView:clickedButtonAtIndex:",
  Cancel: "alertViewCancel:",
  WillDismiss: "alertView:willDismissWithButtonIndex:",
  DidDismiss: "alertView:didDismissWithButtonIndex:",
} as const;
export type AlertCallbacks = Readonly<Record<keyof typeof AlertCallback, string>>;
export const SHEET_CLASS = "UIActionSheet";
export const SheetArgument = { Cancel: 2, Destructive: 3, FirstOther: 4 } as const;
export const SheetCallback: AlertCallbacks = {
  WillPresent: "willPresentActionSheet:",
  DidPresent: "didPresentActionSheet:",
  Click: "actionSheet:clickedButtonAtIndex:",
  Cancel: "actionSheetCancel:",
  WillDismiss: "actionSheet:willDismissWithButtonIndex:",
  DidDismiss: "actionSheet:didDismissWithButtonIndex:",
};
export interface AlertContent {
  title: string | undefined;
  message: string | undefined;
  buttons: string[];
  cancel: number;
  /** The button an action sheet shows in red, or -1. */
  destructive: number;
}
export interface AlertOutput {
  update(content: AlertContent): void;
  close(): void;
}
export interface AlertHost extends UIKitHost {
  responds(pointer: number, selector: string): boolean;
}
export type AlertPresentation = (
  content: AlertContent,
  select: (index: number | undefined) => void,
) => AlertOutput;
export interface AlertState extends AlertContent {
  delegate: number;
  firstOther: number;
  phase: "hidden" | "presenting" | "visible" | "dismissing";
  output: AlertOutput | undefined;
  held: boolean;
}

export type AlertLifecycleHost = Pick<
  AlertHost,
  "retain" | "release" | "send" | "responds" | "deallocateView"
>;
