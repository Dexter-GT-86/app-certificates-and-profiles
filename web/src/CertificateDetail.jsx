import { useEffect, useState } from 'react';
import { getJSON, request } from './api';

export default function CertificateDetail({ certificateId, actor, onClose, onChanged }) {
  const [state, setState] = useState({ status: 'loading', data: null, error: null });
  const [confirming, setConfirming] = useState(false);
  const [revoking, setRevoking] = useState(false);
  const [notice, setNotice] = useState(null);

  const load = () => {
    setState({ status: 'loading', data: null, error: null });
    getJSON(`/certificates/${certificateId}`, { token: actor.token })
      .then((data) => setState({ status: 'ready', data, error: null }))
      .catch((err) => setState({ status: 'error', data: null, error: err.message }));
  };

  useEffect(() => {
    load();
    setConfirming(false);
    setNotice(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [certificateId, actor.token]);

  useEffect(() => {
    const onKey = (event) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const revoke = async () => {
    setRevoking(true);
    setNotice(null);
    try {
      const response = await request(`/certificates/${certificateId}/revoke`, {
        token: actor.token,
        method: 'POST',
      });
      const body = await response.json();
      setNotice(
        body.changed
          ? 'Certificate revoked. One revocation event was recorded in the audit trail.'
          : 'Certificate was already revoked — no new audit event was written.',
      );
      setConfirming(false);
      load();
      onChanged();
    } catch (err) {
      setNotice(`Revocation failed: ${err.message}`);
    } finally {
      setRevoking(false);
    }
  };

  const certificate = state.data;

  return (
    <div className="modal-backdrop" onClick={onClose} role="presentation">
      <div
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="detail-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="modal-head">
          <h2 id="detail-title">Certificate detail</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">×</button>
        </div>

        {state.status === 'loading' && (
          <div className="state state-loading">
            <span className="spinner" aria-hidden="true" /> Loading certificate…
          </div>
        )}

        {state.status === 'error' && (
          <div className="state state-error" role="alert">
            <strong>Could not load this certificate.</strong>
            <span>{state.error}</span>
            <button type="button" className="btn btn-ghost" onClick={load}>Retry</button>
          </div>
        )}

        {certificate && (
          <div className="detail-body">
            <dl className="detail-grid">
              <dt>Serial number</dt>
              <dd><code>{certificate.serial}</code></dd>

              <dt>Learner</dt>
              <dd>
                {certificate.learner.name}
                <div className="muted small">{certificate.learner.email}</div>
              </dd>

              <dt>Course</dt>
              <dd>{certificate.course.title}</dd>

              <dt>Issued (tenant local)</dt>
              <dd>
                {certificate.issuedAtLocal}
                <div className="muted small">
                  {certificate.tenantTimezone} · UTC {certificate.issuedAt}
                </div>
              </dd>

              <dt>Status</dt>
              <dd>
                <span className={`pill pill-${certificate.status}`}>{certificate.status}</span>
                {certificate.revokedAtLocal && (
                  <div className="muted small">Revoked {certificate.revokedAtLocal}</div>
                )}
              </dd>

              <dt>Tenant</dt>
              <dd>{actor.tenant.name}</dd>
            </dl>

            <h3 className="subhead">Audit trail</h3>
            <ol className="audit-list">
              {certificate.audit.length === 0 && <li className="muted">No audit events recorded.</li>}
              {certificate.audit.map((event) => (
                <li key={event.id}>
                  <span className={`pill pill-${event.type}`}>{event.type}d</span>
                  <span>{event.atLocal}</span>
                  <span className="muted small">
                    {event.actorEmail} {event.operationId ? `· ${event.operationId}` : ''}
                  </span>
                </li>
              ))}
            </ol>

            {notice && <div className="notice" role="status">{notice}</div>}

            <div className="modal-actions">
              {certificate.status === 'active' ? (
                confirming ? (
                  <>
                    <span className="confirm-text">
                      Revoke <code>{certificate.serial}</code>? The certificate stops being valid and the
                      action is written to the audit trail.
                    </span>
                    <button type="button" className="btn btn-ghost" onClick={() => setConfirming(false)} disabled={revoking}>
                      Cancel
                    </button>
                    <button type="button" className="btn btn-danger" onClick={revoke} disabled={revoking}>
                      {revoking ? 'Revoking…' : 'Yes, revoke'}
                    </button>
                  </>
                ) : (
                  <button type="button" className="btn btn-danger" onClick={() => setConfirming(true)}>
                    Revoke certificate
                  </button>
                )
              ) : (
                <span className="muted small">Revoked certificates cannot be revoked again.</span>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
