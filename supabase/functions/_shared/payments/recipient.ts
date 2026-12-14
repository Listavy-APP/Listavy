// Stripe calls for Global Payouts recipients. Test-mode guard is the caller's job (see payout-recipient).
// v2 APIs take JSON bodies and a Stripe-Version header.
// 2026-10-28.endive is the first version with configuration.recipient.capabilities.bank_accounts (Stripe changelog,
// "Adds support for Global Payouts capabilities in the Accounts v2 API"). 2026-09-30.preview predates it, so the
// bank capability was not understood and the AccountLink was refused in test mode.

const API = "https://api.stripe.com";
export const STRIPE_V2_VERSION = "2026-10-28.endive";

// Bank account capability for cross-border recipients (not US, not UK, not Eurozone). Docs: "Local (cross-border)",
// configuration.recipient.capabilities.bank_accounts.local. DO is not listed by name: the first test call confirms it.
export const RECIPIENT_BANK_CAPABILITY = "local";

export type StripeRecipientConfig = { secretKey: string; fetch?: typeof fetch };

export class StripeV2Error extends Error {
  constructor(message: string, readonly status: number, readonly code: string | null) {
    super(message);
  }
}

async function v2(cfg: StripeRecipientConfig, method: "GET" | "POST", path: string, opts: {
  body?: unknown;
  stripeAccount?: string;
  idempotencyKey?: string;
} = {}) {
  const doFetch = cfg.fetch ?? fetch;
  const headers: Record<string, string> = {
    Authorization: "Bearer " + cfg.secretKey,
    "Stripe-Version": STRIPE_V2_VERSION,
  };
  if (opts.body !== undefined) headers["Content-Type"] = "application/json";
  if (opts.stripeAccount) headers["Stripe-Context"] = opts.stripeAccount;
  if (opts.idempotencyKey) headers["Idempotency-Key"] = opts.idempotencyKey;
  const res = await doFetch(API + path, {
    method,
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new StripeV2Error(data?.error?.message ?? "Error de Stripe.", res.status, data?.error?.code ?? null);
  }
  return data;
}

/** Creates a DO recipient Account. Email and country only, plus the bank capability to request. */
export async function createRecipient(cfg: StripeRecipientConfig, input: {
  email: string;
  displayName: string;
  idempotencyKey: string;
}): Promise<string> {
  const created = await v2(cfg, "POST", "/v2/core/accounts", {
    idempotencyKey: input.idempotencyKey,
    body: {
      contact_email: input.email,
      display_name: input.displayName,
      identity: { country: "DO", entity_type: "individual" },
      configuration: {
        recipient: {
          capabilities: { bank_accounts: { [RECIPIENT_BANK_CAPABILITY]: { requested: true } } },
        },
      },
    },
  });
  return created.id as string;
}

/** Single-use hosted collection link. Expires in 5 minutes. Created only when the pro is about to be redirected. */
export async function createAccountLink(cfg: StripeRecipientConfig, input: {
  accountId: string;
  returnUrl: string;
  refreshUrl: string;
}): Promise<{ url: string; expiresAt: string | null }> {
  const link = await v2(cfg, "POST", "/v2/core/account_links", {
    body: {
      account: input.accountId,
      use_case: {
        type: "account_onboarding",
        account_onboarding: { return_url: input.returnUrl, refresh_url: input.refreshUrl },
      },
    },
  });
  return { url: link.url as string, expiresAt: (link.expires_at as string | null) ?? null };
}

/** Retrieves the recipient with the fields needed for status. */
export async function retrieveRecipient(cfg: StripeRecipientConfig, accountId: string): Promise<Record<string, unknown>> {
  return v2(cfg, "GET", `/v2/core/accounts/${encodeURIComponent(accountId)}?include=requirements&include=configuration.recipient&include=identity`);
}

/** Lists the recipient's payout methods. Stripe-Context must be the recipient's Account id. */
export async function listPayoutMethods(cfg: StripeRecipientConfig, accountId: string): Promise<Record<string, unknown>[]> {
  const listed = await v2(cfg, "GET", "/v2/money_management/payout_methods", { stripeAccount: accountId });
  return (listed.data ?? []) as Record<string, unknown>[];
}
