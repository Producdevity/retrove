import type { UIKitHost } from "../host";
import { SelectionAffinity, WritingDirection, type TextKind } from "./constants";
import type { TextBox } from "./geometry";

/** What a text field or text view gives the UITextInput implementation. */
export interface TextInputTarget {
  readonly kind: TextKind;
  readonly text: (self: number) => string;
  /** Start and length of the selection, or the caret as a zero length. */
  readonly selection: (self: number) => readonly [number, number];
  /** Moves the selection and reports it to the delegate. */
  readonly select: (self: number, start: number, length: number) => Promise<void>;
  readonly editable: (self: number) => boolean;
  /** Whether the delegate allows replacing a range. */
  readonly allows: (self: number, start: number, length: number, text: string) => Promise<boolean>;
  /**
   * Replaces a range as typing does, with the delegate hooks and notifications, and leaves the
   * selection where given or after the new text. False if the delegate vetoed it.
   */
  readonly replace: (
    self: number,
    start: number,
    length: number,
    text: string,
    selection?: readonly [number, number],
  ) => Promise<boolean>;
  readonly box: (self: number) => TextBox;
}

export const OBJECT_KEYS = [
  "markedTextStyle",
  "typingAttributes",
  "defaultTextAttributes",
  "linkTextAttributes",
  "container",
  "layoutManager",
  "storage",
] as const;
export type ObjectKey = (typeof OBJECT_KEYS)[number];

/** Marked text is a range of inserted text; it is only valid while the text is as it was left. */
export interface Marked {
  readonly start: number;
  readonly length: number;
  readonly text: string;
}

export interface InputState {
  /** UITextInputDelegate, not retained. */
  delegate: number;
  affinity: number;
  allowsEditing: boolean;
  clearsOnInsertion: boolean;
  direction: number;
  marked: Marked | undefined;
  tokenizer: number;
  objects: Record<ObjectKey, number>;
}

const newState = (): InputState => ({
  delegate: 0,
  affinity: SelectionAffinity.Forward,
  allowsEditing: false,
  clearsOnInsertion: false,
  direction: WritingDirection.Natural,
  marked: undefined,
  tokenizer: 0,
  objects: {
    markedTextStyle: 0,
    typingAttributes: 0,
    defaultTextAttributes: 0,
    linkTextAttributes: 0,
    container: 0,
    layoutManager: 0,
    storage: 0,
  },
});

/** The per-object state of the UITextInput properties; the owner disposes it from its dealloc. */
export class InputStates {
  private readonly states = new Map<number, InputState>();
  constructor(private readonly host: UIKitHost) {}
  get(self: number): InputState {
    let state = this.states.get(self);
    if (!state) this.states.set(self, (state = newState()));
    return state;
  }
  /** The state of an object that has one already. */
  peek(self: number): InputState | undefined {
    return this.states.get(self);
  }
  async dispose(self: number): Promise<void> {
    const state = this.states.get(self);
    this.states.delete(self);
    if (!state) return;
    for (const pointer of [...Object.values(state.objects), state.tokenizer])
      if (pointer) await this.host.release(pointer);
  }
  /** Stores a retained object under a key, releasing what it replaces. */
  async hold(self: number, key: ObjectKey, pointer: number): Promise<void> {
    const state = this.get(self);
    const previous = state.objects[key];
    state.objects[key] = pointer ? this.host.retain(pointer) : 0;
    if (previous) await this.host.release(previous);
  }
}
