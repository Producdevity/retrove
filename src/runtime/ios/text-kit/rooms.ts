import type { Fragment } from "../uikit/text/layout";
import { lineRoom, side, type ContainerState } from "./containers";
import type { Box } from "./host";

export interface LaidContainer {
  readonly pointer: number;
  readonly state: ContainerState;
}
/** The room in a proposed box and what is left beside it; undefined while the app is still asked. */
export type AskRoom = (
  container: LaidContainer,
  proposed: Box,
  character: number,
) => readonly [Box, Box] | undefined;
export const plainRoom: AskRoom = ({ state }, proposed) => lineRoom(state, proposed);
/** How far down to look for the next gap between shapes, as a share of the line height. */
const STEP = 0.25;

/** Finds the line fragments of a container from the top down. */
export class RoomFinder {
  /** The fragment of each line, padding included. */
  readonly given: Box[] = [];
  #beside: Box | undefined;
  constructor(
    private readonly container: LaidContainer,
    private readonly ask: AskRoom,
  ) {}
  next(y: number, height: number, character: number): Fragment | undefined {
    const { state } = this.container,
      { padding } = state,
      beside = this.#beside;
    this.#beside = undefined;
    // A gap that is narrower than a character is no room for text.
    const wide = ([, , width]: Box) =>
      width - padding - padding >= Math.min(height, this.#widest());
    const take = (box: Box): Fragment => {
      this.given.push(box);
      const [x, top, width] = box;
      return { x, y: top, width: Math.max(0, width - padding - padding) };
    };
    if (beside && wide(beside)) {
      const [x, top, width] = beside,
        answer = this.ask(this.container, [x, top, width, height], character);
      if (!answer) return undefined;
      if (wide(answer[0])) {
        [, this.#beside] = answer;
        return take(answer[0]);
      }
    }
    for (let top = y; top <= y || top < side(state.size[1]); top += height * STEP) {
      const answer = this.ask(this.container, [0, top, side(state.size[0]), height], character);
      if (!answer) return undefined;
      if (wide(answer[0])) {
        [, this.#beside] = answer;
        return take(answer[0]);
      }
      if (!state.shapes.length) return undefined;
    }
    return undefined;
  }
  #widest(): number {
    const { size, padding } = this.container.state;
    return Math.max(0, side(size[0]) - padding - padding);
  }
}
