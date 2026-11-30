import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { BookmarkPlus, BookOpen, Check, ListPlus, Trash2 } from 'lucide-react';
import { docsApi } from '../../api/documents.js';
import { studyApi } from '../../api/study.js';
import { EmptyState, ErrorState, LoadingSkeleton } from '../../components/StateViews.jsx';
import { useAsync } from '../../hooks/useAsync.js';

export default function StudyListsPage() {
  const lists = useAsync((signal) => studyApi.lists(signal), []);
  const [selectedId, setSelectedId] = useState('');
  const [newName, setNewName] = useState('');
  const [renameValue, setRenameValue] = useState('');
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState('');
  const selected = lists.data?.items.find((list) => list.id === selectedId);

  useEffect(() => {
    const timer = setTimeout(() => setQuery(search.trim()), 250);
    return () => clearTimeout(timer);
  }, [search]);
  useEffect(() => {
    if (!selectedId && lists.data?.items.length) setSelectedId(lists.data.items[0].id);
  }, [selectedId, lists.data]);
  useEffect(() => {
    setRenameValue(selected?.name ?? '');
  }, [selected?.id, selected?.name]);
  const results = useAsync((signal) => query
    ? docsApi.list({ q: query, limit: '8' }, signal)
    : Promise.resolve({ items: [] }), [query]);

  const createList = async (event) => {
    event.preventDefault();
    setError(''); setStatus('');
    try {
      const { item } = await studyApi.createList(newName);
      setNewName('');
      setSelectedId(item.id);
      setStatus(`Created “${item.name}”.`);
      lists.reload();
    } catch (e) { setError(e.message); }
  };
  const renameList = async (event) => {
    event.preventDefault();
    if (!selected) return;
    setError(''); setStatus('');
    try {
      const { item } = await studyApi.renameList(selected.id, renameValue);
      setStatus(`Renamed to “${item.name}”.`);
      lists.reload();
    } catch (e) { setError(e.message); }
  };
  const deleteList = async () => {
    if (!selected || !window.confirm(`Delete “${selected.name}” and its saved resources?`)) return;
    setError(''); setStatus('');
    try {
      await studyApi.deleteList(selected.id);
      setSelectedId('');
      setStatus(`Deleted “${selected.name}”.`);
      lists.reload();
    } catch (e) { setError(e.message); }
  };
  const addDocument = async (doc) => {
    if (!selected) return;
    setBusy(doc.id); setError(''); setStatus('');
    try {
      const result = await studyApi.addToList(selected.id, doc.id);
      setStatus(result.added ? `Added “${doc.title}” to “${selected.name}”.` : 'That resource is already in this list.');
      lists.reload();
    } catch (e) { setError(e.message); }
    finally { setBusy(''); }
  };
  const removeDocument = async (doc) => {
    if (!selected) return;
    setBusy(doc.id); setError(''); setStatus('');
    try {
      await studyApi.removeFromList(selected.id, doc.id);
      setStatus(`Removed “${doc.title}” from “${selected.name}”.`);
      lists.reload();
    } catch (e) { setError(e.message); }
    finally { setBusy(''); }
  };
  const addedIds = new Set((selected?.documents ?? []).map((doc) => doc.id));

  return (
    <div className="page-shell study-tools-page">
      <header className="dashboard-hero">
        <div>
          <span className="eyebrow"><BookOpen size={15} aria-hidden="true" /> Your study space</span>
          <h1>Study lists</h1>
          <p className="muted">Group published resources into personal lists for revision, projects, or exams.</p>
        </div>
      </header>

      <section className="card study-tools-panel" aria-labelledby="create-list-heading">
        <h2 id="create-list-heading">Create a list</h2>
        <form className="study-inline-form" onSubmit={createList}>
          <label className="field"><span>List name</span><input value={newName} maxLength={60} onChange={(event) => setNewName(event.target.value)} placeholder="e.g. Midterm revision" required /></label>
          <button type="submit" className="btn btn-primary" disabled={!newName.trim()}><ListPlus size={17} aria-hidden="true" /> Create list</button>
        </form>
      </section>

      {lists.loading && !lists.data && <LoadingSkeleton rows={2} />}
      {lists.error && <ErrorState message={lists.error.message} onRetry={lists.reload} />}
      {error && <p className="study-tool-error" role="alert">{error}</p>}
      {status && <p className="study-tool-status" role="status">{status}</p>}

      {lists.data && !lists.data.items.length && <EmptyState title="No study lists yet.">Create a list above, then search for resources to add.</EmptyState>}
      {!!lists.data?.items.length && <div className="study-lists-layout">
        <nav className="card study-list-picker" aria-label="Your study lists">
          <h2>Your lists</h2>
          {lists.data.items.map((list) => <button key={list.id} type="button" className={list.id === selectedId ? 'is-selected' : ''}
            aria-pressed={list.id === selectedId} onClick={() => setSelectedId(list.id)}>
            <span>{list.name}</span><small>{list.documents.length}</small>
          </button>)}
        </nav>
        {selected && <section className="card study-tools-panel study-list-detail" aria-labelledby="selected-list-heading">
          <div className="study-list-title-row">
            <div><span className="eyebrow">Personal collection</span><h2 id="selected-list-heading">{selected.name}</h2></div>
            <button type="button" className="btn icon-btn study-delete-button" aria-label={`Delete ${selected.name}`} title="Delete list" onClick={deleteList}><Trash2 size={18} aria-hidden="true" /></button>
          </div>
          <form className="study-inline-form study-rename-form" onSubmit={renameList}>
            <label className="field"><span>Rename list</span><input value={renameValue} maxLength={60} onChange={(event) => setRenameValue(event.target.value)} required /></label>
            <button type="submit" className="btn" disabled={!renameValue.trim() || renameValue.trim() === selected.name}>Rename</button>
          </form>
          <div className="study-list-documents">
            <h3>Saved resources ({selected.documents.length})</h3>
            {!selected.documents.length && <p className="muted">Nothing saved yet. Search for a resource below.</p>}
            <ul>
              {selected.documents.map((doc) => <li key={doc.id} className="study-list-resource">
                <span><Link to={`/app/documents/${doc.id}`}>{doc.title}</Link><small>{[doc.subject?.name, doc.fileType.toUpperCase()].filter(Boolean).join(' · ')}</small></span>
                <button type="button" className="btn btn-small" disabled={busy === doc.id} onClick={() => removeDocument(doc)}>Remove</button>
              </li>)}
            </ul>
          </div>
          <div className="study-list-search">
            <h3>Add resources</h3>
            <label className="field"><span>Search published resources</span><input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search title, subject, or topic" /></label>
            {results.loading && query && <p role="status">Searching resources…</p>}
            {results.error && <ErrorState message={results.error.message} onRetry={results.reload} />}
            {query && results.data && !results.data.items.length && <p className="muted">No matching resources found.</p>}
            {!!results.data?.items.length && <ul>
              {results.data.items.map((doc) => {
                const added = addedIds.has(doc.id);
                return <li key={doc.id} className="study-list-resource">
                  <span><Link to={`/app/documents/${doc.id}`}>{doc.title}</Link><small>{[doc.subject?.name, doc.fileType.toUpperCase()].filter(Boolean).join(' · ')}</small></span>
                  <button type="button" className={`btn btn-small${added ? ' btn-secondary' : ' btn-primary'}`} disabled={added || busy === doc.id}
                    onClick={() => addDocument(doc)}>{added ? <><Check size={15} aria-hidden="true" /> Saved</> : <><BookmarkPlus size={15} aria-hidden="true" /> Add</>}</button>
                </li>;
              })}
            </ul>}
          </div>
        </section>}
      </div>}
    </div>
  );
}
