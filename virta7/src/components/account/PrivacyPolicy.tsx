import { useEffect, useState } from 'react';
import { ChevronLeft } from 'lucide-react';
import { Card } from '../ui/Card';
import { useLanguage } from '../../contexts/LanguageContext';
import { apiFetch } from '../../lib/api';

interface Policy {
  title: string;
  updated: string;
  sections: { heading: string; text: string[] }[];
}

// The text comes from the server, so the app and the public web page always match.
export function PrivacyPolicy({ onBack }: { onBack: () => void }) {
  const { t } = useLanguage();
  const [policy, setPolicy] = useState<Policy | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    apiFetch<{ policy: Policy }>('/privacy-policy')
      .then((data) => setPolicy(data.policy))
      .catch(() => setFailed(true));
  }, []);

  return (
    <Card>
      <button
        type="button"
        onClick={onBack}
        className="mb-2 flex min-h-11 items-center gap-1 rounded-xl text-sm font-semibold text-primary"
      >
        <ChevronLeft className="h-4 w-4" aria-hidden="true" />
        {t('privacy_back')}
      </button>
      <h1 className="mb-2 text-2xl font-bold text-text">{policy?.title ?? t('privacy_link')}</h1>
      {failed && (
        <p role="alert" className="text-alert">
          {t('privacy_error')}
        </p>
      )}
      {policy && (
        <div lang="en">
          <p className="text-sm text-text-muted">{policy.updated}</p>
          {policy.sections.map((section) => (
            <section key={section.heading} className="mt-5">
              <h2 className="mb-1 text-lg font-bold text-text">{section.heading}</h2>
              {section.text.map((paragraph) => (
                <p key={paragraph} className="mb-2 break-words text-text">
                  {paragraph}
                </p>
              ))}
            </section>
          ))}
        </div>
      )}
    </Card>
  );
}

// Opens the policy on top of a form, so nothing already typed is lost.
export function PrivacyPolicyButton() {
  const { t } = useLanguage();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex min-h-11 items-center font-semibold text-primary underline"
      >
        {t('privacy_link')}
      </button>
      {open && (
        <div role="dialog" aria-modal="true" aria-label={t('privacy_link')} className="fixed inset-0 z-50 overflow-y-auto bg-black/50">
          <div className="mx-auto w-full max-w-md px-5 py-6">
            <PrivacyPolicy onBack={() => setOpen(false)} />
          </div>
        </div>
      )}
    </>
  );
}
