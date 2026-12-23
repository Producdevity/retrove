import { Argument } from "../../objc/host";
import type { FoundationContext } from "../host/types";
import { Lifetimes } from "../containers/lifetimes";
import { RunLoopMode } from "../ports";
import { inconsistent, installInvocationProxy } from "./invocations";
import {
  heldObjects,
  newGroup,
  newState,
  removeTarget,
  type UndoAction,
  type UndoGroup,
  type UndoState,
} from "./model";

const UNDO = "NSUndoManager";
const CENTER = "NSNotificationCenter";
const DISCARDABLE_KEY = "NSUndoManagerGroupIsDiscardableKey";
const Notice = {
  Checkpoint: "NSUndoManagerCheckpointNotification",
  DidOpen: "NSUndoManagerDidOpenUndoGroupNotification",
  WillClose: "NSUndoManagerWillCloseUndoGroupNotification",
  DidClose: "NSUndoManagerDidCloseUndoGroupNotification",
  WillUndo: "NSUndoManagerWillUndoChangeNotification",
  DidUndo: "NSUndoManagerDidUndoChangeNotification",
  WillRedo: "NSUndoManagerWillRedoChangeNotification",
  DidRedo: "NSUndoManagerDidRedoChangeNotification",
} as const;

class UndoManagers {
  private readonly states = new Map<number, UndoState>();
  constructor(private readonly ctx: FoundationContext) {
    new Lifetimes(ctx.lifetime).watch({ forget: (pointer) => this.forgetTarget(pointer) });
  }

  private state(self: number): UndoState {
    let found = this.states.get(self);
    if (!found) this.states.set(self, (found = newState()));
    return found;
  }
  private release(objects: number[]): void {
    if (!objects.length) return;
    this.ctx.state.mainRequests.push(async () => {
      for (const object of objects) await this.ctx.release(object);
    });
  }
  private forgetTarget(target: number): void {
    for (const state of this.states.values())
      this.release(
        [state.undoStack, state.redoStack, state.open].flatMap((groups) =>
          removeTarget(groups, target),
        ),
      );
  }
  private async post(self: number, name: string, info = 0): Promise<void> {
    const center = this.ctx.h.singleton(CENTER)();
    const args = [this.ctx.string(name), self];
    await this.ctx.send(center, "postNotificationName:object:userInfo:", [...args, info]);
  }
  private trim(state: UndoState): void {
    while (state.levels && state.undoStack.length > state.levels)
      this.release(heldObjects(state.undoStack.splice(0, 1)));
  }
  private async begin(self: number): Promise<void> {
    const state = this.state(self);
    if (state.open.length) await this.post(self, Notice.Checkpoint);
    state.open.push(newGroup());
    await this.post(self, Notice.DidOpen);
  }
  private async end(self: number): Promise<void> {
    const state = this.state(self);
    if (!state.open.length) throw inconsistent("endUndoGrouping without a matching begin");
    await this.post(self, Notice.Checkpoint);
    await this.post(self, Notice.WillClose);
    const group = state.open.pop() ?? newGroup();
    const parent = state.open[state.open.length - 1];
    if (parent) {
      parent.actions.push(...group.actions);
      if (!parent.name) parent.name = group.name;
    } else if (group.actions.length) {
      (state.undoing ? state.redoStack : state.undoStack).push(group);
      this.trim(state);
    }
    const info = group.discardable ? await this.discardableInfo() : 0;
    await this.post(self, Notice.DidClose, info);
  }
  private async discardableInfo(): Promise<number> {
    const yes = await this.ctx.send(this.ctx.h.classPointer("NSNumber"), "numberWithBool:", [1]);
    const info = this.ctx.h.dictionary(this.ctx.h.classPointer("NSDictionary"), [
      [this.ctx.string(DISCARDABLE_KEY), Number(yes)],
    ]);
    return this.ctx.autorelease(info);
  }
  private async register(self: number, target: number, selector: number, object: number) {
    const state = this.state(self);
    if (state.disabled) return;
    if (!state.open.length) {
      if (!state.groupsByEvent) throw inconsistent("Undo action registered outside any group");
      await this.begin(self);
      this.ctx.state.mainRequests.push(async () => {
        if (state.open.length === 1) await this.end(self);
      });
    }
    if (!state.undoing && !state.redoing) this.release(heldObjects(state.redoStack.splice(0)));
    state.open[state.open.length - 1]?.actions.push({
      target,
      selector,
      object: object ? this.ctx.retain(object) : 0,
    });
  }
  private async run(self: number, group: UndoGroup, flag: "undoing" | "redoing"): Promise<void> {
    const state = this.state(self);
    const [will, did] =
      flag === "undoing" ? [Notice.WillUndo, Notice.DidUndo] : [Notice.WillRedo, Notice.DidRedo];
    await this.post(self, will);
    state[flag] = true;
    try {
      await this.begin(self);
      for (const action of [...group.actions].reverse()) await this.perform(action);
      const recorded = state.open[state.open.length - 1];
      if (recorded) recorded.name = group.name;
      await this.end(self);
    } finally {
      state[flag] = false;
    }
    this.release(heldObjects([group]));
    await this.post(self, did);
  }
  private async perform({ target, selector, object }: UndoAction): Promise<void> {
    if (selector) await this.ctx.send(target, "performSelector:withObject:", [selector, object]);
    else await this.ctx.send(object, "invokeWithTarget:", [target]);
  }
  private async undoNested(self: number): Promise<void> {
    const state = this.state(self);
    const group = state.undoStack.pop();
    if (group) await this.run(self, group, "undoing");
  }
  private async undo(self: number): Promise<void> {
    const state = this.state(self);
    if (state.open.length > 1 || (state.open.length === 1 && !state.groupsByEvent))
      throw inconsistent("undo called with an open undo group");
    if (state.open.length === 1) await this.end(self);
    await this.undoNested(self);
  }
  private async redo(self: number): Promise<void> {
    const state = this.state(self);
    if (state.open.length) throw inconsistent("redo called with an open undo group");
    const group = state.redoStack.pop();
    if (group) await this.run(self, group, "redoing");
  }
  private title(verb: string, name: string): number {
    return this.ctx.autorelease(this.ctx.string(name ? `${verb} ${name}` : verb));
  }
  private top(groups: UndoGroup[]): UndoGroup | undefined {
    return groups[groups.length - 1];
  }
  private installRecording(): void {
    const { method } = this.ctx;
    method(UNDO, false, "init", (self) => {
      this.state(self);
      return self;
    });
    method(UNDO, false, "beginUndoGrouping", (self) => this.begin(self));
    method(UNDO, false, "endUndoGrouping", (self) => this.end(self));
    method(UNDO, false, "groupingLevel", (self) => this.state(self).open.length);
    method(UNDO, false, "registerUndoWithTarget:selector:object:", (self, args) =>
      this.register(self, args(Argument.First), args(Argument.Second), args(Argument.Third)),
    );
    method(UNDO, false, "disableUndoRegistration", (self) => {
      this.state(self).disabled++;
    });
    method(UNDO, false, "enableUndoRegistration", (self) => {
      const state = this.state(self);
      if (!state.disabled) throw inconsistent("enableUndoRegistration without a matching disable");
      state.disabled--;
    });
    method(UNDO, false, "isUndoRegistrationEnabled", (self) => (this.state(self).disabled ? 0 : 1));
    method(UNDO, false, "isUndoing", (self) => (this.state(self).undoing ? 1 : 0));
    method(UNDO, false, "isRedoing", (self) => (this.state(self).redoing ? 1 : 0));
  }
  private installPerforming(): void {
    const { method } = this.ctx;
    method(UNDO, false, "undo", (self) => this.undo(self));
    method(UNDO, false, "undoNestedGroup", (self) => this.undoNested(self));
    method(UNDO, false, "redo", (self) => this.redo(self));
    method(UNDO, false, "canUndo", (self) => {
      const state = this.state(self);
      return state.undoStack.length || state.open.some((group) => group.actions.length) ? 1 : 0;
    });
    method(UNDO, false, "canRedo", async (self) => {
      await this.post(self, Notice.Checkpoint);
      return this.state(self).redoStack.length ? 1 : 0;
    });
    method(UNDO, false, "removeAllActions", (self) => {
      const state = this.state(self);
      this.release(heldObjects([...state.undoStack, ...state.redoStack, ...state.open]));
      state.undoStack = [];
      state.redoStack = [];
      state.open = state.open.map(() => newGroup());
      state.disabled = 0;
    });
    method(UNDO, false, "removeAllActionsWithTarget:", (self, args) => {
      this.forgetTargetOf(this.state(self), args(Argument.First));
    });
  }
  private forgetTargetOf(state: UndoState, target: number): void {
    for (const groups of [state.undoStack, state.redoStack, state.open])
      this.release(removeTarget(groups, target));
  }
  private installSettings(): void {
    const { method } = this.ctx;
    method(UNDO, false, "levelsOfUndo", (self) => this.state(self).levels);
    method(UNDO, false, "setLevelsOfUndo:", (self, args) => {
      const state = this.state(self);
      state.levels = args(Argument.First);
      this.trim(state);
    });
    method(UNDO, false, "groupsByEvent", (self) => (this.state(self).groupsByEvent ? 1 : 0));
    method(UNDO, false, "setGroupsByEvent:", (self, args) => {
      this.state(self).groupsByEvent = !!args(Argument.First);
    });
    method(UNDO, false, "runLoopModes", (self) => {
      const state = this.state(self);
      state.modes ||= this.ctx.retain(this.ctx.array([this.ctx.string(RunLoopMode.Common)]));
      return state.modes;
    });
    method(UNDO, false, "setRunLoopModes:", async (self, args) => {
      const state = this.state(self);
      const old = state.modes;
      const modes = args(Argument.First);
      state.modes = modes ? Number(await this.ctx.send(modes, "copy")) : 0;
      if (old) await this.ctx.release(old);
    });
  }
  private installNames(): void {
    const { method } = this.ctx;
    method(UNDO, false, "setActionName:", (self, args) => {
      const group = this.top(this.state(self).open);
      if (group) group.name = args(Argument.First) ? this.ctx.text(args(Argument.First)) : "";
    });
    method(UNDO, false, "setActionIsDiscardable:", (self, args) => {
      const group = this.top(this.state(self).open);
      if (group) group.discardable = !!args(Argument.First);
    });
    for (const [verb, stack] of [
      ["undo", "undoStack"],
      ["redo", "redoStack"],
    ] as const) {
      const Verb = verb === "undo" ? "Undo" : "Redo";
      const name = (self: number) => this.top(this.state(self)[stack])?.name ?? "";
      method(UNDO, false, `${verb}ActionName`, (self) =>
        this.ctx.autorelease(this.ctx.string(name(self))),
      );
      method(UNDO, false, `${verb}ActionIsDiscardable`, (self) =>
        this.top(this.state(self)[stack])?.discardable ? 1 : 0,
      );
      method(UNDO, false, `${verb}MenuItemTitle`, (self) => this.title(Verb, name(self)));
      method(UNDO, false, `${verb}MenuTitleForUndoActionName:`, (_self, args) =>
        this.title(Verb, args(Argument.First) ? this.ctx.text(args(Argument.First)) : ""),
      );
    }
  }
  install(): void {
    this.ctx.hostClass(UNDO, "NSObject");
    this.installRecording();
    this.installPerforming();
    this.installSettings();
    this.installNames();
    installInvocationProxy(
      this.ctx,
      (self) => this.state(self),
      (self, target, invocation) => this.register(self, target, 0, invocation),
    );
    this.ctx.method(UNDO, false, "dealloc", async (self) => {
      const state = this.states.get(self);
      this.states.delete(self);
      if (state) {
        this.release(heldObjects([...state.undoStack, ...state.redoStack, ...state.open]));
        if (state.modes) await this.ctx.release(state.modes);
        if (state.proxy) await this.ctx.release(state.proxy);
      }
      this.ctx.destroy(self);
    });
  }
}
export function installUndoManager(ctx: FoundationContext): void {
  new UndoManagers(ctx).install();
}
