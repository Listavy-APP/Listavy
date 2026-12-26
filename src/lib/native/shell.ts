/**
 * Native shell helpers (iOS, and later Android). Not imported by any page yet: browsers never load this module.
 * Each helper does nothing outside the Capacitor shell. Push token storage waits for the APNs key (post-enrollment).
 */
import { Capacitor } from "@capacitor/core";
import { App } from "@capacitor/app";
import { Camera, CameraResultType, CameraSource } from "@capacitor/camera";
import { PushNotifications, type Token } from "@capacitor/push-notifications";
import { Share } from "@capacitor/share";
import { deepLinkTarget } from "@/lib/domain/native-links";

export const isNativeShell = (): boolean => Capacitor.isNativePlatform();

/** Asks for permission and registers for push. Calls onToken with the device token. Storage is not wired yet. */
export async function registerPush(onToken: (token: string) => void): Promise<boolean> {
  if (!isNativeShell()) return false;
  const perm = await PushNotifications.requestPermissions();
  if (perm.receive !== "granted") return false;
  await PushNotifications.addListener("registration", (t: Token) => onToken(t.value));
  await PushNotifications.register();
  return true;
}

/** Verification or job-photo capture. Returns a web path for display, or null when cancelled. */
export async function capturePhoto(): Promise<string | null> {
  if (!isNativeShell()) return null;
  try {
    const photo = await Camera.getPhoto({ quality: 85, allowEditing: false, resultType: CameraResultType.Uri, source: CameraSource.Camera });
    return photo.webPath ?? null;
  } catch {
    return null;
  }
}

export async function shareListing(title: string, url: string): Promise<void> {
  if (!isNativeShell()) return;
  await Share.share({ title, url, dialogTitle: title });
}

/** Opens a listavy.com link that arrives from outside the app inside the webview. Other links are refused. */
export async function onDeepLink(navigate: (path: string) => void): Promise<void> {
  if (!isNativeShell()) return;
  await App.addListener("appUrlOpen", ({ url }) => {
    const path = deepLinkTarget(url);
    if (path) navigate(path);
  });
}
