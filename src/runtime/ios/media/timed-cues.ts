const METADATA = "metadata";

/** What the browser shows of a stream's own text tracks; elements in tests have none. */
export interface CuedMedia {
  readonly textTracks?: TextTrackList;
}

/** Reads the metadata tracks of a stream and tells of every change of what is current. */
export function watchMetadata({ textTracks }: CuedMedia, changed: () => void): void {
  textTracks?.addEventListener("addtrack", ({ track }) => {
    if (track?.kind !== METADATA) return;
    // A track that is not at least hidden gets no cues.
    track.mode = "hidden";
    track.addEventListener("cuechange", changed);
  });
}

/** The current cues of all metadata tracks. */
export const metadataCues = ({ textTracks }: CuedMedia): TextTrackCue[] =>
  Array.from(textTracks ?? [])
    .filter(({ kind }) => kind === METADATA)
    .flatMap(({ activeCues }) => Array.from(activeCues ?? []));
