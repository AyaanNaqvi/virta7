import { Capacitor } from '@capacitor/core';

// The "Web application" client ID from Google Cloud Console (see .env.android).
// It is public, not a secret. While it's empty the Google button stays hidden.
const CLIENT_ID = import.meta.env.VITE_GOOGLE_CLIENT_ID?.trim();

export const googleSignInAvailable = Boolean(CLIENT_ID) && Capacitor.getPlatform() === 'android';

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
  try {
    const { SocialLogin } = await withPlugin();
    await SocialLogin.logout({ provider: 'google' });
  } catch {
    // Not signed in with Google, or unavailable; logging out of the app still works.
  }
}
