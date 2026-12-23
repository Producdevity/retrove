/** Script.h's region codes from 0, each with the locale CoreFoundation has for it. */
export const REGION_LOCALES: readonly string[] = `en_US fr_FR en_GB de_DE it_IT nl_NL nl_BE sv_SE
  es_ES da_DK pt_PT fr_CA nb_NO he_IL ja_JP en_AU ar fi_FI fr_CH de_CH el_GR is_IS mt_MT el_CY
  tr_TR hr_HR nl_NL nl_BE en_CA en_CA pt_PT nb_NO da_DK hi_IN ur_PK tr_TR it_CH en - ro_RO grc
  lt_LT pl_PL hu_HU et_EE lv_LV se fo_FO fa_IR ru_RU ga_IE ko_KR zh_CN zh_TW th_TH - cs_CZ sk_SK
  - hu_HU bn be_BY uk_UA - el_GR sr_CS sl_SI mk_MK hr_HR - de_DE pt_BR bg_BG ca_ES - gd gv br iu_CA
  cy - ga_IE en_CA dz_BT hy_AM ka_GE es_419 - to_TO - - - de_AT - gu_IN pa ur_IN vi_VN fr_BE uz_UZ
  en_SG nn_NO af_ZA eo mr_IN bo ne_NP kl en_IE`.split(/\s+/u);
/** Script.h's language codes from 0. */
export const LANGUAGE_LOCALES: readonly string[] = `en fr de it nl sv es da pt nb he ja ar fi el is
  mt tr hr zh_TW ur hi th ko lt pl hu et lv se fo fa ru zh_CN nl_BE ga sq ro cs sk sl yi sr mk bg uk
  be uz kk`.split(/\s+/u);

/** Windows language identifiers with the locale each stands for. */
const WINDOWS_LOCALES = `0401 ar_SA 0801 ar_IQ 0c01 ar_EG 1001 ar_LY 1401 ar_DZ 1801 ar_MA 1c01 ar_TN
  2001 ar_OM 2401 ar_YE 2801 ar_SY 2c01 ar_JO 3001 ar_LB 3401 ar_KW 3801 ar_AE 3c01 ar_BH 4001 ar_QA
  0402 bg_BG 0403 ca_ES 0404 zh_Hant_TW 0804 zh_Hans_CN 0c04 zh_Hant_HK 1004 zh_Hans_SG
  1404 zh_Hant_MO 0405 cs_CZ 0406 da_DK 0407 de_DE 0807 de_CH 0c07 de_AT 1007 de_LU 1407 de_LI
  0408 el_GR 0409 en_US 0809 en_GB 0c09 en_AU 1009 en_CA 1409 en_NZ 1809 en_IE 1c09 en_ZA 2009 en_JM
  2809 en_BZ 2c09 en_TT 3009 en_ZW 3409 en_PH 4009 en_IN 4809 en_SG 0c0a es_ES 080a es_MX 100a es_GT
  140a es_CR 180a es_PA 1c0a es_DO 200a es_VE 240a es_CO 280a es_PE 2c0a es_AR 300a es_EC 340a es_CL
  380a es_UY 3c0a es_PY 400a es_BO 440a es_SV 480a es_HN 4c0a es_NI 500a es_PR 540a es_US 040b fi_FI
  040c fr_FR 080c fr_BE 0c0c fr_CA 100c fr_CH 140c fr_LU 180c fr_MC 040d he_IL 040e hu_HU 040f is_IS
  0410 it_IT 0810 it_CH 0411 ja_JP 0412 ko_KR 0413 nl_NL 0813 nl_BE 0414 nb_NO 0814 nn_NO 0415 pl_PL
  0416 pt_BR 0816 pt_PT 0418 ro_RO 0419 ru_RU 041a hr_HR 041b sk_SK 041c sq_AL 041d sv_SE 081d sv_FI
  041e th_TH 041f tr_TR 0420 ur_PK 0421 id_ID 0422 uk_UA 0423 be_BY 0424 sl_SI 0425 et_EE 0426 lv_LV
  0427 lt_LT 0429 fa_IR 042a vi_VN 042b hy_AM 042d eu_ES 042f mk_MK 0436 af_ZA 0437 ka_GE 0438 fo_FO
  0439 hi_IN 043a mt_MT 043e ms_MY 083e ms_BN 043f kk_KZ 0441 sw_KE 0445 bn_IN 0447 gu_IN 0449 ta_IN
  044a te_IN 044b kn_IN 044c ml_IN 044e mr_IN 0450 mn_MN 0452 cy_GB 0456 gl_ES 0461 ne_NP 083c ga_IE
  0001 ar 0002 bg 0003 ca 0004 zh_Hans 0005 cs 0006 da 0007 de 0008 el 0009 en 000a es 000b fi
  000c fr 000d he 000e hu 000f is 0010 it 0011 ja 0012 ko 0013 nl 0014 nb 0015 pl 0016 pt 0018 ro
  0019 ru 001a hr 001b sk 001c sq 001d sv 001e th 001f tr 0020 ur 0021 id 0022 uk 0023 be 0024 sl
  0025 et 0026 lv 0027 lt 0029 fa 002a vi 002b hy 002d eu 002f mk 0036 af 0037 ka 0039 hi 7c04 zh_Hant`;
const HEXADECIMAL = 16;
const WINDOWS: ReadonlyMap<number, string> = new Map(
  [...WINDOWS_LOCALES.matchAll(/([0-9a-f]{4}) (\w+)/gu)].map(([, code = "", locale = ""]) => [
    Number.parseInt(code, HEXADECIMAL),
    locale,
  ]),
);
const WINDOWS_CODES: ReadonlyMap<string, number> = new Map(
  [...WINDOWS].map(([code, locale]) => [locale, code]),
);
/** The scripts the Chinese locales that are named by country alone are written in. */
const CHINESE: ReadonlyMap<string, string> = new Map([
  ["zh_CN", "zh_Hans_CN"],
  ["zh_SG", "zh_Hans_SG"],
  ["zh_TW", "zh_Hant_TW"],
  ["zh_HK", "zh_Hant_HK"],
  ["zh_MO", "zh_Hant_MO"],
  ["zh", "zh_Hans"],
]);

export const localeOfWindowsCode = (code: number): string | undefined => WINDOWS.get(code);
/** The Windows code of a locale, or of its language where Windows does not know the country; or 0. */
export function windowsCodeOfLocale(identifier: string): number {
  const name = identifier.replaceAll("-", "_").replace(/@.*$/u, "");
  const code = WINDOWS_CODES.get(CHINESE.get(name) ?? name);
  if (code !== undefined) return code;
  const shorter = name.slice(0, Math.max(0, name.lastIndexOf("_")));
  return shorter ? windowsCodeOfLocale(shorter) : 0;
}
/** The locale of Script Manager codes: the region's, else the language's. */
export function localeOfScriptCodes(language: number, region: number): string | undefined {
  const found = REGION_LOCALES[region] ?? "-";
  return found === "-" ? LANGUAGE_LOCALES[language] : found;
}
