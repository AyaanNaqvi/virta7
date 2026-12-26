import { useCallback, useEffect, useState } from 'react';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { useAuth } from '../../contexts/AuthContext';
import { apiFetch } from '../../lib/api';

interface Report {
  id: string;
  reply: string;
  message: string;
  createdAt: string;
}

// AI replies that children reported. Which child it was is not shown.
export function ReportedReplies() {
  const { token } = useAuth();
  const [reports, setReports] = useState<Report[]>([]);
  const [failed, setFailed] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const data = await apiFetch<{ reports: Report[] }>('/reports', { token });
      setReports(data.reports);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, [token]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  async function handleDone(id: string) {
    try {
      await apiFetch(`/reports/${id}`, { method: 'DELETE', token });
    } catch {
      // Refreshing below shows whether it is still there.
    }
    refresh();
  }

  return (
    <div className="mt-8">
      <h2 className="mb-3 text-lg font-bold text-text">Reported chat replies</h2>
      {failed && (
        <p role="alert" className="text-alert">
          Could not load the reports.
        </p>
      )}
      {!failed && reports.length === 0 && <Card className="text-center text-text-muted">No reports.</Card>}
      <div className="flex flex-col gap-3">
        {reports.map((report) => (
          <Card key={report.id} className="flex flex-col gap-2">
            <p className="text-sm text-text-muted">{new Date(report.createdAt).toLocaleString()}</p>
            {report.message && (
              <p className="break-words text-text">
                <span className="font-semibold">Child:</span> {report.message}
              </p>
            )}
            <p className="break-words text-text">
              <span className="font-semibold">AI:</span> {report.reply}
            </p>
            <Button variant="ghost" onClick={() => handleDone(report.id)}>
              Checked, remove
            </Button>
          </Card>
        ))}
      </div>
    </div>
  );
}
