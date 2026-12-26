import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Trash2 } from 'lucide-react';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { Toggle } from '../ui/Toggle';
import { PrivacyPolicyButton } from './PrivacyPolicy';
import { useAuth } from '../../contexts/AuthContext';
import { apiFetch, ApiError } from '../../lib/api';
import type { BackendChild } from '../../types/backend';

// The adult's permission, asked before a child is added (and once for older children).
export function ConsentChoices({
  agreed,
  onAgreedChange,
  chat,
  onChatChange,
}: {
  agreed: boolean;
  onAgreedChange: (value: boolean) => void;
  chat: boolean;
  onChatChange: (value: boolean) => void;
}) {
  return (
    <div className="flex flex-col gap-3 rounded-2xl bg-surface-alt p-4 text-text">
      <label className="flex items-start gap-3">
        <input
          type="checkbox"
          checked={agreed}
          onChange={(e) => onAgreedChange(e.target.checked)}
          className="mt-1 h-5 w-5 shrink-0"
        />
        <span>
          I am this child's parent or legal guardian, or I have their permission. I agree that Virta Go may store the
          child's name, timetable, tasks, rewards, stars and diary.
        </span>
      </label>
      <label className="flex items-start gap-3">
        <input
          type="checkbox"
          checked={chat}
          onChange={(e) => onChatChange(e.target.checked)}
          className="mt-1 h-5 w-5 shrink-0"
        />
        <span>
          Optional: allow the AI chat. The child's messages are sent to Anthropic, an AI company, to write replies. If
          the child uses the microphone, the device's speech service turns their speech into text.
        </span>
      </label>
      <PrivacyPolicyButton />
    </div>
  );
}

export function ChildPermissions({ child, onChanged }: { child: BackendChild; onChanged: (child: BackendChild) => void }) {
  const navigate = useNavigate();
  const { token } = useAuth();
  const [agreed, setAgreed] = useState(false);
  const [chat, setChat] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function save(body: { consent?: boolean; chat: boolean }) {
    setError('');
    setBusy(true);
    try {
      const data = await apiFetch<{ child: BackendChild }>(`/children/${child.id}/consent`, {
        method: 'PUT',
        token,
        body,
      });
      onChanged(data.child);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not save. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete() {
    setError('');
    setBusy(true);
    try {
      await apiFetch(`/children/${child.id}`, { method: 'DELETE', token });
      navigate('/tutor/dashboard', { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not delete. Please try again.');
      setBusy(false);
    }
  }

  return (
    <>
      <h2 className="mb-3 mt-8 text-lg font-bold text-text">Permissions and data</h2>
      <Card className="flex flex-col gap-4">
        {child.consent ? (
          <Toggle
            checked={child.consent.chat}
            onChange={(value) => !busy && save({ chat: value })}
            label="AI chat"
            description="Messages are sent to Anthropic, an AI company, to write replies."
          />
        ) : (
          <>
            <p className="font-semibold text-text">
              We need your permission for this child. The AI chat stays off until you agree. Everything else keeps
              working.
            </p>
            <ConsentChoices agreed={agreed} onAgreedChange={setAgreed} chat={chat} onChatChange={setChat} />
            <Button onClick={() => save({ consent: true, chat })} disabled={busy || !agreed}>
              Save permission
            </Button>
          </>
        )}

        {error && (
          <p role="alert" className="text-alert">
            {error}
          </p>
        )}

        {!confirmingDelete ? (
          <Button
            variant="ghost"
            icon={<Trash2 className="h-4 w-4 text-alert" aria-hidden="true" />}
            onClick={() => setConfirmingDelete(true)}
          >
            Delete this child
          </Button>
        ) : (
          <div className="flex flex-col gap-3">
            <p className="text-text">
              Delete {child.name}? This removes their login, timetable, tasks, rewards, stars and diary. This cannot be
              undone.
            </p>
            <div className="flex gap-3">
              <Button variant="ghost" className="flex-1" onClick={() => setConfirmingDelete(false)} disabled={busy}>
                Cancel
              </Button>
              <Button variant="alert" className="flex-1" onClick={handleDelete} disabled={busy}>
                Delete
              </Button>
            </div>
          </div>
        )}
      </Card>
    </>
  );
}
