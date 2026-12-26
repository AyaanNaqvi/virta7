import { OAuth2Client } from 'google-auth-library';
import { GOOGLE_CLIENT_IDS } from './config.js';

const client = new OAuth2Client();

export const googleEnabled = GOOGLE_CLIENT_IDS.length > 0;

export class GoogleUnavailableError extends Error {}

// Checks a Google ID token and returns who it belongs to, or null if it can't be
// trusted. The library checks the signature, issuer, expiry and that the token
// was made for one of our own client IDs.
export async function readGoogleAccount(idToken) {
  if (typeof idToken !== 'string' || idToken.length > 8192) return null;
  try {
    await client.getFederatedSignonCertsAsync(); // cached by the library
  } catch (err) {
    throw new GoogleUnavailableError(err.message);
  }
  let payload;
  try {
    const ticket = await client.verifyIdToken({ idToken, audience: GOOGLE_CLIENT_IDS });
    payload = ticket.getPayload();
  } catch {
    return null;
  }
  if (!payload?.sub || !payload.email || payload.email_verified !== true) return null;
  return { sub: payload.sub, email: payload.email, name: payload.name || payload.email.split('@')[0] };
}
