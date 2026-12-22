const REMOVED = "[removed]";
/** Long words with fewer digits are mostly symbols and selectors. */
const TOKEN_DIGITS = 3;

const JSON_SECRETS = /"(statement|renderer|vendor|bytes)": "(?:[^"\\]|\\.)*"/gu;
const USER_AGENT = /Mozilla\/5\.0 \([^)\n]*\)[^"\n]*/gu;
const URL_WITH_DETAILS =
  /(?<![a-z\d+.-])([a-z][a-z\d+.-]*:\/\/)(?:[^\s"'<>/@?#]*@)?([^\s"'<>?#]*)[?#][^\s"'<>)]*?((?::\d+){0,2})(?=[\s"'<>)]|$)/giu;
const URL_LOGIN = /(?<![a-z\d+.-])([a-z][a-z\d+.-]*:\/\/)[^\s"'<>/@]*@/giu;
const HOME = /(\/(?:Users|home)\/|\b[A-Z]:(?:\\{1,2}|\/)Users(?:\\{1,2}|\/))[^/\\"'\n:]+/giu;
/** Files a game saved can be named after the player; files it ships keep their names. */
const SAVED_FILE = /((?<!System)\/(?:Documents|Library|tmp)\/)[^"'\n]+/gu;
const EMAIL = /(?<![\p{L}\d._%+-])[\p{L}\d._%+-]+(?:@|%40)[\p{L}\d-]+(?:\.[\p{L}\d-]+)+/giu;
/** A bare colon needs a digit after it, so selectors such as setToken:forUser: stay whole. */
const NAMED_SECRET =
  /((?:token|secret|passw(?:or)?d|passcode|pwd|session[_-]?id|api[_-]?key|access[_-]?key|credentials?|cookie|signature|user[_-]?name|user[_-]?id|player[_-]?id|device[_-]?id|udid|idfa)(?:["']\s*:\s*|\s*=\s*|:\s+|:(?=[^\s:]*\d)|\s+is\s+))(?:"(?:[^"\\\n]|\\.)*"|'[^'\n]*'|[^\s"',;&}]+)/giu;
const AUTHORIZATION = /\b(Bearer|Basic|Digest)\s+[\w+/=.~-]{6,}/giu;
const SIGNED_TOKEN = /\beyJ[\w-]+\.[\w-]+(?:\.[\w-]*)?/gu;
const UUID = /\b[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}\b/giu;
const LONG_HEX = /\b[\da-f]{32,}\b/giu;
const LONG_WORD = /(?<![\w+/=-])[A-Za-z\d][\w+=-]{31,}/gu;
const IP_ADDRESS =
  /(?<![\d.])(?:\d{1,3}\.){3}\d{1,3}(?![\d.])|\b(?:[\da-f]{1,4}:){5,7}[\da-f]{1,4}\b/giu;
const DEVICE_NAME =
  /(?<![\p{L}\d])[\p{L}\d]+['’]s (?:iPhone|iPad|iPod|MacBook|iMac|Mac)\b(?: (?:Pro|Air|mini|touch)\b)*|\b(iPhone|iPad|iPod|MacBook|iMac) (?:de|von|van|di|do|da) \p{L}+/giu;
const LONE_SURROGATE = /\p{Surrogate}/gu;

function randomLooking(word: string): boolean {
  return (
    /[a-z]/u.test(word) && /[A-Z]/u.test(word) && (word.match(/\d/gu)?.length ?? 0) >= TOKEN_DIGITS
  );
}

/** Takes out what could identify the player, or is the game's own content, before a log goes public. */
export function scrub(text: string): string {
  return text
    .replace(LONE_SURROGATE, "\ufffd")
    .replace(JSON_SECRETS, `"$1": "${REMOVED}"`)
    .replace(USER_AGENT, REMOVED)
    .replace(URL_WITH_DETAILS, "$1$2$3")
    .replace(URL_LOGIN, "$1")
    .replace(HOME, `$1${REMOVED}`)
    .replace(SAVED_FILE, `$1${REMOVED}`)
    .replace(EMAIL, REMOVED)
    .replace(SIGNED_TOKEN, REMOVED)
    .replace(AUTHORIZATION, `$1 ${REMOVED}`)
    .replace(NAMED_SECRET, `$1${REMOVED}`)
    .replace(UUID, REMOVED)
    .replace(LONG_HEX, REMOVED)
    .replace(LONG_WORD, (word) => (randomLooking(word) ? REMOVED : word))
    .replace(IP_ADDRESS, REMOVED)
    .replace(DEVICE_NAME, REMOVED);
}
