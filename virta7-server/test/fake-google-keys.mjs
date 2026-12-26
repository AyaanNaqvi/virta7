// Loaded into the test server only (with node --import). Swaps Google's public
// signing keys for a test key, so the real checking code runs without internet.
import { OAuth2Client } from 'google-auth-library';

const certs = { 'test-key': process.env.TEST_GOOGLE_PUBLIC_KEY };
OAuth2Client.prototype.getFederatedSignonCertsAsync = async () => ({ certs, format: 'PEM' });
