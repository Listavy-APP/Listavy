import type { SupabaseClient } from "@supabase/supabase-js";
import { flushSessionCookies } from "@/lib/supabase/browser";

/**
 * Phone sign-in with a one-time code delivered over SMS (Twilio Verify).
 * Requires the Twilio Verify provider enabled in Supabase Auth (see README).
 * WhatsApp delivery is deferred until the Meta sender is approved.
 * Phone numbers must be E.164, for example +18095551234.
 */

const E164 = /^\+[1-9]\d{7,14}$/;

export function normalizePhone(input: string): string | null {
  const compact = input.replace(/[\s()-]/g, "");
  return E164.test(compact) ? compact : null;
}

/**
 * Sends the login code by WhatsApp (Twilio Verify, sender "Listavy").
 * If WhatsApp cannot deliver (for example, the number has no WhatsApp), retries once by SMS
 * so the user is not locked out. If the SMS attempt also fails, its error is thrown.
 */
/**
 * Captcha for the send. `token` goes to the WhatsApp attempt. Each Turnstile token verifies once,
 * so the SMS retry needs its own token: `nextToken` must return a fresh one, or throw.
 * Throwing means no SMS is sent. Callers map an error that mentions "captcha" to the captcha message.
 */
export type SendCaptcha = { token: string; nextToken: () => Promise<string> };

export async function sendWhatsAppCode(supabase: SupabaseClient, phone: string, captcha?: SendCaptcha): Promise<void> {
  const whatsapp = await supabase.auth.signInWithOtp({
    phone,
    options: { channel: "whatsapp", ...(captcha ? { captchaToken: captcha.token } : {}) },
  });
  if (!whatsapp.error) return;

  const smsToken = captcha ? await captcha.nextToken() : undefined;
  const sms = await supabase.auth.signInWithOtp({
    phone,
    options: { channel: "sms", ...(smsToken ? { captchaToken: smsToken } : {}) },
  });
  if (sms.error) throw sms.error;
}

export async function verifyWhatsAppCode(
  supabase: SupabaseClient,
  phone: string,
  token: string,
): Promise<void> {
  const { error } = await supabase.auth.verifyOtp({ phone, token, type: "sms" });
  if (error) throw error;
  await flushSessionCookies();
}

/**
 * Email sign-in: a one-time code to an email that is already verified on an account.
 * shouldCreateUser is false, so an unknown email never creates an account.
 * Returns "no_account" when no account has this email. Any other failure is thrown.
 */
export async function sendEmailLoginCode(
  supabase: SupabaseClient,
  email: string,
  captchaToken?: string,
): Promise<"sent" | "no_account"> {
  const { error } = await supabase.auth.signInWithOtp({
    email,
    options: { shouldCreateUser: false, ...(captchaToken ? { captchaToken } : {}) },
  });
  if (!error) return "sent";
  if (/signups? not allowed|user not found|not found/i.test(error.message)) return "no_account";
  throw error;
}

export async function verifyEmailLoginCode(supabase: SupabaseClient, email: string, token: string): Promise<void> {
  const { error } = await supabase.auth.verifyOtp({ email, token, type: "email" });
  await flushSessionCookies();
  if (error) throw error;
}

/**
 * Play reviewer fallback, used only after the normal email code check fails. The server accepts one
 * account and one fixed code; every other request gets an error and the caller shows the normal failure.
 * Returns true only when a session was set.
 */
export async function reviewerLoginFallback(supabase: SupabaseClient, email: string, code: string): Promise<boolean> {
  const { data, error } = await supabase.functions.invoke("reviewer-login", { body: { email, code } });
  if (error || !data?.access_token || !data?.refresh_token) return false;
  const { error: setError } = await supabase.auth.setSession({
    access_token: data.access_token,
    refresh_token: data.refresh_token,
  });
  await flushSessionCookies();
  return !setError;
}

export async function signOut(supabase: SupabaseClient): Promise<void> {
  await supabase.auth.signOut();
  await flushSessionCookies();
}
