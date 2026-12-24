"use client";

import { useRef, useState, type FormEvent } from "react";
import { reviewerLoginFallback, sendEmailLoginCode, verifyEmailLoginCode } from "@/lib/data/auth";
import { es } from "@/lib/i18n/es";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";
import { recordLegalAcceptance } from "@/lib/data/legal";
import { AcceptLegal } from "@/components/AcceptLegal";
import { TURNSTILE_SITE_KEY, TurnstileField } from "@/components/TurnstileField";

type Step = "email" | "code";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
// Auth email codes are 8 digits today. Accept 6 to 10 so a future length change does not lock users out.
const CODE_RE = /^\d{6,10}$/;

/**
 * Sign-in by email code. Works only for an email already verified on an account.
 * No account is created here, and legal acceptance is not asked: this path never signs up.
 */
export function EmailLoginForm({ next }: { next: string }) {
  const [step, setStep] = useState<Step>("email");
  const [email, setEmail] = useState("");
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [accepted, setAccepted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Ref, not state: a second submit in the same tick must see the lock at once.
  const inFlight = useRef(false);
  // Set once the code is verified, so a retry after a failed acceptance write skips verification.
  const verified = useRef(false);
  // Turnstile: one token per send. Each send consumes it, so the widget resets after every attempt.
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const [captchaResetKey, setCaptchaResetKey] = useState(0);

  async function onSendCode(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (inFlight.current) return;
    setError(null);
    const normalized = email.trim().toLowerCase();
    if (!EMAIL_RE.test(normalized)) {
      setError(es.login.emailInvalid);
      return;
    }
    if (!accepted) {
      setError(es.legal.acceptRequired);
      return;
    }
    if (TURNSTILE_SITE_KEY && !captchaToken) {
      setError(es.login.captchaFailed);
      return;
    }
    const token = captchaToken;
    setCaptchaToken(null);
    setCaptchaResetKey((k) => k + 1);
    inFlight.current = true;
    setBusy(true);
    try {
      const result = await sendEmailLoginCode(createSupabaseBrowserClient(), normalized, token ?? undefined);
      if (result === "no_account") {
        setError(es.login.emailNoAccount);
        return;
      }
      setSentTo(normalized);
      setCode("");
      setStep("code");
    } catch (err) {
      const message = err instanceof Error ? err.message : "";
      setError(/captcha/i.test(message) ? es.login.captchaFailed : es.login.sendFailed);
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  async function onVerify(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (inFlight.current) return;
    setError(null);
    if (!CODE_RE.test(code)) {
      setError(es.login.emailInvalidCode);
      return;
    }
    if (!sentTo) return;
    inFlight.current = true;
    setBusy(true);
    // Guard: if the page has not left after 10 s, release the form instead of hanging.
    const guard = window.setTimeout(() => {
      inFlight.current = false;
      setError(verified.current ? es.login.acceptanceFailed : es.login.verifyFailed);
      setBusy(false);
    }, 10000);
    try {
      const supabase = createSupabaseBrowserClient();
      if (!verified.current) {
        try {
          await verifyEmailLoginCode(supabase, sentTo, code);
        } catch (otpError) {
          // Play reviewer fallback: one server-side account, one call. Any other failure shows the normal error.
          if (!(await reviewerLoginFallback(supabase, sentTo, code))) throw otpError;
        }
        verified.current = true;
      }
      // Recorded before leaving, same as the phone form.
      await recordLegalAcceptance(supabase, ["terms", "privacy"]);
      // Full load, so the server reads the new session cookie.
      window.location.assign(next);
    } catch {
      window.clearTimeout(guard);
      inFlight.current = false;
      setError(verified.current ? es.login.acceptanceFailed : es.login.verifyFailed);
      setBusy(false);
    }
  }

  if (step === "code") {
    return (
      <form className="stack" onSubmit={onVerify}>
        <h1>{es.login.emailTitle}</h1>
        <p className="lead">
          {es.login.emailSentTo} {sentTo}
        </p>
        <label className="field">
          <span>{es.login.emailCodeLabel}</span>
          <input aria-invalid={error ? true : undefined} aria-describedby={error ? "emailloginform-error-1" : undefined}
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9]{6,10}"
            maxLength={10}
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
            required
          />
        </label>
        <p className="muted">{es.login.emailCodeHint}</p>
        {error && <p id="emailloginform-error-1" className="error" role="alert">{error}</p>}
        <button className="button" type="submit" disabled={busy || !CODE_RE.test(code)}>
          {busy ? es.login.verifying : es.login.verify}
        </button>
        <button
          className="button secondary"
          type="button"
          onClick={() => {
            setStep("email");
            setError(null);
            setCode("");
          }}
        >
          {es.login.changeEmail}
        </button>
      </form>
    );
  }

  return (
    <form className="stack" onSubmit={onSendCode}>
      <h1>{es.login.emailTitle}</h1>
      <label className="field">
        <span>{es.login.emailLabel}</span>
        <input aria-invalid={error ? true : undefined} aria-describedby={error ? "emailloginform-error-2" : undefined}
          type="email"
          inputMode="email"
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
        />
      </label>
      <p className="muted">{es.login.emailLoginHint}</p>
      <AcceptLegal kind="client" checked={accepted} onChange={setAccepted} />
      {error && <p id="emailloginform-error-2" className="error" role="alert">{error}</p>}
      <TurnstileField
        onToken={setCaptchaToken}
        onFailure={() => {
          setCaptchaToken(null);
          setCaptchaResetKey((k) => k + 1);
          setError(es.login.captchaFailed);
        }}
        resetKey={captchaResetKey}
      />
      <button className="button" type="submit" disabled={busy || !email.trim() || (!!TURNSTILE_SITE_KEY && !captchaToken)}>
        {busy ? es.login.sending : es.login.emailSendCode}
      </button>
    </form>
  );
}
