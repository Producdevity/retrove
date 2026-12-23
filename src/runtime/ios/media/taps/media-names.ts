import { tag } from "../../../audio/files/audio-file-format";

const MEDIA_TYPES: ReadonlyMap<number, string> = new Map(
  Object.entries({
    vide: "Video",
    soun: "Audio",
    text: "Text",
    clcp: "Closed Caption",
    sbtl: "Subtitle",
    tmcd: "Timecode",
    meta: "Metadata",
    muxx: "Muxed",
  }).map(([code, name]) => [tag(code), name]),
);
const SUBTYPES: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  vide: {
    avc1: "H.264",
    mp4v: "MPEG-4 Video",
    h263: "H.263",
    jpeg: "JPEG",
    mp1v: "MPEG-1 Video",
    mp2v: "MPEG-2 Video",
    apcn: "Apple ProRes 422",
    ap4h: "Apple ProRes 4444",
  },
  soun: {
    lpcm: "Linear PCM",
    "aac ": "MPEG-4 AAC",
    aach: "MPEG-4 HE AAC",
    aacp: "MPEG-4 HE AAC v2",
    alac: "Apple Lossless",
    ima4: "Apple IMA4 ADPCM",
    ".mp3": "MPEG Layer 3",
    "ac-3": "AC-3",
    ulaw: "µLaw 2:1",
    alaw: "aLaw 2:1",
    ilbc: "iLBC",
    samr: "AMR Narrowband",
  },
  text: { text: "QuickTime Text", tx3g: "3GPP Text", wvtt: "WebVTT" },
  clcp: { c608: "CEA 608", c708: "CEA 708", atcc: "ATSC/52 part-4" },
};
const SUBTYPE_NAMES = new Map(
  Object.entries(SUBTYPES).map(([type, names]) => [
    tag(type),
    new Map(Object.entries(names).map(([code, name]) => [tag(code), name])),
  ]),
);

/** The English names, undefined for codes without one. */
export const mediaTypeName = (type: number): string | undefined => MEDIA_TYPES.get(type);
export const mediaSubTypeName = (type: number, subType: number): string | undefined =>
  SUBTYPE_NAMES.get(type)?.get(subType);
