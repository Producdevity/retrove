export interface UndoAction {
  /** Not retained: the undo manager only keeps the target as long as it lives. */
  target: number;
  /** The message to send with the object, or 0 when the object is an NSInvocation. */
  selector: number;
  /** Retained for the life of the action. */
  object: number;
}
export interface UndoGroup {
  actions: UndoAction[];
  name: string;
  discardable: boolean;
}
export const newGroup = (): UndoGroup => ({ actions: [], name: "", discardable: false });
export interface UndoState {
  /** Groups still being recorded, outermost first. */
  open: UndoGroup[];
  undoStack: UndoGroup[];
  redoStack: UndoGroup[];
  disabled: number;
  levels: number;
  groupsByEvent: boolean;
  undoing: boolean;
  redoing: boolean;
  modes: number;
  /** The proxy prepareWithInvocationTarget: hands out, and what its next message is aimed at. */
  proxy: number;
  prepared: number;
}
export const newState = (): UndoState => ({
  open: [],
  undoStack: [],
  redoStack: [],
  disabled: 0,
  levels: 0,
  groupsByEvent: true,
  undoing: false,
  redoing: false,
  modes: 0,
  proxy: 0,
  prepared: 0,
});
/** Objects held by the groups, for releasing when they are dropped. */
export const heldObjects = (groups: readonly UndoGroup[]): number[] =>
  groups.flatMap((group) => group.actions.map((action) => action.object).filter(Boolean));
/** Removes the actions aimed at `target`, and the finished groups left empty; returns freed objects. */
export function removeTarget(state: UndoState, target: number): number[] {
  const open = removeActions(state.open, target);
  return [state.undoStack, state.redoStack].reduce((freed, groups) => {
    freed.push(...removeActions(groups, target));
    for (let index = groups.length - 1; index >= 0; index--)
      if (!groups[index]?.actions.length) groups.splice(index, 1);
    return freed;
  }, open);
}
function removeActions(groups: readonly UndoGroup[], target: number): number[] {
  const freed: number[] = [];
  for (const group of groups) {
    const kept = group.actions.filter((action) => action.target !== target);
    for (const action of group.actions)
      if (action.target === target && action.object) freed.push(action.object);
    group.actions = kept;
  }
  return freed;
}
