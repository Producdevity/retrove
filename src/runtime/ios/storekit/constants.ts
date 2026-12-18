export const STORE_ERROR_DOMAIN = "SKErrorDomain";
/** SKErrorUnknown also covers a store that cannot be reached. */
export const StoreError = { Unknown: 0, PaymentNotAllowed: 4 } as const;
export const StoreClass = {
  Payment: "SKPayment",
  MutablePayment: "SKMutablePayment",
  Request: "SKRequest",
  ProductsRequest: "SKProductsRequest",
  ReceiptRefreshRequest: "SKReceiptRefreshRequest",
  Product: "SKProduct",
  ProductsResponse: "SKProductsResponse",
  Download: "SKDownload",
  ProductView: "SKStoreProductViewController",
} as const;
/** SKDownloadTimeRemainingUnknown. */
export const DOWNLOAD_TIME_REMAINING_UNKNOWN = -1;

/** StoreKit's exported NSString constants. */
export const StoreKitSymbols: Readonly<Record<string, string>> = {
  _SKErrorDomain: STORE_ERROR_DOMAIN,
  _SKReceiptPropertyIsExpired: "expired",
  _SKReceiptPropertyIsRevoked: "revoked",
  _SKReceiptPropertyIsVolumePurchase: "vpp",
  _SKStoreProductParameterITunesItemIdentifier: "id",
};
