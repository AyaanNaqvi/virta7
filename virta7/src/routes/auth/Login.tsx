import { useEffect, useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { Languages, UserCog, ArrowLeft, ShieldCheck } from 'lucide-react';
import { PageContainer } from '../../components/layout/PageContainer';
import { Button } from '../../components/ui/Button';
import { GoogleSignIn } from '../../components/auth/GoogleSignIn';
import { useAuth, roleHome } from '../../contexts/AuthContext';
import { useLanguage } from '../../contexts/LanguageContext';
import { LOCALES, type LocaleCode } from '../../i18n/locales';
import { ApiError } from '../../lib/api';
import { googleSignInAvailable } from '../../lib/googleSignIn';
import virtinho from '../../assets/virtinho.jpg';
import virtinha from '../../assets/virtinha.jpg';

type Mode = 'grownup' | 'child';

export function Login() {
  const navigate = useNavigate();
  const { login, childLogin, user } = useAuth();
  const { t, locale, setLocale } = useLanguage();
  const [mode, setMode] = useState<Mode>('child');

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showAdminCode, setShowAdminCode] = useState(false);
  const [adminCode, setAdminCode] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const [loginCode, setLoginCode] = useState('');
  const [pin, setPin] = useState('');

  useEffect(() => {
    if (user) navigate(roleHome(user.role), { replace: true });
  }, [user, navigate]);

  async function handleGrownupLogin() {
    setError('');
    setLoading(true);
    try {
      await login(email, password, showAdminCode ? adminCode.trim() : undefined);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('login_error'));
    } finally {
      setLoading(false);
    }
  }

  async function handleChildLogin() {
    setError('');
    setLoading(true);
    try {
      await childLogin(loginCode, pin);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('login_error'));
    } finally {
      setLoading(false);
    }
  }

  const inputClass =
    'min-h-14 w-full rounded-2xl border-2 border-border bg-surface px-4 text-lg font-semibold text-text placeholder:text-text-muted';
  const isChild = mode === 'child';

  function switchMode(next: Mode) {
    setMode(next);
    setError('');
  }

  return (
    <PageContainer>
      <div className="mb-6 flex items-center justify-between">
        <label className="flex items-center gap-1 rounded-full bg-white px-3 shadow-sm">
          <Languages className="h-4 w-4 text-slate-500" aria-hidden="true" />
          <span className="sr-only">{t('profile_language')}</span>
          <select
            value={locale}
            onChange={(e) => setLocale(e.target.value as LocaleCode)}
            aria-label={t('profile_language')}
            className="min-h-11 bg-transparent text-sm font-semibold text-slate-800"
          >
            {LOCALES.map((l) => (
              <option key={l.code} value={l.code}>
                {l.label}
              </option>
            ))}
          </select>
        </label>

        {/* Kids are the default; grown-ups reach their own login from this
            bubble, and it flips back to the child login again. */}
        <button
          type="button"
          onClick={() => switchMode(isChild ? 'grownup' : 'child')}
          className="flex min-h-11 items-center gap-2 rounded-full bg-white px-4 text-sm font-bold text-slate-800 shadow-sm active:bg-slate-100"
        >
          {isChild ? (
            <UserCog className="h-4 w-4 text-primary" aria-hidden="true" />
          ) : (
            <ArrowLeft className="h-4 w-4 text-primary" aria-hidden="true" />
          )}
          {isChild ? t('login_tutorAdmin') : t('login_childsCode')}
        </button>
      </div>

      <div className="mb-6 flex flex-col items-center text-center">
        <div className="mb-4 flex items-end gap-3">
          <img
            src={virtinho}
            alt=""
            aria-hidden="true"
            className="h-24 w-auto select-none rounded-3xl object-cover"
            draggable={false}
          />
          <img
            src={virtinha}
            alt=""
            aria-hidden="true"
            className="h-24 w-auto select-none rounded-3xl object-cover"
            draggable={false}
          />
        </div>
        <h1 className="text-3xl font-extrabold text-white drop-shadow">
          {isChild ? t('login_welcomeBack') : t('login_tutorAdmin')}
        </h1>
        {isChild && <p className="mt-2 text-white/90 drop-shadow">{t('login_enterCode')}</p>}
      </div>

      {error && (
        <p role="alert" className="mb-4 rounded-2xl bg-surface px-4 py-2 text-center font-semibold text-alert">
          {error}
        </p>
      )}

      {isChild ? (
        <div className="flex flex-col gap-3">
          <input
            type="text"
            value={loginCode}
            onChange={(e) => setLoginCode(e.target.value.toUpperCase())}
            placeholder={t('login_loginCode')}
            aria-label={t('login_loginCode')}
            autoCapitalize="characters"
            autoComplete="off"
            className={inputClass}
          />
          <input
            type="password"
            inputMode="numeric"
            value={pin}
            onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
            placeholder={t('login_pin')}
            aria-label={t('login_pin')}
            className={inputClass}
          />
          <Button
            size="lg"
            fullWidth
            className="mt-3"
            onClick={handleChildLogin}
            disabled={loading || loginCode.length < 4 || pin.length < 4}
          >
            {t('login_enter')}
          </Button>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder={t('login_email')}
            aria-label={t('login_email')}
            autoComplete="email"
            className={inputClass}
          />
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder={t('login_password')}
            aria-label={t('login_password')}
            autoComplete="current-password"
            className={inputClass}
          />
          {showAdminCode && (
            <input
              type="password"
              value={adminCode}
              onChange={(e) => setAdminCode(e.target.value)}
              placeholder={t('register_adminCode')}
              aria-label={t('register_adminCode')}
              autoComplete="off"
              autoFocus
              className={inputClass}
            />
          )}
          <Button
            size="lg"
            fullWidth
            className="mt-3"
            onClick={handleGrownupLogin}
            disabled={loading || !email || !password}
          >
            {t('login_logIn')}
          </Button>
          {googleSignInAvailable && (
            <GoogleSignIn inputClass={inputClass} disabled={loading} onError={setError} />
          )}
          <button
            type="button"
            onClick={() => {
              setShowAdminCode((v) => !v);
              setAdminCode('');
            }}
            aria-expanded={showAdminCode}
            className="mx-auto mt-1 flex min-h-11 items-center gap-2 rounded-full bg-white/15 px-4 text-sm font-bold text-white active:bg-white/25"
          >
            <ShieldCheck className="h-4 w-4" aria-hidden="true" />
            {t('login_imAdmin')}
          </button>
          <p className="text-center text-white drop-shadow">
            {t('login_noAccount')}{' '}
            <Link to="/register" className="font-bold text-white underline">
              {t('login_register')}
            </Link>
          </p>
        </div>
      )}

      <p className="mt-6 text-center">
        <Link to="/privacy" className="inline-flex min-h-11 items-center font-semibold text-white underline drop-shadow">
          {t('privacy_link')}
        </Link>
      </p>
    </PageContainer>
  );
}
