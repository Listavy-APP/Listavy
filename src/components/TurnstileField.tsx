"use client";

import { useEffect, useRef } from "react";

/**
 * Cloudflare Turnstile, managed mode. The site key is public and comes from NEXT_PUBLIC_TURNSTILE_SITE_KEY.
 * The secret key lives only in the Supabase dashboard. When the key is unset, nothing renders and no token exists.
 */
export const TURNSTILE_SITE_KEY = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY || "";

const SCRIPT_SRC = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

type TurnstileApi = {
  render: (el: HTMLElement, opts: Record<string, unknown>) => string;
  reset: (id: string) => void;
  remove: (id: string) => void;
};

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

let scriptPromise: Promise<void> | null = null;

function loadScript(): Promise<void> {
  if (window.turnstile) return Promise.resolve();
  if (!scriptPromise) {
    scriptPromise = new Promise<void>((resolve, reject) => {
      const script = document.createElement("script");
      script.src = SCRIPT_SRC;
      script.async = true;
      script.onload = () => resolve();
      script.onerror = () => {
        scriptPromise = null;
        reject(new Error("turnstile script failed"));
      };
      document.head.appendChild(script);
    });
  }
  return scriptPromise;
}

type Props = {
  /** Called with a fresh token, or null when the token is cleared. */
  onToken: (token: string | null) => void;
  /** Called on expiry, timeout, challenge error, or script load failure. The parent shows the message. */
  onFailure: () => void;
  /** Bump to reset the widget and request a new token (each token works once). */
  resetKey: number;
};

export function TurnstileField({ onToken, onFailure, resetKey }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const widgetId = useRef<string | null>(null);
  const handlers = useRef({ onToken, onFailure });
  handlers.current = { onToken, onFailure };

  useEffect(() => {
    if (!TURNSTILE_SITE_KEY) return;
    let cancelled = false;
    loadScript()
      .then(() => {
        if (cancelled || !container.current || !window.turnstile) return;
        widgetId.current = window.turnstile.render(container.current, {
          sitekey: TURNSTILE_SITE_KEY,
          size: "flexible",
          theme: "light",
          callback: (token: string) => handlers.current.onToken(token),
          "expired-callback": () => {
            handlers.current.onToken(null);
            handlers.current.onFailure();
          },
          "timeout-callback": () => {
            handlers.current.onToken(null);
            handlers.current.onFailure();
          },
          "error-callback": () => {
            handlers.current.onToken(null);
            handlers.current.onFailure();
          },
        });
      })
      .catch(() => {
        if (!cancelled) handlers.current.onFailure();
      });
    return () => {
      cancelled = true;
      if (widgetId.current && window.turnstile) window.turnstile.remove(widgetId.current);
      widgetId.current = null;
    };
  }, []);

  useEffect(() => {
    if (resetKey === 0) return;
    if (widgetId.current && window.turnstile) window.turnstile.reset(widgetId.current);
  }, [resetKey]);

  if (!TURNSTILE_SITE_KEY) return null;
  return <div ref={container} className="turnstile-field" />;
}
