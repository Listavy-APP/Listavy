// Global Payouts recipient status and destination summary. Run with: node --experimental-strip-types src/lib/domain/payout-recipient.test.ts
import assert from "node:assert/strict";
import { recipientStatus, destinationOf } from "../../../supabase/functions/_shared/payments/recipient-status.ts";

const check = (name: string, fn: () => void) => {
  try { fn(); console.log(`ok - ${name}`); } catch (e) { console.error(`not ok - ${name}`); throw e; }
};

const withBank = (status: string) => ({ configuration: { recipient: { capabilities: { bank_accounts: { local: { status } } } } } });

check("no recipient configuration means missing information", () => {
  assert.equal(recipientStatus({}, false), "missing_information");
});

check("a blocking requirement means missing information, even when active", () => {
  const acct = {
    ...withBank("active"),
    requirements: { entries: [{ impact: { restricts_capabilities: ["bank_accounts.local"] } }] },
  };
  assert.equal(recipientStatus(acct, true), "missing_information");
});

check("requested but not active is pending", () => {
  assert.equal(recipientStatus(withBank("pending"), false), "pending");
});

check("active capability without a payout method is pending, not ready", () => {
  assert.equal(recipientStatus(withBank("active"), false), "pending");
});

check("active capability with a payout method is ready", () => {
  assert.equal(recipientStatus(withBank("active"), true), "ready");
});

check("rejected capability is rejected", () => {
  assert.equal(recipientStatus(withBank("rejected"), true), "rejected");
});

check("unknown capability status never maps to ready", () => {
  assert.equal(recipientStatus(withBank("something_new"), true), "pending");
});

check("destination keeps bank name, last 4 and currency only", () => {
  const d = destinationOf({ bank_account: { bank_name: "Banco de Reservas", last4: "6789" }, currency: "dop" });
  assert.deepEqual(d, { bankName: "Banco de Reservas", last4: "6789", currency: "DOP" });
});

check("destination drops anything that is not a 4-digit last4 or 3-letter currency", () => {
  const d = destinationOf({ bank_account: { last4: "12345678" }, currency: "DOPX" });
  assert.deepEqual(d, { bankName: null, last4: null, currency: null });
});

check("no payout method gives an empty destination", () => {
  assert.deepEqual(destinationOf(undefined), { bankName: null, last4: null, currency: null });
});

console.log("payout-recipient tests passed");
