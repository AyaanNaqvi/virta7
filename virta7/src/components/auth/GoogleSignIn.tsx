import { useState } from 'react';
import { Button } from '../ui/Button';
import { useAuth } from '../../contexts/AuthContext';
import { useLanguage } from '../../contexts/LanguageContext';
import { ApiError } from '../../lib/api';
import { getGoogleIdToken } from '../../lib/googleSignIn';

// Google's own logo colours, as its branding rules require.
function GoogleLogo() {
  return (
    <svg viewBox="0 0 48 48" className="h-5 w-5" aria-hidden="true">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  );
}

interface GoogleSignInProps {
  inputClass: string;
  disabled: boolean;
  onError: (message: string) => void;
}

export function GoogleSignIn({ inputClass, disabled, onError }: GoogleSignInProps) {
  const { googleLogin, connectGoogle } = useAuth();
  const { t } = useLanguage();
  const [busy, setBusy] = useState(false);
  // Set when the Google email already has an account here, which must be
  // confirmed with its password before the two are connected.
  const [linking, setLinking] = useState<{ idToken: string; email: string } | null>(null);
  const [password, setPassword] = useState('');

  function stopLinking() {
    setLinking(null);
    setPassword('');
  }

  function showError(err: unknown) {
    if (err instanceof ApiError && err.code === 'google_not_allowed') onError(t('login_googleAdmin'));
    else if (err instanceof ApiError && (err.code === 'wrong_password' || err.status === 429)) onError(err.message);
    else {
      stopLinking();
      onError(t('login_googleError'));
    }
  }

  async function handleGoogle() {
    onError('');
    setBusy(true);
    let idToken: string | null = null;
    try {
      idToken = await getGoogleIdToken();
      if (idToken) await googleLogin(idToken);
    } catch (err) {
      if (idToken && err instanceof ApiError && err.code === 'google_link_required') {
        setLinking({ idToken, email: err.email ?? '' });
      } else {
        showError(err);
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleConnect() {
    if (!linking) return;
    onError('');
    setBusy(true);
    try {
      await connectGoogle(linking.idToken, password);
    } catch (err) {
      showError(err);
    } finally {
      setBusy(false);
    }
  }

  if (linking) {
    return (
      <div className="flex flex-col gap-3 rounded-3xl bg-surface p-4">
        <p className="font-semibold text-text">{t('login_googleLink', { email: linking.email })}</p>
        <input
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder={t('login_password')}
          aria-label={t('login_password')}
          autoComplete="current-password"
          autoFocus
          className={inputClass}
        />
        <div className="flex gap-3">
          <Button variant="ghost" className="flex-1" onClick={stopLinking} disabled={busy}>
            {t('virtago_cancel')}
          </Button>
          <Button className="flex-1" onClick={handleConnect} disabled={busy || !password}>
            {t('login_googleConnect')}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={handleGoogle}
      disabled={disabled || busy}
      className="flex min-h-14 w-full items-center justify-center gap-3 rounded-2xl border border-[#747775] bg-white px-6 text-lg font-semibold text-[#1f1f1f] active:bg-slate-100 disabled:opacity-50"
    >
      <GoogleLogo />
      {t('login_google')}
    </button>
  );
}
