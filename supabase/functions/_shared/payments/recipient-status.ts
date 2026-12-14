// Maps a Stripe recipient Account (v2) to Listavy's status. Pure TypeScript: no I/O, testable under Node.
// Field names follow the Global Payouts docs (requirements.entries, configuration.recipient.capabilities).
// Capability status values are read as strings. An unknown value maps to "pending", never to "ready".

export type RecipientStatus = "missing_information" | "pending" | "ready" | "rejected";

export type RecipientAccountLike = {
  requirements?: { entries?: { impact?: { restricts_capabilities?: string[] } }[] } | null;
  configuration?: {
    recipient?: { capabilities?: { bank_accounts?: Record<string, { status?: string } | undefined> } | null } | null;
  } | null;
};

export function recipientStatus(account: RecipientAccountLike, hasPayoutMethod: boolean): RecipientStatus {
  const recipient = account.configuration?.recipient;
  if (!recipient) return "missing_information";

  const entries = account.requirements?.entries ?? [];
  const blocking = entries.some((e) => (e.impact?.restricts_capabilities ?? []).length > 0);
  if (blocking) return "missing_information";

  const bank = Object.values(recipient.capabilities?.bank_accounts ?? {});
  if (bank.some((c) => c?.status === "rejected")) return "rejected";
  if (bank.some((c) => c?.status === "active") && hasPayoutMethod) return "ready";
  return "pending";
}

export type DestinationSummary = { bankName: string | null; last4: string | null; currency: string | null };

/**
 * Display-only summary of a payout method: bank name, last 4 digits, currency. Never the full number.
 * Field names are read defensively. Missing values stay null.
 */
export function destinationOf(method: Record<string, unknown> | undefined): DestinationSummary {
  if (!method) return { bankName: null, last4: null, currency: null };
  const bank = ((method.bank_account as Record<string, unknown> | undefined) ?? method) as Record<string, unknown>;
  const name = typeof bank.bank_name === "string" ? bank.bank_name : null;
  const last4Raw = typeof bank.last4 === "string" ? bank.last4 : null;
  const last4 = last4Raw && /^[0-9]{4}$/.test(last4Raw) ? last4Raw : null;
  const curRaw = typeof method.currency === "string" ? method.currency : typeof bank.currency === "string" ? bank.currency : null;
  const currency = curRaw && /^[a-zA-Z]{3}$/.test(curRaw) ? curRaw.toUpperCase() : null;
  return { bankName: name, last4, currency };
}
