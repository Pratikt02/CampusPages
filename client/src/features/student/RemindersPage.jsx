import { useState } from 'react';
import { Bell, BellOff, Check, Clock3, Trash2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import { studyApi } from '../../api/study.js';
import { EmptyState, ErrorState, LoadingSkeleton } from '../../components/StateViews.jsx';
import { useAsync } from '../../hooks/useAsync.js';

const notificationPermission = () => {
  if (!('Notification' in window)) return 'unsupported';
  return window.Notification.permission;
};
const localDateTime = (date) => {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
};
const dueLabel = (dueAt) => {
  const due = new Date(dueAt);
  if (due <= new Date()) return 'Due now';
  return due.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
};

export default function RemindersPage() {
  const reminders = useAsync((signal) => studyApi.reminders(signal), []);
  const [permission, setPermission] = useState(notificationPermission);
  const [title, setTitle] = useState('');
  const [dueAt, setDueAt] = useState('');
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState('');
  const requestPermission = async () => {
    setError(''); setStatus('');
    if (!('Notification' in window)) {
      setPermission('unsupported');
      setError('This browser does not support desktop notifications. Your reminders remain saved here.');
      return;
    }
    try {
      const result = await window.Notification.requestPermission();
      setPermission(result);
      window.dispatchEvent(new Event('campuspages:reminders-changed'));
      setStatus(result === 'granted' ? 'Browser notifications are enabled.' : 'Notifications were not enabled. You can still view reminders here.');
    } catch {
      setError('The browser could not request notification permission. Check your browser settings.');
    }
  };
  const createReminder = async (event) => {
    event.preventDefault();
    setError(''); setStatus('');
    try {
      const due = new Date(dueAt);
      if (!Number.isFinite(+due) || +due <= Date.now()) throw new Error('Choose a future date and time.');
      const { item } = await studyApi.createReminder({ title, dueAt: due.toISOString() });
      setTitle('');
      setDueAt('');
      setStatus(`Reminder set for ${dueLabel(item.dueAt)}.`);
      reminders.reload();
      window.dispatchEvent(new Event('campuspages:reminders-changed'));
    } catch (e) { setError(e.message); }
  };
  const completeReminder = async (reminder) => {
    setBusy(reminder.id); setError(''); setStatus('');
    try {
      await studyApi.completeReminder(reminder.id);
      setStatus(`Completed “${reminder.title}”.`);
      reminders.reload();
    } catch (e) { setError(e.message); }
    finally { setBusy(''); }
  };
  const deleteReminder = async (reminder) => {
    setBusy(reminder.id); setError(''); setStatus('');
    try {
      await studyApi.deleteReminder(reminder.id);
      setStatus(`Deleted “${reminder.title}”.`);
      reminders.reload();
    } catch (e) { setError(e.message); }
    finally { setBusy(''); }
  };

  return (
    <div className="page-shell study-tools-page">
      <header className="dashboard-hero">
        <div>
          <span className="eyebrow"><Clock3 size={15} aria-hidden="true" /> Plan a study session</span>
          <h1>Study reminders</h1>
          <p className="muted">Schedule a reminder and get a browser notification while you are signed in with CampusPages open.</p>
        </div>
      </header>

      <section className="card study-tools-panel reminder-permission" aria-labelledby="notification-settings-heading">
        <div>
          <h2 id="notification-settings-heading">Browser notifications</h2>
          <p className="muted">
            {permission === 'granted' ? 'Notifications are enabled. Stay signed in and keep a CampusPages tab open to receive reminders.'
              : permission === 'denied' ? 'Notifications are blocked by your browser. Change site permissions to enable them; reminders remain saved in your account.'
                : permission === 'unsupported' ? 'This browser does not support notifications. Reminders remain saved in your account.'
                  : 'Allow browser notifications to be alerted when a study reminder is due.'}
          </p>
        </div>
        {permission !== 'granted' && permission !== 'unsupported' && <button type="button" className="btn btn-primary" onClick={requestPermission}><Bell size={17} aria-hidden="true" /> Enable notifications</button>}
        {permission === 'granted' && <span className="reminder-enabled"><Bell size={17} aria-hidden="true" /> Enabled</span>}
        {permission === 'unsupported' && <BellOff size={20} aria-hidden="true" />}
      </section>

      <section className="card study-tools-panel" aria-labelledby="new-reminder-heading">
        <h2 id="new-reminder-heading">Schedule a reminder</h2>
        <form className="study-inline-form reminder-form" onSubmit={createReminder}>
          <label className="field"><span>What should you study?</span><input value={title} maxLength={120} onChange={(event) => setTitle(event.target.value)} placeholder="e.g. Review process scheduling" required /></label>
          <label className="field"><span>Date and time</span><input type="datetime-local" value={dueAt} min={localDateTime(new Date(Date.now() + 60_000))} onChange={(event) => setDueAt(event.target.value)} required /></label>
          <button type="submit" className="btn btn-primary" disabled={!title.trim() || !dueAt}><Clock3 size={17} aria-hidden="true" /> Set reminder</button>
        </form>
      </section>

      {error && <p className="study-tool-error" role="alert">{error}</p>}
      {status && <p className="study-tool-status" role="status">{status}</p>}
      {reminders.loading && !reminders.data && <LoadingSkeleton rows={2} />}
      {reminders.error && <ErrorState message={reminders.error.message} onRetry={reminders.reload} />}
      {reminders.data && !reminders.data.items.length && <EmptyState title="No upcoming reminders.">Create one above to plan your next study session.</EmptyState>}
      {!!reminders.data?.items.length && <section className="card study-tools-panel" aria-labelledby="upcoming-reminders-heading">
        <h2 id="upcoming-reminders-heading">Upcoming and due ({reminders.data.items.length})</h2>
        <ul className="reminder-list">
          {reminders.data.items.map((reminder) => <li key={reminder.id} className="reminder-item">
            <div className="reminder-copy">
              <strong>{reminder.title}</strong>
              <span><Clock3 size={14} aria-hidden="true" /> {dueLabel(reminder.dueAt)}{reminder.notifiedAt ? ' · Browser notification attempted' : ''}</span>
              {reminder.document && <Link to={`/app/documents/${reminder.document.id}`}>Open {reminder.document.title}</Link>}
            </div>
            <div className="reminder-actions">
              <button type="button" className="btn btn-small btn-primary" disabled={busy === reminder.id} onClick={() => completeReminder(reminder)}><Check size={15} aria-hidden="true" /> Complete</button>
              <button type="button" className="btn btn-small" aria-label={`Delete reminder: ${reminder.title}`} disabled={busy === reminder.id} onClick={() => deleteReminder(reminder)}><Trash2 size={15} aria-hidden="true" /> Delete</button>
            </div>
          </li>)}
        </ul>
      </section>}
    </div>
  );
}
