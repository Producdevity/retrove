import names from "../symbols/metadata-names.json";
import { QUICKTIME } from "../symbols/exported";

export const KeySpace = names.AVMetadataKeySpace;
/** The format that each key space belongs to. */
export const FORMATS: ReadonlyMap<string, string> = new Map([
  [KeySpace.iTunes, names.AVMetadataFormat.iTunesMetadata],
  [KeySpace.QuickTimeMetadata, names.AVMetadataFormat.QuickTimeMetadata],
  [KeySpace.QuickTimeUserData, names.AVMetadataFormat.QuickTimeUserData],
  [KeySpace.ISOUserData, names.AVMetadataFormat.ISOUserData],
  [KeySpace.ID3, names.AVMetadataFormat.ID3Metadata],
]);

/** A picture in an ID3 tag, with the names that iOS gives its parts. */
export type Artwork = {
  readonly MIME: string;
  readonly identifier: string;
  readonly pictureType: number;
  readonly data: Uint8Array;
};
export type TagValue = string | number | Uint8Array | Artwork;
/** One piece of metadata in a media file. */
export interface Tag {
  readonly keySpace: string;
  /** Codes of four letters start with "@" where the file has a copyright sign. */
  readonly key: string;
  readonly value: TagValue;
  /** An ISO 639-2 code. */
  readonly language?: string | undefined;
}

const COMMON = names.AVMetadataCommonKey,
  ID3 = names.AVMetadataID3MetadataKey,
  ITUNES = names.AVMetadataiTunesMetadataKey,
  QUICK = names.AVMetadataQuickTimeMetadataKey,
  USER = names.AVMetadataQuickTimeUserDataKey;
/** The keys that mean the same in every format, by key space. */
const COMMON_KEYS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  [KeySpace.ID3]: {
    [ID3.TitleDescription]: COMMON.Title,
    [ID3.LeadPerformer]: COMMON.Artist,
    [ID3.AlbumTitle]: COMMON.AlbumName,
    [ID3.AttachedPicture]: COMMON.Artwork,
    [ID3.Composer]: COMMON.Creator,
    [ID3.ContentType]: COMMON.Type,
    [ID3.Copyright]: COMMON.Copyrights,
    [ID3.Publisher]: COMMON.Publisher,
    [ID3.Language]: COMMON.Language,
    [ID3.EncodedWith]: COMMON.Software,
  },
  [KeySpace.iTunes]: {
    [ITUNES.SongName]: COMMON.Title,
    [ITUNES.Artist]: COMMON.Artist,
    [ITUNES.Album]: COMMON.AlbumName,
    [ITUNES.CoverArt]: COMMON.Artwork,
    [ITUNES.Composer]: COMMON.Creator,
    [ITUNES.Author]: COMMON.Author,
    [ITUNES.UserGenre]: COMMON.Type,
    [ITUNES.ReleaseDate]: COMMON.CreationDate,
    [ITUNES.Copyright]: COMMON.Copyrights,
    [ITUNES.Description]: COMMON.Description,
    [ITUNES.Publisher]: COMMON.Publisher,
    [ITUNES.EncodingTool]: COMMON.Software,
  },
  [KeySpace.QuickTimeUserData]: {
    [USER.FullName]: COMMON.Title,
    [USER.Artist]: COMMON.Artist,
    [USER.Album]: COMMON.AlbumName,
    [USER.Author]: COMMON.Author,
    [USER.Genre]: COMMON.Type,
    [USER.CreationDate]: COMMON.CreationDate,
    [USER.Copyright]: COMMON.Copyrights,
    [USER.Description]: COMMON.Description,
    [USER.Publisher]: COMMON.Publisher,
    [USER.Software]: COMMON.Software,
    [USER.Make]: COMMON.Make,
    [USER.Model]: COMMON.Model,
    [USER.LocationISO6709]: COMMON.Location,
  },
  [KeySpace.ISOUserData]: { [names.AVMetadataISOUserDataKey.Copyright]: COMMON.Copyrights },
  [KeySpace.QuickTimeMetadata]: {
    [QUICK.Title]: COMMON.Title,
    [QUICK.Artist]: COMMON.Artist,
    [QUICK.Album]: COMMON.AlbumName,
    [QUICK.Artwork]: COMMON.Artwork,
    [QUICK.Author]: COMMON.Author,
    [QUICK.Genre]: COMMON.Type,
    [QUICK.CreationDate]: COMMON.CreationDate,
    [QUICK.Copyright]: COMMON.Copyrights,
    [QUICK.Description]: COMMON.Description,
    [QUICK.Publisher]: COMMON.Publisher,
    [QUICK.Software]: COMMON.Software,
    [QUICK.Make]: COMMON.Make,
    [QUICK.Model]: COMMON.Model,
    [QUICK.LocationISO6709]: COMMON.Location,
  },
};
/** The common key of a key; undefined for one that only its format knows. */
export function commonKey(keySpace: string, key: string): string | undefined {
  if (keySpace === KeySpace.Common) return key;
  const spelled = keySpace === KeySpace.QuickTimeMetadata ? key.replace(QUICKTIME, "") : key;
  return COMMON_KEYS[keySpace]?.[spelled];
}

/** Keys that say where, when or by whom something was recorded, which sharing leaves out. */
const PERSONAL: ReadonlySet<string> = new Set([
  ...Object.entries(QUICK)
    .filter(([name]) => /^(?:Location|Camera|Collection|Direction|Rating|CreationDate)/.test(name))
    .map(([, key]) => `${QUICKTIME}${key}`),
  USER.LocationISO6709,
  USER.CreationDate,
]);
export const isPersonal = (keySpace: string, key: string): boolean =>
  keySpace !== KeySpace.iTunes && PERSONAL.has(key);
