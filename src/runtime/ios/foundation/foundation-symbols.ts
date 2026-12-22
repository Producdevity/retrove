import { FOUNDATION_SELF_NAMED, URL_RESOURCE_NAMES } from "./constant-names";
import { CollectionOperator } from "./key-value-operators";
import { AuthenticationMethod, ProtectionSpaceType } from "./networking/credentials";
import { CookieProperty } from "./networking/cookies";

/** Text of the NSURLPathKey and kCFURLPathKey constants, which start with an underscore on iOS. */
export const URL_PATH_KEY = "_NSURLPathKey";
export const LOCALE_CHANGED = "kCFLocaleCurrentLocaleDidChangeNotification";
export const TIME_ZONE_CHANGED = "kCFTimeZoneSystemTimeZoneDidChangeNotification";
/** NSError userInfo keys that are not localized descriptions. */
export const ErrorDetail = {
  Description: "NSDescription",
  DebugDescription: "NSDebugDescription",
  FilePath: "NSFilePath",
  URL: "NSURL",
  Underlying: "NSUnderlyingError",
  StringEncoding: "NSStringEncoding",
  RecoveryAttempter: "NSRecoveryAttempter",
} as const;
/** Stream property keys and values, shared by NSStream and CFStream. */
export const StreamProperty = {
  DataWritten: "kCFStreamPropertyDataWritten",
  AppendToFile: "kCFStreamPropertyAppendToFile",
  FileOffset: "kCFStreamPropertyFileCurrentOffset",
  SecurityLevel: "kCFStreamPropertySocketSecurityLevel",
  SocksProxy: "kCFStreamPropertySOCKSProxy",
  ServiceType: "kCFStreamNetworkServiceType",
} as const;
const STREAMS = {
  NSStreamDataWrittenToMemoryStreamKey: StreamProperty.DataWritten,
  NSStreamFileCurrentOffsetKey: StreamProperty.FileOffset,
  NSStreamNetworkServiceType: StreamProperty.ServiceType,
  NSStreamNetworkServiceTypeBackground: "kCFStreamNetworkServiceTypeBackground",
  NSStreamNetworkServiceTypeVideo: "kCFStreamNetworkServiceTypeVideo",
  NSStreamNetworkServiceTypeVoIP: "kCFStreamNetworkServiceTypeVoIP",
  NSStreamNetworkServiceTypeVoice: "kCFStreamNetworkServiceTypeVoice",
  NSStreamSOCKSProxyConfigurationKey: StreamProperty.SocksProxy,
  NSStreamSOCKSProxyHostKey: "SOCKSProxy",
  NSStreamSOCKSProxyPasswordKey: "kCFStreamPropertySOCKSPassword",
  NSStreamSOCKSProxyPortKey: "SOCKSPort",
  NSStreamSOCKSProxyUserKey: "kCFStreamPropertySOCKSUser",
  NSStreamSOCKSProxyVersion4: "kCFStreamSocketSOCKSVersion4",
  NSStreamSOCKSProxyVersion5: "kCFStreamSocketSOCKSVersion5",
  NSStreamSOCKSProxyVersionKey: "kCFStreamPropertySOCKSVersion",
  NSStreamSocketSecurityLevelKey: StreamProperty.SecurityLevel,
  NSStreamSocketSecurityLevelNegotiatedSSL: "kCFStreamSocketSecurityLevelNegotiatedSSL",
  NSStreamSocketSecurityLevelNone: "kCFStreamSocketSecurityLevelNone",
  NSStreamSocketSecurityLevelSSLv2: "kCFStreamSocketSecurityLevelSSLv2",
  NSStreamSocketSecurityLevelSSLv3: "kCFStreamSocketSecurityLevelSSLv3",
  NSStreamSocketSecurityLevelTLSv1: "kCFStreamSocketSecurityLevelTLSv1",
} as const;
const METADATA = {
  NSMetadataItemDisplayNameKey: "kMDItemDisplayName",
  NSMetadataItemFSContentChangeDateKey: "kMDItemFSContentChangeDate",
  NSMetadataItemFSCreationDateKey: "kMDItemFSCreationDate",
  NSMetadataItemFSNameKey: "kMDItemFSName",
  NSMetadataItemFSSizeKey: "kMDItemFSSize",
  NSMetadataItemIsUbiquitousKey: "NSMetadataItemIsUbiquitousKey",
  NSMetadataItemPathKey: "kMDItemPath",
  NSMetadataItemURLKey: "kMDItemURL",
} as const;
const OTHERS = {
  NSHTTPCookieManagerAcceptPolicyChangedNotification:
    "com.apple.Foundation.NSHTTPCookieManagerAcceptPolicyChanged",
  NSAssertionHandlerKey: "NSAssertionHandler",
  NSCurrentLocaleDidChangeNotification: LOCALE_CHANGED,
  NSDebugDescriptionErrorKey: ErrorDetail.DebugDescription,
  NSInconsistentArchiveException: "NSArchiverArchiveInconsistency",
  NSKeyedArchiveRootObjectKey: "root",
  NSRecoveryAttempterErrorKey: ErrorDetail.RecoveryAttempter,
  NSStringEncodingErrorKey: ErrorDetail.StringEncoding,
  NSSystemTimeZoneDidChangeNotification: TIME_ZONE_CHANGED,
  NSURLErrorKey: ErrorDetail.URL,
  NSURLFileScheme: "file",
  NSURLPathKey: URL_PATH_KEY,
  NSURLProtectionSpaceFTP: ProtectionSpaceType.FTP,
  NSURLProtectionSpaceFTPProxy: ProtectionSpaceType.FTP,
  NSURLProtectionSpaceHTTP: ProtectionSpaceType.HTTP,
  NSURLProtectionSpaceHTTPProxy: ProtectionSpaceType.HTTP,
  NSURLProtectionSpaceHTTPS: ProtectionSpaceType.HTTPS,
  NSURLProtectionSpaceHTTPSProxy: ProtectionSpaceType.HTTPS,
  NSURLProtectionSpaceSOCKSProxy: ProtectionSpaceType.SOCKS,
} as const;
/** Calendar identifiers by the name NSCalendarIdentifier* gives them. */
const CALENDARS = {
  Buddhist: "buddhist",
  Chinese: "chinese",
  Coptic: "coptic",
  EthiopicAmeteAlem: "ethiopic-amete-alem",
  EthiopicAmeteMihret: "ethiopic",
  Gregorian: "gregorian",
  Hebrew: "hebrew",
  ISO8601: "iso8601",
  Indian: "indian",
  Islamic: "islamic",
  IslamicCivil: "islamic-civil",
  Japanese: "japanese",
  Persian: "persian",
  RepublicOfChina: "roc",
} as const;
/** The calendars that only have an NSCalendarIdentifier* name. */
const WITHOUT_LOCALE_NAME: readonly string[] = [
  "Coptic",
  "EthiopicAmeteAlem",
  "EthiopicAmeteMihret",
];
const CHECKING_KEYS = [
  "Airline",
  "City",
  "Country",
  "Flight",
  "JobTitle",
  "Name",
  "Organization",
  "Phone",
  "State",
  "Street",
  "ZIP",
] as const;
const TAG_SCHEMES = [
  "Language",
  "Lemma",
  "LexicalClass",
  "NameType",
  "NameTypeOrLexicalClass",
  "Script",
  "TokenType",
] as const;
const TAGS = [
  "Adjective",
  "Adverb",
  "Classifier",
  "CloseParenthesis",
  "CloseQuote",
  "Conjunction",
  "Dash",
  "Determiner",
  "Idiom",
  "Interjection",
  "Noun",
  "Number",
  "OpenParenthesis",
  "OpenQuote",
  "OrganizationName",
  "Other",
  "OtherWord",
  "ParagraphBreak",
  "Particle",
  "PersonalName",
  "PlaceName",
  "Preposition",
  "Pronoun",
  "Punctuation",
  "SentenceTerminator",
  "Verb",
  "Whitespace",
  "Word",
  "WordJoiner",
] as const;

function* families(): Generator<readonly [string, string]> {
  for (const [name, identifier] of Object.entries(CALENDARS)) {
    yield [`NSCalendarIdentifier${name}`, identifier];
    if (!WITHOUT_LOCALE_NAME.includes(name)) yield [`NS${name}Calendar`, identifier];
  }
  for (const [name, text] of Object.entries(CollectionOperator))
    yield [`NS${name}KeyValueOperator`, text];
  for (const [name, text] of Object.entries(CookieProperty)) yield [`NSHTTPCookie${name}`, text];
  for (const key of CHECKING_KEYS) yield [`NSTextChecking${key}Key`, key];
  for (const scheme of TAG_SCHEMES) yield [`NSLinguisticTagScheme${scheme}`, scheme];
  for (const tag of TAGS) yield [`NSLinguisticTag${tag}`, tag];
  yield ["NSLinguisticTagOtherPunctuation", "Punctuation"];
  yield ["NSLinguisticTagOtherWhitespace", "Whitespace"];
}
/** Exported Foundation NSString symbols and the text each holds. */
export const FoundationSymbols: Readonly<Record<string, string>> = Object.fromEntries(
  [
    ...[
      ...FOUNDATION_SELF_NAMED,
      ...URL_RESOURCE_NAMES,
      ...Object.values(AuthenticationMethod),
    ].map((name) => [name, name] as const),
    ...Object.entries({ ...STREAMS, ...METADATA, ...OTHERS }),
    ...families(),
  ].map(([name, text]) => [`_${name}`, text]),
);
