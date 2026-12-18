import { doubleBits } from "../abi/scalars";
import type { GuestArguments } from "../objc/host";
import { SecurityStatus } from "./constants";

/** Writes a word to guest memory. */
interface Output {
  write(pointer: number, value: number): void;
}
const NO_OBJECT = 0;
/** An OSStatus function, and the argument positions of the references it would fill in. */
type Refusal = readonly [name: string, outputs: readonly number[]];
const Argument = { First: 0, Second: 1, Third: 2 } as const;

/**
 * Certificates, keys, identities, trust evaluation and SSL contexts need an X.509 and TLS
 * stack the runtime does not have, so none can be created. Creation functions
 * return NULL and everything that takes such an object fails the way it does for NULL.
 */
const REFUSED: readonly Refusal[] = [
  ["_SecIdentityCopyCertificate", [Argument.Second]],
  ["_SecIdentityCopyPrivateKey", [Argument.Second]],
  ["_SecKeyDecrypt", []],
  ["_SecKeyEncrypt", []],
  ["_SecKeyGeneratePair", [Argument.Second, Argument.Third]],
  ["_SecKeyRawSign", []],
  ["_SecKeyRawVerify", []],
  ["_SecPKCS12Import", [Argument.Third]],
  ["_SecTrustCreateWithCertificates", [Argument.Third]],
  ["_SecTrustEvaluate", [Argument.Second]],
  ["_SecTrustEvaluateAsync", []],
  ["_SecTrustGetNetworkFetchAllowed", []],
  ["_SecTrustGetTrustResult", [Argument.Second]],
  ["_SecTrustSetAnchorCertificates", []],
  ["_SecTrustSetAnchorCertificatesOnly", []],
  ["_SecTrustSetExceptions", []],
  ["_SecTrustSetNetworkFetchAllowed", []],
  ["_SecTrustSetOCSPResponse", []],
  ["_SecTrustSetPolicies", []],
  ["_SecTrustSetVerifyDate", []],
];
/** Functions that return an object or number from an object that cannot exist. */
const EMPTY_RESULTS = [
  "_SecCertificateCreateWithData",
  "_SecCertificateCopyData",
  "_SecCertificateCopySubjectSummary",
  "_SecCertificateGetTypeID",
  "_SecIdentityGetTypeID",
  "_SecKeyGetBlockSize",
  "_SecKeyGetTypeID",
  "_SecPolicyCopyProperties",
  "_SecPolicyCreateBasicX509",
  "_SecPolicyCreateRevocation",
  "_SecPolicyCreateSSL",
  "_SecPolicyCreateWithProperties",
  "_SecPolicyGetTypeID",
  "_SecTrustCopyCustomAnchorCertificates",
  "_SecTrustCopyExceptions",
  "_SecTrustCopyPolicies",
  "_SecTrustCopyProperties",
  "_SecTrustCopyPublicKey",
  "_SecTrustCopyResult",
  "_SecTrustGetCertificateAtIndex",
  "_SecTrustGetCertificateCount",
  "_SecTrustGetTypeID",
  "_SSLContextGetTypeID",
  "_SSLCreateContext",
];
/** SSL context calls: a context only comes from SSLCreateContext, which returns NULL. */
const SSL_CALLS = [
  "SSLAddDistinguishedName",
  "SSLClose",
  "SSLCopyDistinguishedNames",
  "SSLCopyPeerTrust",
  "SSLGetBufferedReadSize",
  "SSLGetClientCertificateState",
  "SSLGetConnection",
  "SSLGetDatagramWriteSize",
  "SSLGetEnabledCiphers",
  "SSLGetMaxDatagramRecordSize",
  "SSLGetNegotiatedCipher",
  "SSLGetNegotiatedProtocolVersion",
  "SSLGetNumberEnabledCiphers",
  "SSLGetNumberSupportedCiphers",
  "SSLGetPeerDomainName",
  "SSLGetPeerDomainNameLength",
  "SSLGetPeerID",
  "SSLGetProtocolVersionMax",
  "SSLGetProtocolVersionMin",
  "SSLGetSessionOption",
  "SSLGetSessionState",
  "SSLGetSupportedCiphers",
  "SSLHandshake",
  "SSLRead",
  "SSLSetCertificate",
  "SSLSetClientSideAuthenticate",
  "SSLSetConnection",
  "SSLSetDatagramHelloCookie",
  "SSLSetEnabledCiphers",
  "SSLSetEncryptionCertificate",
  "SSLSetIOFuncs",
  "SSLSetMaxDatagramRecordSize",
  "SSLSetPeerDomainName",
  "SSLSetPeerID",
  "SSLSetProtocolVersionMax",
  "SSLSetProtocolVersionMin",
  "SSLSetSessionOption",
  "SSLWrite",
];

export function unavailableSecurityImports(host: Output) {
  const imports: Record<string, (args: GuestArguments) => number | bigint> = {};
  for (const [name, outputs] of REFUSED)
    imports[name] = (args) => {
      for (const position of outputs) if (args(position)) host.write(args(position), NO_OBJECT);
      return SecurityStatus.Parameter;
    };
  for (const name of EMPTY_RESULTS) imports[name] = () => NO_OBJECT;
  for (const name of SSL_CALLS) imports[`_${name}`] = () => SecurityStatus.Parameter;
  imports._SecTrustGetVerifyTime = () => doubleBits(0);
  return imports;
}
