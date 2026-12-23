/** The exit status that asks the App Store to renew an app's receipt. */
const INVALID_RECEIPT_STATUS = 173;

/** An app that finds its receipt invalid ends itself; there is no store here to renew it. */
export const receiptFunctions = () => ({
  _SKTerminateForInvalidReceipt: () => ({ exit: INVALID_RECEIPT_STATUS }),
});
