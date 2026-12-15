import { useCallback, useEffect, useMemo, useState } from 'react';
import { getJSON, loadStoredToken, storeToken } from './api';
import BulkIssuePanel from './BulkIssuePanel';
import CertificatesPanel from './CertificatesPanel';

export default function App() {
  const [bootstrap, setBootstrap] = useState({ status: 'loading', actors: [], error: null });
  const [token, setToken] = useState(loadStoredToken);
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    let active = true;
    getJSON('/bootstrap')
      .then((data) => {
        if (active) setBootstrap({ status: 'ready', actors: data.actors, error: null });
      })
      .catch((err) => {
        if (active) setBootstrap({ status: 'error', actors: [], error: err.message });
      });
    return () => {
      active = false;
    };
  }, []);

  const actor = useMemo(
    () => bootstrap.actors.find((a) => a.token === token) || null,
    [bootstrap.actors, token],
  );

  useEffect(() => {
    if (!actor && bootstrap.actors.length > 0) {
      const next = bootstrap.actors[0];
      setToken(next.token);
      storeToken(next.token);
    }
  }, [actor, bootstrap.actors]);

  const selectActor = (nextToken) => {
    setToken(nextToken);
    storeToken(nextToken);
  };

  const handleChanged = useCallback(() => setRefreshKey((k) => k + 1), []);

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">◇</span>
          <div>
            <h1>Certificate Admin Console</h1>
            <p className="brand-sub">Issue, review, revoke and export course certificates</p>
          </div>
        </div>

        <div className="actor-box">
          {bootstrap.status === 'loading' && <span className="muted">Loading actors…</span>}
          {bootstrap.status === 'error' && (
            <span className="error-inline">Cannot load demo actors: {bootstrap.error}</span>
          )}
          {bootstrap.status === 'ready' && (
            <>
              <label className="actor-label" htmlFor="actor-select">Acting as</label>
              <select
                id="actor-select"
                value={actor ? actor.token : ''}
                onChange={(event) => selectActor(event.target.value)}
              >
                {bootstrap.actors.map((a) => (
                  <option key={a.id} value={a.token}>
                    {a.email} · {a.tenant.name}
                  </option>
                ))}
              </select>
              {actor && (
                <span className="tenant-chip" title="All data and every date in this console is scoped to this tenant">
                  <strong>{actor.tenant.name}</strong>
                  <span className="chip-sep">|</span>
                  {actor.tenant.timezone}
                </span>
              )}
            </>
          )}
        </div>
      </header>

      {actor ? (
        <main className="layout">
          <BulkIssuePanel actor={actor} refreshKey={refreshKey} onIssued={handleChanged} />
          <CertificatesPanel actor={actor} refreshKey={refreshKey} onCertificateChanged={handleChanged} />
        </main>
      ) : (
        <main className="layout">
          <div className="panel">
            <p className="muted">
              {bootstrap.status === 'ready'
                ? 'Select an actor to start.'
                : 'The console scopes every request to the selected tenant admin.'}
            </p>
          </div>
        </main>
      )}

      <footer className="footer">
        Issue dates and exports use the tenant timezone, not the browser timezone. Seeded demo data; no production auth.
      </footer>
    </div>
  );
}
