import type { Registration } from "./state";

export interface LayoutState {
  /** The collection view using the layout; not retained. */
  view: number;
  /** Decoration views by element kind. */
  decorations: Map<string, Registration>;
}

export class LayoutStates {
  readonly states = new Map<number, LayoutState>();
  get(self: number): LayoutState {
    let state = this.states.get(self);
    if (!state) {
      state = { view: 0, decorations: new Map() };
      this.states.set(self, state);
    }
    return state;
  }
}
