import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { useAuth } from '../../contexts/AuthContext';
import { apiFetch, ApiError } from '../../lib/api';
import { googleSignInAvailable } from '../../lib/googleSignIn';
import { GoogleButton } from '../auth/GoogleButton';

// Privacy policy link and account deletion, shown under the tutor and admin dashboards.
export function AccountFooter() {
  const navigate = useNavigate();
  const { user, token, logout } = useAuth();
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [deleting, setDeleting] = useState(false);
  // People who only use Google have no password, so they confirm with Google.
  const usesGoogle = user?.hasPassword === false && googleSignInAvailable;

  function close() {
    setOpen(false);
    setPassword('');
    setError('');
  }

  async function handleDelete(proof: { password: string } | { idToken: string }) {
    setError('');
    setDeleting(true);
    try {
      await apiFetch('/auth/me', { method: 'DELETE', token, body: proof });
      logout();
      navigate('/login', { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not delete the account. Please try again.');
      setDeleting(false);
    }
  }

  return (
    <Card className="mt-8 flex flex-col items-center gap-2 text-center">
      <Link to="/privacy" className="flex min-h-11 items-center font-semibold text-primary underline">
        Privacy policy
      </Link>
      {!open ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="min-h-11 rounded-xl px-4 font-semibold text-alert"
        >
          Delete my account
        </button>
      ) : (
        <div className="flex w-full flex-col gap-3 text-left">
          <p className="font-bold text-text">Delete your account?</p>
          <p className="text-text">
            {user?.role === 'tutor'
              ? 'This deletes your account and every child you added, with their timetables, tasks, rewards, stars and diaries. This cannot be undone.'
              : 'This deletes your account. Missions stay in the app. This cannot be undone.'}
          </p>
          {usesGoogle ? (
            <>
              <p className="text-text">To confirm, choose your Google account. Your account is deleted straight away.</p>
              <GoogleButton
                disabled={deleting}
                onToken={(idToken) => handleDelete({ idToken })}
                onError={() => setError('Google sign-in did not work. Please try again.')}
              />
            </>
          ) : (
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Your password"
            aria-label="Your password"
            autoComplete="current-password"
            className="min-h-11 w-full rounded-xl border border-border bg-surface px-3 text-text"
          />
          )}
          {error && (
            <p role="alert" className="text-alert">
              {error}
            </p>
          )}
          <div className="flex gap-3">
            <Button variant="ghost" className="flex-1" onClick={close} disabled={deleting}>
              Cancel
            </Button>
            {!usesGoogle && (
              <Button
                variant="alert"
                className="flex-1"
                onClick={() => handleDelete({ password })}
                disabled={deleting || !password}
              >
                Delete
              </Button>
            )}
          </div>
        </div>
      )}
    </Card>
  );
}
