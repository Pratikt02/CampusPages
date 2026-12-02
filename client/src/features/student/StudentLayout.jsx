import { useEffect, useRef, useState } from 'react';
import { Link, Outlet } from 'react-router-dom';
import { LogOut } from 'lucide-react';
import { BrandLogo } from '../../components/BrandLogo.jsx';
import { ThemeToggle } from '../../components/ThemeToggle.jsx';
import { studyApi } from '../../api/study.js';
import { useAuth } from '../auth/AuthProvider.jsx';

export function BrowserReminderScheduler() {
  const { user } = useAuth();
  const [error, setError] = useState('');
  const [dueReminders, setDueReminders] = useState([]);
  const dismissedReminders = useRef(new Set());
  const announcedReminders = useRef(new Set());
  useEffect(() => {
    if (!user) {
      setDueReminders([]);
      setError('');
      dismissedReminders.current.clear();
      announcedReminders.current.clear();
      return undefined;
    }
    let active = true;
    let checking = false;
    announcedReminders.current.clear();
    const check = async () => {
      if (checking) return;
      checking = true;
      try {
        let items;
        try {
          ({ items } = await studyApi.reminders());
        } catch (error) {
          // Network interruptions are retried on the next interval/focus. They
          // are not evidence of a reminder delivery failure, especially when
          // the user has no reminders scheduled.
          if (active && error?.status !== 0) {
            setError(`Could not check reminders: ${error instanceof Error ? error.message : String(error)}`);
          }
          return;
        }
        if (!active) return;
        const due = items.filter((reminder) => new Date(reminder.dueAt) <= new Date());
        setDueReminders(due.filter((reminder) => !dismissedReminders.current.has(reminder.id)));
        setError('');
        if (typeof window.Notification !== 'function' || window.Notification.permission !== 'granted') return;
        for (const reminder of items) {
          if (!active) return;
          if (new Date(reminder.dueAt) > new Date() || reminder.notifiedAt) continue;
          let notification;
          try {
            if (!announcedReminders.current.has(reminder.id)) {
              notification = new window.Notification(reminder.title, {
                body: reminder.document ? `Time to study ${reminder.document.title}.` : 'Your study reminder is due.',
                tag: `campuspages-reminder-${reminder.id}`,
              });
              announcedReminders.current.add(reminder.id);
              notification.onclick = () => {
                window.focus();
                if (reminder.document) window.location.assign(`/app/documents/${encodeURIComponent(reminder.document.id)}`);
              };
            }
            const result = await studyApi.markReminderDelivered(reminder.id);
            if (!result.delivered) {
              notification?.close();
              announcedReminders.current.delete(reminder.id);
            }
          } catch (deliveryError) {
            if (active) {
              const detail = deliveryError instanceof Error ? deliveryError.message : String(deliveryError);
              setError(`A due reminder could not be recorded as delivered: ${detail}`);
            }
          }
        }
      } finally {
        checking = false;
      }
    };
    const interval = window.setInterval(check, 30_000);
    window.addEventListener('focus', check);
    window.addEventListener('campuspages:reminders-changed', check);
    check();
    return () => {
      active = false;
      window.clearInterval(interval);
      window.removeEventListener('focus', check);
      window.removeEventListener('campuspages:reminders-changed', check);
    };
  }, [user?.id]);

  return (
    <>
      {dueReminders.length > 0 && <div className="browser-reminder-alerts" aria-live="polite">
        {dueReminders.map((reminder) => <section key={reminder.id} className="browser-reminder-alert" role="status">
          <strong>Study reminder due</strong>
          <span>{reminder.title}</span>
          <div>
            {reminder.document && <Link to={`/app/documents/${reminder.document.id}`}>Open resource</Link>}
            <Link to="/app/reminders">View reminders</Link>
            <button type="button" className="btn btn-small" onClick={() => {
              dismissedReminders.current.add(reminder.id);
              setDueReminders((current) => current.filter((item) => item.id !== reminder.id));
            }}>Dismiss</button>
          </div>
        </section>)}
      </div>}
      {error && <p className="reminder-check-error" role="status">{error} <Link to="/app/reminders">Open reminders</Link></p>}
    </>
  );
}

export default function StudentLayout() {
  const { user, logout } = useAuth();
  return (
    <>
      <a className="skip" href="#main">Skip to content</a>
      <header className="nav"><div className="container nav-inner">
        <BrandLogo />
        <nav aria-label="Student" className="student-nav"><Link to="/app">Library</Link><Link to="/app/notes">Notes Library</Link><Link to="/app/study-lists">Study lists</Link><Link to="/app/reminders">Reminders</Link><Link to="/subjects">Subjects</Link><Link to="/profile">Profile</Link>{user?.role === 'admin' && <Link to="/admin">Admin</Link>}</nav>
        <div className="nav-actions"><ThemeToggle /><button type="button" className="btn btn-danger" onClick={logout} aria-label="Sign out"><LogOut size={18} aria-hidden="true" /><span className="btn-label">Sign out</span></button></div>
      </div></header>
      <main id="main" className="container section student-shell"><Outlet /></main>
    </>
  );
}
