/** Tag classes, declaration keys and kUTType constants MobileCoreServices exports as CFStrings. */
export const TagClass = {
  FilenameExtension: "public.filename-extension",
  MIMEType: "public.mime-type",
} as const;
export const DeclarationKey = {
  Identifier: "UTTypeIdentifier",
  Description: "UTTypeDescription",
  ConformsTo: "UTTypeConformsTo",
  IconFile: "UTTypeIconFile",
  ReferenceURL: "UTTypeReferenceURL",
  TagSpecification: "UTTypeTagSpecification",
  Version: "UTTypeVersion",
} as const;
export const EXPORTED_TYPE_DECLARATIONS = "UTExportedTypeDeclarations";
const IMPORTED_TYPE_DECLARATIONS = "UTImportedTypeDeclarations";
/** kUTType constants by name suffix, as identifier. */
const TYPES = `
  Item public.item
  Content public.content
  CompositeContent public.composite-content
  Application com.apple.application
  Message public.message
  Contact public.contact
  Archive public.archive
  DiskImage public.disk-image
  Data public.data
  Directory public.directory
  Resolvable com.apple.resolvable
  SymLink public.symlink
  MountPoint com.apple.mount-point
  AliasFile com.apple.alias-file
  AliasRecord com.apple.alias-record
  URL public.url
  FileURL public.file-url
  Text public.text
  PlainText public.plain-text
  UTF8PlainText public.utf8-plain-text
  UTF16ExternalPlainText public.utf16-external-plain-text
  UTF16PlainText public.utf16-plain-text
  RTF public.rtf
  HTML public.html
  XML public.xml
  SourceCode public.source-code
  CSource public.c-source
  ObjectiveCSource public.objective-c-source
  CPlusPlusSource public.c-plus-plus-source
  ObjectiveCPlusPlusSource public.objective-c-plus-plus-source
  CHeader public.c-header
  CPlusPlusHeader public.c-plus-plus-header
  JavaSource com.sun.java-source
  PDF com.adobe.pdf
  RTFD com.apple.rtfd
  FlatRTFD com.apple.flat-rtfd
  TXNTextAndMultimediaData com.apple.txn.text-multimedia-data
  WebArchive com.apple.webarchive
  Image public.image
  JPEG public.jpeg
  JPEG2000 public.jpeg-2000
  TIFF public.tiff
  PICT com.apple.pict
  GIF com.compuserve.gif
  PNG public.png
  QuickTimeImage com.apple.quicktime-image
  AppleICNS com.apple.icns
  BMP com.microsoft.bmp
  ICO com.microsoft.ico
  AudiovisualContent public.audiovisual-content
  Movie public.movie
  Video public.video
  Audio public.audio
  QuickTimeMovie com.apple.quicktime-movie
  MPEG public.mpeg
  MPEG4 public.mpeg-4
  MP3 public.mp3
  MPEG4Audio public.mpeg-4-audio
  AppleProtectedMPEG4Audio com.apple.protected-mpeg-4-audio
  Folder public.folder
  Volume public.volume
  Package com.apple.package
  Bundle com.apple.bundle
  Framework com.apple.framework
  ApplicationBundle com.apple.application-bundle
  ApplicationFile com.apple.application-file
  VCard public.vcard
  InkText com.apple.ink.inktext
`;
const pairs = (text: string): [string, string][] =>
  text
    .trim()
    .split("\n")
    .map((line) => {
      const [name = "", value = ""] = line.trim().split(" ");
      return [name, value];
    });
export const UniformTypeSymbols: Readonly<Record<string, string>> = {
  _kUTTagClassFilenameExtension: TagClass.FilenameExtension,
  _kUTTagClassMIMEType: TagClass.MIMEType,
  _kUTExportedTypeDeclarationsKey: EXPORTED_TYPE_DECLARATIONS,
  _kUTImportedTypeDeclarationsKey: IMPORTED_TYPE_DECLARATIONS,
  ...Object.fromEntries(
    Object.entries(DeclarationKey).map(([name, value]) => [`_kUTType${name}Key`, value]),
  ),
  ...Object.fromEntries(pairs(TYPES).map(([name, value]) => [`_kUTType${name}`, value])),
};
