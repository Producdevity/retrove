interface Gate {
  readonly video: { muted: boolean };
  readonly document: EventTarget;
  /** Whether the video still belongs to a live player. */
  alive(): boolean;
  /** Starts playback again once the video is muted. */
  replay(): void;
  /** Asks the page for a tap when playback cannot start even muted. */
  report(needed: boolean): void;
  muted(): void;
}

/**
 * Safari plays sound only after a tap: a blocked video starts muted and unmutes on the next tap
 * anywhere; only a video that is already muted asks the page for a tap.
 */
export function mutedUntilTap(gate: Gate): (needed: boolean) => void {
  return (needed) => {
    if (needed && !gate.video.muted) {
      gate.video.muted = true;
      gate.muted();
      const unmute = () => {
        if (gate.alive()) gate.video.muted = false;
      };
      gate.document.addEventListener("pointerdown", unmute, { once: true, capture: true });
      gate.replay();
      return;
    }
    gate.report(needed);
  };
}
