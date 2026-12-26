import type { CapacitorConfig } from "@capacitor/cli";

/**
 * Listavy iOS shell. A thin native wrapper over https://listavy.com (WKWebView). The web app is the product.
 *
 * Navigation (Capacitor iOS): hosts listed in server.allowNavigation stay inside the webview.
 * Other http(s) links open in the system browser. tel:, mailto: and wa.me links go to their system apps.
 * Stripe checkout hosts stay in the webview so the payment flow completes inside the app.
 *
 * Universal links: NOT configured yet. The apple-app-site-association file waits for the Apple Team ID
 * (post-enrollment). When added, it goes in public/.well-known/ and the associated domain goes in ios/App
 * entitlements. No other config changes.
 *
 * ios-shell/www is a placeholder. The app loads server.url; the offline page shows only when the site cannot be reached.
 */
const config: CapacitorConfig = {
  appId: "com.listavy.app",
  appName: "Listavy",
  webDir: "ios-shell/www",
  server: {
    url: "https://listavy.com",
    cleartext: false,
    allowNavigation: [
      "listavy.com",
      "*.listavy.com",
      "*.stripe.com",
      "js.stripe.com",
      "checkout.stripe.com",
      "hooks.stripe.com",
    ],
  },
  ios: {
    scheme: "Listavy",
    contentInset: "automatic",
    backgroundColor: "#0B132B",
  },
  plugins: {
    SplashScreen: { backgroundColor: "#0B132B" },
  },
};

export default config;
