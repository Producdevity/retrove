import { objectResult, type UIKitHost } from "../host";
import type { Font } from "../fonts";
import type { TextInputSystem } from "../text-input";
export const CLASS = "UITextField";
export interface Field {
  text: string;
  placeholder: string;
  delegate: number;
  font: number;
  color: number;
  alignment: number;
  border: number;
  keyboard: number;
  returnKey: number;
  autocorrection: number;
  capitalization: number;
  minimumFontSize: number;
  adjustsFontSize: boolean;
  secure: boolean;
  clearsOnBegin: boolean;
  automaticReturn: boolean;
  editing: boolean;
  /** Where the app last put the selection, used when the page has no input to read it from. */
  selection: readonly [number, number] | undefined;
  clearButtonMode: number;
  leftViewMode: number;
  rightViewMode: number;
  keyboardAppearance: number;
  spellChecking: number;
  objects: Record<ObjectKey, number>;
}
export const OBJECT_KEYS = [
  "leftView",
  "rightView",
  "background",
  "disabledBackground",
  "inputView",
  "inputAccessoryView",
  "attributedText",
  "attributedPlaceholder",
] as const;
export type ObjectKey = (typeof OBJECT_KEYS)[number];
export interface TextFieldHost extends UIKitHost {
  readonly mount?: HTMLElement;
  selector(value: string): number;
  font(pointer: number): Font;
  layout(pointer: number): Partial<CSSStyleDeclaration> | undefined;
  enabled(pointer: number): boolean;
  dispatch(pointer: number, events: number): Promise<void>;
  readonly input: TextInputSystem;
}
/** The page input's selection; the field model itself has no caret. */
export interface FieldSelection {
  get(self: number): readonly [number, number] | undefined;
  set(self: number, start: number, end: number): void;
}
export class TextFields {
  readonly fields = new Map<number, Field>();
  selection: FieldSelection | undefined;
  constructor(readonly host: TextFieldHost) {}
  get(self: number): Field {
    let value = this.fields.get(self);
    if (!value) {
      value = {
        text: "",
        placeholder: "",
        delegate: 0,
        font: 0,
        color: 0,
        alignment: 0,
        border: 0,
        keyboard: 0,
        returnKey: 0,
        autocorrection: 0,
        capitalization: 0,
        minimumFontSize: 0,
        adjustsFontSize: false,
        secure: false,
        clearsOnBegin: false,
        automaticReturn: false,
        editing: false,
        selection: undefined,
        clearButtonMode: 0,
        leftViewMode: 0,
        rightViewMode: 0,
        keyboardAppearance: 0,
        spellChecking: 0,
        objects: {
          leftView: 0,
          rightView: 0,
          background: 0,
          disabledBackground: 0,
          inputView: 0,
          inputAccessoryView: 0,
          attributedText: 0,
          attributedPlaceholder: 0,
        },
      };
      this.fields.set(self, value);
    }
    return value;
  }
  async allow(self: number, selector: string, args: number[] = []): Promise<boolean> {
    const delegate = this.get(self).delegate;
    if (
      !delegate ||
      !(await this.host.send(delegate, "respondsToSelector:", [this.host.selector(selector)]))
    )
      return true;
    return Boolean(await this.host.send(delegate, selector, [self, ...args]));
  }
  async notify(self: number, selector: string): Promise<void> {
    const delegate = this.get(self).delegate;
    if (delegate) await this.host.send(delegate, selector, [self], true);
  }
  async replace(self: number, key: "font" | "color", pointer: number): Promise<void> {
    const value = this.get(self),
      old = value[key];
    value[key] = this.host.retain(pointer);
    await this.host.release(old);
  }
  async post(self: number, name: string): Promise<void> {
    const center = objectResult(
      await this.host.send(
        this.host.hostClass("NSNotificationCenter", "NSObject"),
        "defaultCenter",
      ),
    );
    await this.host.send(center, "postNotificationName:object:", [this.host.string(name), self]);
  }
  async destroy(self: number): Promise<void> {
    const value = this.fields.get(self);
    this.fields.delete(self);
    if (value) {
      for (const pointer of Object.values(value.objects)) await this.host.release(pointer);
      await this.host.release(value.font);
      await this.host.release(value.color);
    }
    await this.host.deallocateView(self);
  }
}
