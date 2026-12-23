import { Argument } from "../objc/host";
import type { ServiceHost } from "../services/host";
import { STORE_ERROR_DOMAIN, StoreError } from "./constants";

const QUEUE_CLASS = "SKPaymentQueue";
const TRANSACTION_CLASS = "SKPaymentTransaction";
/** SKPaymentTransactionStateFailed. */
const STATE_FAILED = 2;
interface FailedTransaction {
  readonly payment: number;
  readonly error: number;
}

/** A queue for a device where purchases are turned off: payments and restores always fail. */
export function installPaymentQueue(host: ServiceHost): void {
  const queueClass = host.hostClass(QUEUE_CLASS, "NSObject"),
    observers = new Set<number>(),
    pending = new Set<number>();
  const add = installTransactions(host);
  let queue = 0;
  const notify = (selector: string, argument: () => number) =>
    host.later(async () => {
      const value = argument();
      for (const observer of [...observers])
        if (observers.has(observer)) await host.send(observer, selector, [queue, value], true);
    });
  host.method(QUEUE_CLASS, true, "defaultQueue", () => (queue ||= host.alloc(queueClass)));
  host.method(QUEUE_CLASS, true, "canMakePayments", () => 0);
  host.method(QUEUE_CLASS, false, "transactions", () => host.array([...pending]));
  host.method(QUEUE_CLASS, false, "addTransactionObserver:", (_, args) => {
    const observer = args(Argument.First);
    if (!observer) throw new Error("A payment observer is required.");
    if (!observers.has(observer)) observers.add(host.retain(observer));
  });
  host.method(QUEUE_CLASS, false, "removeTransactionObserver:", async (_, args) => {
    const observer = args(Argument.First);
    if (observers.delete(observer)) await host.release(observer);
  });
  host.method(QUEUE_CLASS, false, "addPayment:", (_, args) => {
    if (!args(Argument.First)) throw new Error("A payment is required.");
    const transaction = add(args(Argument.First));
    pending.add(transaction);
    notify("paymentQueue:updatedTransactions:", () => host.array([transaction]));
  });
  host.method(QUEUE_CLASS, false, "finishTransaction:", async (_, args) => {
    const transaction = args(Argument.First);
    if (pending.delete(transaction)) await host.release(transaction);
  });
  const restore = () =>
    notify("paymentQueue:restoreCompletedTransactionsFailedWithError:", () =>
      host.error(StoreError.Unknown, STORE_ERROR_DOMAIN),
    );
  host.method(QUEUE_CLASS, false, "restoreCompletedTransactions", restore);
  host.method(QUEUE_CLASS, false, "restoreCompletedTransactionsWithApplicationUsername:", restore);
  // Downloads belong to purchased transactions, and none succeeds, so there is nothing to control.
  for (const name of ["startDownloads:", "pauseDownloads:", "resumeDownloads:", "cancelDownloads:"])
    host.method(QUEUE_CLASS, false, name, () => undefined);
}

/** SKPaymentTransaction; returns a factory for failed transactions the caller owns. */
function installTransactions(host: ServiceHost): (payment: number) => number {
  const transactionClass = host.hostClass(TRANSACTION_CLASS, "NSObject"),
    transactions = new Map<number, FailedTransaction>();
  host.method(TRANSACTION_CLASS, false, "transactionState", () => STATE_FAILED);
  host.method(TRANSACTION_CLASS, false, "payment", (self) => transactions.get(self)?.payment ?? 0);
  host.method(TRANSACTION_CLASS, false, "error", (self) => transactions.get(self)?.error ?? 0);
  for (const absent of [
    "transactionIdentifier",
    "transactionDate",
    "transactionReceipt",
    "originalTransaction",
    "downloads",
  ])
    host.method(TRANSACTION_CLASS, false, absent, () => 0);
  host.method(TRANSACTION_CLASS, false, "dealloc", async (self) => {
    const transaction = transactions.get(self);
    transactions.delete(self);
    if (transaction) {
      await host.release(transaction.payment);
      await host.release(transaction.error);
    }
    host.destroy(self);
  });
  return (payment) => {
    const transaction = host.alloc(transactionClass);
    transactions.set(transaction, {
      payment: host.retain(payment),
      error: host.retain(host.error(StoreError.PaymentNotAllowed, STORE_ERROR_DOMAIN)),
    });
    return transaction;
  };
}
