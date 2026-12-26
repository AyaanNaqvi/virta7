import { useState } from 'react';
import { Button } from '../ui/Button';
import { useAuth } from '../../contexts/AuthContext';
import { useLanguage } from '../../contexts/LanguageContext';
import { ApiError } from '../../lib/api';
import { PrivacyPolicyButton } from '../account/PrivacyPolicy';
import { GoogleButton } from './GoogleButton';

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
  // Set for a new person, who must agree before an account is made.
  const [joining, setJoining] = useState<{ idToken: string; email: string } | null>(null);
  const [agreed, setAgreed] = useState(false);

  function goBack() {
    setLinking(null);
    setPassword('');
    setJoining(null);
    setAgreed(false);
  }

  function showError(err: unknown) {
    if (err instanceof ApiError && err.code === 'google_not_allowed') onError(t('login_googleAdmin'));
    else if (err instanceof ApiError && (err.code === 'wrong_password' || err.status === 429)) onError(err.message);
    else {
      goBack();
      onError(t('login_googleError'));
    }
  }

  async function handleToken(idToken: string) {
    onError('');
    setBusy(true);
    try {
      await googleLogin(idToken);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'google_link_required') {
        setLinking({ idToken, email: err.email ?? '' });
      } else if (err instanceof ApiError && err.code === 'google_agree_required') {
        setJoining({ idToken, email: err.email ?? '' });
      } else {
        showError(err);
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleJoin() {
    if (!joining) return;
    onError('');
    setBusy(true);
    try {
      await googleLogin(joining.idToken, agreed);
    } catch (err) {
      showError(err);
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

  if (joining) {
    return (
      <div className="flex flex-col gap-3 rounded-3xl bg-surface p-4">
        <p className="break-words font-semibold text-text">{joining.email}</p>
        <label className="flex items-start gap-3 text-text">
          <input
            type="checkbox"
            checked={agreed}
            onChange={(e) => setAgreed(e.target.checked)}
            className="mt-1 h-5 w-5 shrink-0"
          />
          <span>{t('register_agree')}</span>
        </label>
        <PrivacyPolicyButton />
        <div className="flex gap-3">
          <Button variant="ghost" className="flex-1" onClick={goBack} disabled={busy}>
            {t('virtago_cancel')}
          </Button>
          <Button className="flex-1" onClick={handleJoin} disabled={busy || !agreed}>
            {t('register_createAccount')}
          </Button>
        </div>
      </div>
    );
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
          <Button variant="ghost" className="flex-1" onClick={goBack} disabled={busy}>
            {t('virtago_cancel')}
          </Button>
          <Button className="flex-1" onClick={handleConnect} disabled={busy || !password}>
            {t('login_googleConnect')}
          </Button>
        </div>
      </div>
    );
  }

  return <GoogleButton disabled={disabled || busy} onToken={handleToken} onError={() => onError(t('login_googleError'))} />;
}
