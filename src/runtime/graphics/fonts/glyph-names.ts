/** The Unicode character, in hexadecimal, of each glyph name longer than one letter. */
const CHARACTERS = `
  AE:c6 AEsmall:f7e6 Aacute:c1 Aacutesmall:f7e1 Acircumflex:c2 Acircumflexsmall:f7e2
  Acutesmall:f7b4 Adieresis:c4 Adieresissmall:f7e4 Agrave:c0 Agravesmall:f7e0 Alpha:391 Aring:c5
  Aringsmall:f7e5 Asmall:f761 Atilde:c3 Atildesmall:f7e3 Beta:392 Brevesmall:f6f4 Bsmall:f762
  Cacute:106 Caronsmall:f6f5 Ccaron:10c Ccedilla:c7 Ccedillasmall:f7e7 Cedillasmall:f7b8 Chi:3a7
  Circumflexsmall:f6f6 Csmall:f763 Delta:2206 Dieresissmall:f7a8 Dotaccentsmall:f6f7 Dsmall:f764
  Eacute:c9 Eacutesmall:f7e9 Ecircumflex:ca Ecircumflexsmall:f7ea Edieresis:cb
  Edieresissmall:f7eb Egrave:c8 Egravesmall:f7e8 Epsilon:395 Esmall:f765 Eta:397 Eth:d0
  Ethsmall:f7f0 Euro:20ac Fsmall:f766 Gamma:393 Gbreve:11e Gravesmall:f760 Gsmall:f767
  Hsmall:f768 Hungarumlautsmall:f6f8 Iacute:cd Iacutesmall:f7ed Icircumflex:ce
  Icircumflexsmall:f7ee Idieresis:cf Idieresissmall:f7ef Idotaccent:130 Ifraktur:2111 Igrave:cc
  Igravesmall:f7ec Iota:399 Ismall:f769 Jsmall:f76a Kappa:39a Ksmall:f76b Lambda:39b Lslash:141
  Lslashsmall:f6f9 Lsmall:f76c Macronsmall:f7af Msmall:f76d Mu:39c Nsmall:f76e Ntilde:d1
  Ntildesmall:f7f1 Nu:39d OE:152 OEsmall:f6fa Oacute:d3 Oacutesmall:f7f3 Ocircumflex:d4
  Ocircumflexsmall:f7f4 Odieresis:d6 Odieresissmall:f7f6 Ogoneksmall:f6fb Ograve:d2
  Ogravesmall:f7f2 Omega:2126 Omicron:39f Oslash:d8 Oslashsmall:f7f8 Osmall:f76f Otilde:d5
  Otildesmall:f7f5 Phi:3a6 Pi:3a0 Psi:3a8 Psmall:f770 Qsmall:f771 Rfraktur:211c Rho:3a1
  Ringsmall:f6fc Rsmall:f772 Scaron:160 Scaronsmall:f6fd Scedilla:15e Sigma:3a3 Ssmall:f773
  Tau:3a4 Theta:398 Thorn:de Thornsmall:f7fe Tildesmall:f6fe Tsmall:f774 Uacute:da
  Uacutesmall:f7fa Ucircumflex:db Ucircumflexsmall:f7fb Udieresis:dc Udieresissmall:f7fc
  Ugrave:d9 Ugravesmall:f7f9 Upsilon:3a5 Upsilon1:3d2 Usmall:f775 Vsmall:f776 Wsmall:f777 Xi:39e
  Xsmall:f778 Yacute:dd Yacutesmall:f7fd Ydieresis:178 Ydieresissmall:f7ff Ysmall:f779
  Zcaron:17d Zcaronsmall:f6ff Zeta:396 Zsmall:f77a aacute:e1 acircumflex:e2 acute:b4
  adieresis:e4 ae:e6 agrave:e0 aleph:2135 alpha:3b1 ampersand:26 ampersandsmall:f726 angle:2220
  angleleft:2329 angleright:232a apple:f8ff approxequal:2248 aring:e5 arrowboth:2194
  arrowdblboth:21d4 arrowdbldown:21d3 arrowdblleft:21d0 arrowdblright:21d2 arrowdblup:21d1
  arrowdown:2193 arrowhorizex:f8e7 arrowleft:2190 arrowright:2192 arrowup:2191 arrowvertex:f8e6
  asciicircum:5e asciitilde:7e asterisk:2a asteriskmath:2217 asuperior:f6e9 at:40 atilde:e3
  backslash:5c bar:7c beta:3b2 braceex:f8f4 braceleft:7b braceleftbt:f8f3 braceleftmid:f8f2
  bracelefttp:f8f1 braceright:7d bracerightbt:f8fe bracerightmid:f8fd bracerighttp:f8fc
  bracketleft:5b bracketleftbt:f8f0 bracketleftex:f8ef bracketlefttp:f8ee bracketright:5d
  bracketrightbt:f8fb bracketrightex:f8fa bracketrighttp:f8f9 breve:2d8 brokenbar:a6
  bsuperior:f6ea bullet:2022 cacute:107 caron:2c7 carriagereturn:21b5 ccaron:10d ccedilla:e7
  cedilla:b8 cent:a2 centinferior:f6df centoldstyle:f7a2 centsuperior:f6e0 chi:3c7
  circlemultiply:2297 circleplus:2295 circumflex:2c6 club:2663 colon:3a colonmonetary:20a1
  comma:2c commainferior:f6e1 commasuperior:f6e2 congruent:2245 copyright:a9 copyrightsans:f8e9
  copyrightserif:f6d9 currency:a4 dagger:2020 daggerdbl:2021 dcroat:111 degree:b0 delta:3b4
  diamond:2666 dieresis:a8 divide:f7 dollar:24 dollarinferior:f6e3 dollaroldstyle:f724
  dollarsuperior:f6e4 dotaccent:2d9 dotlessi:131 dotmath:22c5 dsuperior:f6eb eacute:e9
  ecircumflex:ea edieresis:eb egrave:e8 eight:38 eightinferior:2088 eightoldstyle:f738
  eightsuperior:2078 element:2208 ellipsis:2026 emdash:2014 emptyset:2205 endash:2013
  epsilon:3b5 equal:3d equivalence:2261 esuperior:f6ec eta:3b7 eth:f0 exclam:21 exclamdown:a1
  exclamdownsmall:f7a1 exclamsmall:f721 existential:2203 ff:fb00 ffi:fb03 ffl:fb04 fi:fb01
  figuredash:2012 five:35 fiveeighths:215d fiveinferior:2085 fiveoldstyle:f735 fivesuperior:2075
  fl:fb02 florin:192 four:34 fourinferior:2084 fouroldstyle:f734 foursuperior:2074 fraction:2044
  franc:20a3 gamma:3b3 gbreve:11f germandbls:df gradient:2207 grave:60 greater:3e
  greaterequal:2265 guillemotleft:ab guillemotright:bb guilsinglleft:2039 guilsinglright:203a
  heart:2665 hungarumlaut:2dd hyphen:2d hypheninferior:f6e5 hyphensuperior:f6e6 iacute:ed
  icircumflex:ee idieresis:ef igrave:ec infinity:221e integral:222b integralbt:2321
  integralex:f8f5 integraltp:2320 intersection:2229 iota:3b9 isuperior:f6ed kappa:3ba lambda:3bb
  less:3c lessequal:2264 logicaland:2227 logicalnot:ac logicalor:2228 lozenge:25ca lslash:142
  lsuperior:f6ee macron:af minus:2212 minute:2032 msuperior:f6ef mu:b5 multiply:d7 nine:39
  nineinferior:2089 nineoldstyle:f739 ninesuperior:2079 nonbreakingspace:a0 notelement:2209
  notequal:2260 notsubset:2284 nsuperior:207f ntilde:f1 nu:3bd numbersign:23 oacute:f3
  ocircumflex:f4 odieresis:f6 oe:153 ogonek:2db ograve:f2 omega:3c9 omega1:3d6 omicron:3bf
  one:31 onedotenleader:2024 oneeighth:215b onefitted:f6dc onehalf:bd oneinferior:2081
  oneoldstyle:f731 onequarter:bc onesuperior:b9 onethird:2153 ordfeminine:aa ordmasculine:ba
  oslash:f8 osuperior:f6f0 otilde:f5 paragraph:b6 parenleft:28 parenleftbt:f8ed parenleftex:f8ec
  parenleftinferior:208d parenleftsuperior:207d parenlefttp:f8eb parenright:29 parenrightbt:f8f8
  parenrightex:f8f7 parenrightinferior:208e parenrightsuperior:207e parenrighttp:f8f6
  partialdiff:2202 percent:25 period:2e periodcentered:b7 periodinferior:f6e7
  periodsuperior:f6e8 perpendicular:22a5 perthousand:2030 phi:3c6 phi1:3d5 pi:3c0 plus:2b
  plusminus:b1 product:220f propersubset:2282 propersuperset:2283 proportional:221d psi:3c8
  question:3f questiondown:bf questiondownsmall:f7bf questionsmall:f73f quotedbl:22
  quotedblbase:201e quotedblleft:201c quotedblright:201d quoteleft:2018 quoteright:2019
  quotesinglbase:201a quotesingle:27 radical:221a radicalex:f8e5 reflexsubset:2286
  reflexsuperset:2287 registered:ae registersans:f8e8 registerserif:f6da rho:3c1 ring:2da
  rsuperior:f6f1 rupiah:f6dd scaron:161 scedilla:15f second:2033 section:a7 semicolon:3b
  seven:37 seveneighths:215e seveninferior:2087 sevenoldstyle:f737 sevensuperior:2077 sigma:3c3
  sigma1:3c2 similar:223c six:36 sixinferior:2086 sixoldstyle:f736 sixsuperior:2076 slash:2f
  space:20 spade:2660 ssuperior:f6f2 sterling:a3 suchthat:220b summation:2211 tau:3c4
  therefore:2234 theta:3b8 theta1:3d1 thorn:fe three:33 threeeighths:215c threeinferior:2083
  threeoldstyle:f733 threequarters:be threequartersemdash:f6de threesuperior:b3 tilde:2dc
  trademark:2122 trademarksans:f8ea trademarkserif:f6db tsuperior:f6f3 two:32
  twodotenleader:2025 twoinferior:2082 twooldstyle:f732 twosuperior:b2 twothirds:2154 uacute:fa
  ucircumflex:fb udieresis:fc ugrave:f9 underscore:5f union:222a universal:2200 upsilon:3c5
  weierstrass:2118 xi:3be yacute:fd ydieresis:ff yen:a5 zcaron:17e zero:30 zeroinferior:2080
  zerooldstyle:f730 zerosuperior:2070 zeta:3b6`;
/** The glyph names every TrueType `post` table counts from, in order. */
export const MACINTOSH_GLYPHS: readonly string[] = `
  .notdef .null nonmarkingreturn space exclam quotedbl numbersign dollar percent ampersand
  quotesingle parenleft parenright asterisk plus comma hyphen period slash zero one two three
  four five six seven eight nine colon semicolon less equal greater question at A B C D E F G H
  I J K L M N O P Q R S T U V W X Y Z bracketleft backslash bracketright asciicircum underscore
  grave a b c d e f g h i j k l m n o p q r s t u v w x y z braceleft bar braceright asciitilde
  Adieresis Aring Ccedilla Eacute Ntilde Odieresis Udieresis aacute agrave acircumflex adieresis
  atilde aring ccedilla eacute egrave ecircumflex edieresis iacute igrave icircumflex idieresis
  ntilde oacute ograve ocircumflex odieresis otilde uacute ugrave ucircumflex udieresis dagger
  degree cent sterling section bullet paragraph germandbls registered copyright trademark acute
  dieresis notequal AE Oslash infinity plusminus lessequal greaterequal yen mu partialdiff
  summation product pi integral ordfeminine ordmasculine Omega ae oslash questiondown exclamdown
  logicalnot radical florin approxequal Delta guillemotleft guillemotright ellipsis
  nonbreakingspace Agrave Atilde Otilde OE oe endash emdash quotedblleft quotedblright quoteleft
  quoteright divide lozenge ydieresis Ydieresis fraction currency guilsinglleft guilsinglright
  fi fl daggerdbl periodcentered quotesinglbase quotedblbase perthousand Acircumflex Ecircumflex
  Aacute Edieresis Egrave Iacute Icircumflex Idieresis Igrave Oacute Ocircumflex apple Ograve
  Uacute Ucircumflex Ugrave dotlessi circumflex tilde macron breve dotaccent ring cedilla
  hungarumlaut ogonek caron Lslash lslash Scaron scaron Zcaron zcaron brokenbar Eth eth Yacute
  yacute Thorn thorn minus multiply onesuperior twosuperior threesuperior onehalf onequarter
  threequarters franc Gbreve gbreve Idotaccent Scedilla scedilla Cacute cacute Ccaron ccaron
  dcroat`
  .trim()
  .split(/\s+/u);
/** The strings every CFF font counts from, in order. */
export const CFF_STRINGS: readonly string[] = `
  .notdef space exclam quotedbl numbersign dollar percent ampersand quoteright parenleft
  parenright asterisk plus comma hyphen period slash zero one two three four five six seven
  eight nine colon semicolon less equal greater question at A B C D E F G H I J K L M N O P Q R
  S T U V W X Y Z bracketleft backslash bracketright asciicircum underscore quoteleft a b c d e
  f g h i j k l m n o p q r s t u v w x y z braceleft bar braceright asciitilde exclamdown cent
  sterling fraction yen florin section currency quotesingle quotedblleft guillemotleft
  guilsinglleft guilsinglright fi fl endash dagger daggerdbl periodcentered paragraph bullet
  quotesinglbase quotedblbase quotedblright guillemotright ellipsis perthousand questiondown
  grave acute circumflex tilde macron breve dotaccent dieresis ring cedilla hungarumlaut ogonek
  caron emdash AE ordfeminine Lslash Oslash OE ordmasculine ae dotlessi lslash oslash oe
  germandbls onesuperior logicalnot mu trademark Eth onehalf plusminus Thorn onequarter divide
  brokenbar degree thorn threequarters twosuperior registered minus eth multiply threesuperior
  copyright Aacute Acircumflex Adieresis Agrave Aring Atilde Ccedilla Eacute Ecircumflex
  Edieresis Egrave Iacute Icircumflex Idieresis Igrave Ntilde Oacute Ocircumflex Odieresis
  Ograve Otilde Scaron Uacute Ucircumflex Udieresis Ugrave Yacute Ydieresis Zcaron aacute
  acircumflex adieresis agrave aring atilde ccedilla eacute ecircumflex edieresis egrave iacute
  icircumflex idieresis igrave ntilde oacute ocircumflex odieresis ograve otilde scaron uacute
  ucircumflex udieresis ugrave yacute ydieresis zcaron exclamsmall Hungarumlautsmall
  dollaroldstyle dollarsuperior ampersandsmall Acutesmall parenleftsuperior parenrightsuperior
  twodotenleader onedotenleader zerooldstyle oneoldstyle twooldstyle threeoldstyle fouroldstyle
  fiveoldstyle sixoldstyle sevenoldstyle eightoldstyle nineoldstyle commasuperior
  threequartersemdash periodsuperior questionsmall asuperior bsuperior centsuperior dsuperior
  esuperior isuperior lsuperior msuperior nsuperior osuperior rsuperior ssuperior tsuperior ff
  ffi ffl parenleftinferior parenrightinferior Circumflexsmall hyphensuperior Gravesmall Asmall
  Bsmall Csmall Dsmall Esmall Fsmall Gsmall Hsmall Ismall Jsmall Ksmall Lsmall Msmall Nsmall
  Osmall Psmall Qsmall Rsmall Ssmall Tsmall Usmall Vsmall Wsmall Xsmall Ysmall Zsmall
  colonmonetary onefitted rupiah Tildesmall exclamdownsmall centoldstyle Lslashsmall Scaronsmall
  Zcaronsmall Dieresissmall Brevesmall Caronsmall Dotaccentsmall Macronsmall figuredash
  hypheninferior Ogoneksmall Ringsmall Cedillasmall questiondownsmall oneeighth threeeighths
  fiveeighths seveneighths onethird twothirds zerosuperior foursuperior fivesuperior sixsuperior
  sevensuperior eightsuperior ninesuperior zeroinferior oneinferior twoinferior threeinferior
  fourinferior fiveinferior sixinferior seveninferior eightinferior nineinferior centinferior
  dollarinferior periodinferior commainferior Agravesmall Aacutesmall Acircumflexsmall
  Atildesmall Adieresissmall Aringsmall AEsmall Ccedillasmall Egravesmall Eacutesmall
  Ecircumflexsmall Edieresissmall Igravesmall Iacutesmall Icircumflexsmall Idieresissmall
  Ethsmall Ntildesmall Ogravesmall Oacutesmall Ocircumflexsmall Otildesmall Odieresissmall
  OEsmall Oslashsmall Ugravesmall Uacutesmall Ucircumflexsmall Udieresissmall Yacutesmall
  Thornsmall Ydieresissmall 001.000 001.001 001.002 001.003 Black Bold Book Light Medium Regular
  Roman Semibold`
  .trim()
  .split(/\s+/u);
/** Adobe StandardEncoding: each run of names after the code it starts at. */
const STANDARD_RUNS = `
  32 space exclam quotedbl numbersign dollar percent ampersand quoteright parenleft parenright
  asterisk plus comma hyphen period slash zero one two three four five six seven eight nine
  colon semicolon less equal greater question at A B C D E F G H I J K L M N O P Q R S T U V W X
  Y Z bracketleft backslash bracketright asciicircum underscore quoteleft a b c d e f g h i j k
  l m n o p q r s t u v w x y z braceleft bar braceright asciitilde 161 exclamdown cent sterling
  fraction yen florin section currency quotesingle quotedblleft guillemotleft guilsinglleft
  guilsinglright fi fl 177 endash dagger daggerdbl periodcentered 182 paragraph bullet
  quotesinglbase quotedblbase quotedblright guillemotright ellipsis perthousand 191 questiondown
  193 grave acute circumflex tilde macron breve dotaccent dieresis 202 ring cedilla 205
  hungarumlaut ogonek caron emdash 225 AE 227 ordfeminine 232 Lslash Oslash OE ordmasculine 241
  ae 245 dotlessi 248 lslash oslash oe germandbls`;

/** The encoding built into the Symbol font. */
const SYMBOL_RUNS = `
  32 space exclam universal numbersign existential percent ampersand suchthat parenleft
  parenright asteriskmath plus comma minus period slash zero one two three four five six seven
  eight nine colon semicolon less equal greater question congruent Alpha Beta Chi Delta Epsilon
  Phi Gamma Eta Iota theta1 Kappa Lambda Mu Nu Omicron Pi Theta Rho Sigma Tau Upsilon sigma1
  Omega Xi Psi Zeta bracketleft therefore bracketright perpendicular underscore radicalex alpha
  beta chi delta epsilon phi gamma eta iota phi1 kappa lambda mu nu omicron pi theta rho sigma
  tau upsilon omega1 omega xi psi zeta braceleft bar braceright similar 160 Euro Upsilon1 minute
  lessequal fraction infinity florin club diamond heart spade arrowboth arrowleft arrowup
  arrowright arrowdown degree plusminus second greaterequal multiply proportional partialdiff
  bullet divide notequal equivalence approxequal ellipsis arrowvertex arrowhorizex
  carriagereturn aleph Ifraktur Rfraktur weierstrass circlemultiply circleplus emptyset
  intersection union propersuperset reflexsuperset notsubset propersubset reflexsubset element
  notelement angle gradient registerserif copyrightserif trademarkserif product radical dotmath
  logicalnot logicaland logicalor arrowdblboth arrowdblleft arrowdblup arrowdblright
  arrowdbldown lozenge angleleft registersans copyrightsans trademarksans summation parenlefttp
  parenleftex parenleftbt bracketlefttp bracketleftex bracketleftbt bracelefttp braceleftmid
  braceleftbt braceex 241 angleright integral integraltp integralex integralbt parenrighttp
  parenrightex parenrightbt bracketrighttp bracketrightex bracketrightbt bracerighttp
  bracerightmid bracerightbt`;

const HEX_NAME = /^(?:uni([0-9A-F]{4})|u([0-9A-F]{4,6}))$/u;
const WIDE = 2;
let characters: Map<string, number> | undefined;

/** The character a glyph name stands for, or undefined for names that only their font knows. */
export function nameCharacter(name: string): number | undefined {
  if (name.length === 1) return name.charCodeAt(0);
  characters ??= new Map(
    CHARACTERS.trim()
      .split(/\s+/u)
      .map((entry) => {
        const [key = "", value] = entry.split(":");
        return [key, Number(`0x${value}`)];
      }),
  );
  const known = characters.get(name);
  if (known !== undefined) return known;
  const hex = HEX_NAME.exec(name);
  if (hex) return Number(`0x${hex[1] ?? hex[WIDE]}`);
  const [base = ""] = name.split(".");
  return base && base !== name ? nameCharacter(base) : undefined;
}
const encodings = new Map<string, ReadonlyMap<number, string>>();
function namedCode(runs: string, code: number): string | undefined {
  let codes = encodings.get(runs);
  if (!codes) {
    const found = new Map<number, string>();
    let next = 0;
    for (const word of runs.trim().split(/\s+/u))
      if (/^\d+$/u.test(word)) next = Number(word);
      else found.set(next++, word);
    codes = found;
    encodings.set(runs, codes);
  }
  return codes.get(code);
}
/** The glyph name Adobe StandardEncoding gives a code. */
export const standardName = (code: number): string | undefined => namedCode(STANDARD_RUNS, code);
export const symbolName = (code: number): string | undefined => namedCode(SYMBOL_RUNS, code);
