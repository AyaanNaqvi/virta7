import { Capacitor } from '@capacitor/core';

// The "Web application" client ID from Google Cloud Console. The website gets it from
// its host's settings; the Android app from .env.android.
// It is public, not a secret. While it's empty the Google button stays hidden.
const CLIENT_ID = import.meta.env.VITE_GOOGLE_CLIENT_ID?.trim();

const platform = Capacitor.getPlatform();
export const googleSignInAvailable = Boolean(CLIENT_ID) && (platform === 'android' || platform === 'web');
export const googleUsesWebButton = platform === 'web';

// The parts of Google's website sign-in script that we use.
interface GoogleWeb {
  initialize(options: { client_id: string; callback: (reply: { credential: string }) => void }): void;
  renderButton(parent: HTMLElement, options: Record<string, string | number>): void;
  disableAutoSelect(): void;
}
const googleWeb = () => (window as { google?: { accounts?: { id?: GoogleWeb } } }).google?.accounts?.id;

let webReady: Promise<GoogleWeb> | null = null;
let onWebToken: ((idToken: string) => void) | null = null;

// Loaded only when the grown-ups' login is opened, so children's devices never contact it.
function loadGoogleWeb(): Promise<GoogleWeb> {
  webReady ??= new Promise<GoogleWeb>((resolve, reject) => {
    const script = document.createElement('script');
    const fail = () => {
      script.remove();
      webReady = null; // let the next visit try again
      reject(new Error('Google sign-in did not load'));
    };
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.onerror = fail;
    script.onload = () => {
      const google = googleWeb();
      if (!google) return fail();
      google.initialize({ client_id: CLIENT_ID!, callback: ({ credential }) => onWebToken?.(credential) });
      resolve(google);
    };
    document.head.append(script);
  });
  return webReady;
}

// Draws Google's button inside `parent`. Returns a function that removes it.
export function showGoogleWebButton(
  parent: HTMLElement,
  { locale, onToken, onError }: { locale: string; onToken: (idToken: string) => void; onError: () => void }
): () => void {
  let removed = false;
  onWebToken = onToken;
  loadGoogleWeb().then(
    (google) => {
      if (removed) return;
      google.renderButton(parent, {
        type: 'standard',
        theme: 'outline',
        size: 'large',
        shape: 'pill',
        text: 'continue_with',
        locale: locale.replace('-', '_'),
        width: Math.max(200, Math.min(400, parent.clientWidth)),
      });
    },
    () => {
      if (!removed) onError();
    }
  );
  return () => {
    removed = true;
    if (onWebToken === onToken) onWebToken = null;
    parent.replaceChildren();
  };
}

let ready: Promise<void> | null = null;

// Loaded only when needed, so it doesn't slow down opening the app for children.
async function withPlugin() {
  const plugin = await import('@capgo/capacitor-social-login');
  ready ??= plugin.SocialLogin.initialize({
    google: {
      webClientId: CLIENT_ID,
      // We only need to know who is signing in, not access to their Google data.
      skipAuthOnlyAuthorizationAfterSignIn: true,
    },
  });
  try {
    await ready;
  } catch (err) {
    ready = null; // let the next tap try again
    throw err;
  }
  return plugin;
}

// Opens Google's account picker. Resolves with the ID token for our server to
// check, or null if the person closed the picker.
export async function getGoogleIdToken(): Promise<string | null> {
  const { SocialLogin } = await withPlugin();
  try {
    const { result } = await SocialLogin.login({ provider: 'google', options: { style: 'standard' } });
    if (result.responseType !== 'online' || !result.idToken) throw new Error('Google returned no ID token');
    return result.idToken;
  } catch (err) {
    if ((err as { code?: string } | null)?.code === 'USER_CANCELLED') return null;
    throw err;
  }
}

// Forgets the chosen Google account on this device, so the next person on a
// shared phone isn't offered it automatically.
export async function forgetGoogleAccount(): Promise<void> {
  if (!googleSignInAvailable) return;
  if (googleUsesWebButton) {
    googleWeb()?.disableAutoSelect();
    return;
  }
  try {
    const { SocialLogin } = await withPlugin();
    await SocialLogin.logout({ provider: 'google' });
  } catch {
    // Not signed in with Google, or unavailable; logging out of the app still works.
  }
}
