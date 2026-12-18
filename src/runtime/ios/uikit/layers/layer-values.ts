import { layerExtras } from "../layer-extras";
import type { ViewData } from "../touch/view-data";

/** What a self-drawing layer reads: its geometry and the values it stores. */
export type LayerState = Pick<ViewData, "bounds" | "extras" | "presented" | "contentsScale">;

/** A stored number, as an animation currently shows it, else as the app set it. */
export function storedNumber(state: LayerState, key: string, fallback: number): number {
  return state.presented?.numbers?.get(key) ?? layerExtras(state).numbers.get(key)?.[0] ?? fallback;
}
export function storedFlag(state: LayerState, key: string, fallback: boolean): boolean {
  return (layerExtras(state).numbers.get(key)?.[0] ?? Number(fallback)) === 1;
}
export function storedVector(state: LayerState, key: string, fallback: readonly number[]) {
  return layerExtras(state).numbers.get(key) ?? fallback;
}
export function storedText(state: LayerState, key: string, fallback: string): string {
  return layerExtras(state).texts.get(key) ?? fallback;
}
/** A retained Objective-C object property, or 0. */
export function storedObject(state: LayerState, key: string): number {
  return layerExtras(state).objects.get(key) ?? 0;
}
/** A retained Quartz object property, or 0. */
export function storedGraphic(state: LayerState, key: string): number {
  return layerExtras(state).graphics.get(key) ?? 0;
}
