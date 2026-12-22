/** What a URL load reports, with the guest objects it concerns, in callback argument order. */
export type LoadEventKind =
  | "response"
  | "data"
  | "finish"
  | "error"
  | "redirect"
  | "challenge"
  | "challengeCancelled";
export interface LoadEvent {
  readonly kind: LoadEventKind;
  readonly objects: readonly number[];
}
/** Takes an event; its objects belong to the receiver, which releases them. */
export type Post = (event: LoadEvent) => void;
export interface Transfer {
  /** Ends the load, if it still runs, and lets go of what served it. */
  stop(): Promise<void>;
}
export const endsLoad = (kind: LoadEventKind): boolean => kind === "finish" || kind === "error";
