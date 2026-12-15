import { useEffect, useRef, useState } from 'react';
import { certificateQuery, downloadExport, getJSON } from './api';
import CertificateDetail from './CertificateDetail';

const COLUMNS = [
  { key: 'serial', label: 'Serial number', defaultDir: 'asc', sortable: true },
  { key: 'learner', label: 'Learner', defaultDir: 'asc', sortable: true },
  { key: 'course', label: 'Course', defaultDir: 'asc', sortable: true },
  { key: 'issued', label: 'Issued (tenant local)', defaultDir: 'desc', sortable: true },
  { key: 'status', label: 'Status', sortable: false },
];

export default function CertificatesPanel({ actor, refreshKey, onCertificateChanged }) {
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState('issued');
  const [dir, setDir] = useState('desc');
  const [page, setPage] = useState(1);
  const [reloadToken, setReloadToken] = useState(0);
  const [state, setState] = useState({ status: 'loading', data: null, error: null });
  const [exportState, setExportState] = useState({ status: 'idle', rows: 0, elapsedMs: 0, error: null });
  const [selectedId, setSelectedId] = useState(null);
  const latestRequest = useRef(0);

  // Debounce typing so each keystroke does not fire a request.
  useEffect(() => {
    const timer = setTimeout(() => {
      setSearch(searchInput.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    const controller = new AbortController();
    const requestId = latestRequest.current + 1;
    latestRequest.current = requestId;
    setState((prev) => ({ ...prev, status: 'loading', error: null }));
    getJSON(`/certificates?${certificateQuery({ search, sort, dir, page })}`, {
      token: actor.token,
      signal: controller.signal,
    })
      .then((data) => {
        if (latestRequest.current !== requestId) return;
        setState({ status: 'ready', data, error: null });
      })
      .catch((err) => {
        if (err.name === 'AbortError' || latestRequest.current !== requestId) return;
        setState({ status: 'error', data: null, error: err.message });
      });
    return () => controller.abort();
  }, [actor.token, search, sort, dir, page, refreshKey, reloadToken]);

  const toggleSort = (column) => {
    if (!column.sortable) return;
    if (sort === column.key) {
      setDir(dir === 'asc' ? 'desc' : 'asc');
    } else {
      setSort(column.key);
      setDir(column.defaultDir);
    }
    setPage(1);
  };

  const runExport = async () => {
    setExportState({ status: 'working', rows: 0, elapsedMs: 0, error: null });
    try {
      const result = await downloadExport({ token: actor.token, search, sort, dir });
      setExportState({ status: 'done', ...result, error: null });
    } catch (err) {
      setExportState({ status: 'error', rows: 0, elapsedMs: 0, error: err.message });
    }
  };

  const data = state.data;
  const total = data ? data.total : 0;
  const totalPages = data ? data.totalPages : 1;
  const showEmpty = state.status === 'ready' && data && data.items.length === 0;
  const rows = state.status === 'ready' && data ? data.items : [];

  return (
    <section className="panel" aria-labelledby="list-title">
      <div className="panel-head">
        <h2 id="list-title">Certificates</h2>
        <span className="muted small">{total.toLocaleString()} matching</span>
      </div>

      <div className="toolbar">
        <div className="search-wrap">
          <input
            type="text"
            role="searchbox"
            aria-label="Search by learner name or serial number"
            placeholder="Search learner name or serial number…"
            value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
          />
          {searchInput && (
            <button type="button" className="clear-search" onClick={() => setSearchInput('')} aria-label="Clear search">
              ×
            </button>
          )}
        </div>

        <div className="export-wrap">
          <button
            type="button"
            className="btn"
            onClick={runExport}
            disabled={exportState.status === 'working'}
            title="Exports the current search and sort order"
          >
            {exportState.status === 'working' ? 'Exporting…' : 'Export CSV'}
          </button>
          {exportState.status === 'working' && (
            <span className="muted small" role="status">Streaming rows…</span>
          )}
          {exportState.status === 'done' && (
            <span className="muted small" role="status">
              {exportState.rows.toLocaleString()} rows · {(exportState.elapsedMs / 1000).toFixed(1)}s
            </span>
          )}
          {exportState.status === 'error' && (
            <span className="error-inline small" role="alert">Export failed: {exportState.error}</span>
          )}
        </div>
      </div>

      <div className="table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              {COLUMNS.map((column) => (
                <th
                  key={column.key}
                  className={column.sortable ? 'sortable' : undefined}
                  aria-sort={sort === column.key ? (dir === 'asc' ? 'ascending' : 'descending') : 'none'}
                  onClick={() => toggleSort(column)}
                >
                  {column.label}
                  {column.sortable && sort === column.key && (
                    <span className="sort-arrow" aria-hidden="true">{dir === 'asc' ? '↑' : '↓'}</span>
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {state.status === 'loading' && (
              <tr>
                <td colSpan={COLUMNS.length} className="state-cell">
                  <span className="spinner" aria-hidden="true" /> Loading certificates…
                </td>
              </tr>
            )}

            {state.status === 'error' && (
              <tr>
                <td colSpan={COLUMNS.length} className="state-cell">
                  <div className="state state-error" role="alert">
                    <strong>Could not load certificates.</strong>
                    <span>{state.error}</span>
                    <button type="button" className="btn btn-ghost" onClick={() => setReloadToken((t) => t + 1)}>
                      Retry
                    </button>
                  </div>
                </td>
              </tr>
            )}

            {showEmpty && (
              <tr>
                <td colSpan={COLUMNS.length} className="state-cell">
                  <div className="state">
                    <strong>No certificates found.</strong>
                    <span>
                      {search
                        ? `Nothing matches “${search}”. Try a different learner name or serial number.`
                        : 'Nothing has been issued in this tenant yet.'}
                    </span>
                  </div>
                </td>
              </tr>
            )}

            {rows.map((certificate) => (
              <tr
                key={certificate.id}
                className="row"
                tabIndex={0}
                onClick={() => setSelectedId(certificate.id)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    setSelectedId(certificate.id);
                  }
                }}
              >
                <td><code>{certificate.serial}</code></td>
                <td>
                  <div className="learner-name">{certificate.learner.name}</div>
                  <div className="muted small">{certificate.learner.email}</div>
                </td>
                <td>{certificate.course.title}</td>
                <td className="num">
                  {certificate.issuedDate}
                  <div className="muted small">{certificate.issuedAtLocal.slice(11, 16)} local</div>
                </td>
                <td>
                  <span className={`pill pill-${certificate.status}`}>{certificate.status}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="pager">
        <button
          type="button"
          className="btn btn-ghost"
          onClick={() => setPage((p) => Math.max(1, p - 1))}
          disabled={!data || page <= 1 || state.status === 'loading'}
        >
          Previous
        </button>
        <span className="muted small">
          Page {data ? data.page : page} of {totalPages} · {total.toLocaleString()} rows · sorted by{' '}
          {COLUMNS.find((c) => c.key === sort)?.label || sort} {dir === 'asc' ? 'ascending' : 'descending'}
        </span>
        <button
          type="button"
          className="btn btn-ghost"
          onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
          disabled={!data || page >= totalPages || state.status === 'loading'}
        >
          Next
        </button>
      </div>

      {selectedId !== null && (
        <CertificateDetail
          certificateId={selectedId}
          actor={actor}
          onClose={() => setSelectedId(null)}
          onChanged={() => {
            setReloadToken((t) => t + 1);
            onCertificateChanged();
          }}
        />
      )}
    </section>
  );
}
