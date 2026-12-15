import { useEffect, useState } from 'react';
import { request, getJSON } from './api';

function newKey() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  return `key-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

const OUTCOME_LABEL = {
  issued: 'Issued',
  skipped: 'Skipped',
  failed: 'Failed',
};

const REASON_LABEL = {
  enrollment_incomplete: 'has not completed the course',
  already_certified: 'already holds an active certificate',
  insert_failed: 'database rejected the certificate',
};

export default function BulkIssuePanel({ actor, refreshKey, onIssued }) {
  const [courses, setCourses] = useState({ status: 'loading', items: [], error: null });
  const [courseId, setCourseId] = useState('');
  const [idempotencyKey, setIdempotencyKey] = useState(newKey);
  const [run, setRun] = useState({ status: 'idle', error: null, result: null });

  const loadCourses = () => {
    setCourses((prev) => ({ ...prev, status: 'loading', error: null }));
    getJSON('/courses', { token: actor.token })
      .then((data) => {
        setCourses({ status: 'ready', items: data.items, error: null });
        setCourseId((current) => {
          if (current && data.items.some((c) => String(c.id) === String(current))) return current;
          return data.items.length ? String(data.items[0].id) : '';
        });
      })
      .catch((err) => setCourses({ status: 'error', items: [], error: err.message }));
  };

  useEffect(() => {
    setRun({ status: 'idle', error: null, result: null });
    loadCourses();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [actor.token]);

  // Eligibility changes when a certificate elsewhere is issued or revoked; keep
  // the counts on this panel honest without discarding the last operation result.
  useEffect(() => {
    if (refreshKey > 0) loadCourses();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshKey]);

  const selected = courses.items.find((c) => String(c.id) === String(courseId)) || null;
  const busy = run.status === 'running';

  const submit = async (event) => {
    event.preventDefault();
    if (busy || !selected || selected.eligible === 0) return;
    setRun({ status: 'running', error: null, result: null });
    try {
      const response = await request('/bulk-issue', {
        token: actor.token,
        method: 'POST',
        body: { courseId: selected.id },
        headers: { 'Idempotency-Key': idempotencyKey },
      });
      const result = await response.json();
      setRun({ status: 'done', error: null, result });
      // A new attempt needs a new key; the finished key stays valid server-side.
      setIdempotencyKey(newKey());
      onIssued();
      loadCourses();
    } catch (err) {
      // Keep the same key so a retry replays the same logical operation instead
      // of starting a second one.
      setRun({ status: 'error', error: err.message, result: null });
    }
  };

  const startOver = () => {
    setIdempotencyKey(newKey());
    setRun({ status: 'idle', error: null, result: null });
  };

  return (
    <section className="panel" aria-labelledby="bulk-title">
      <div className="panel-head">
        <h2 id="bulk-title">Bulk issue certificates</h2>
        <span className="hint-chip" title="Every request carries an Idempotency-Key. Retrying a request cannot issue twice.">
          idempotent
        </span>
      </div>

      {courses.status === 'loading' && <p className="muted">Loading courses…</p>}

      {courses.status === 'error' && (
        <div className="state state-error" role="alert">
          <strong>Could not load courses.</strong>
          <span>{courses.error}</span>
          <button type="button" className="btn btn-ghost" onClick={loadCourses}>Retry</button>
        </div>
      )}

      {courses.status === 'ready' && courses.items.length === 0 && (
        <p className="muted">This tenant has no courses yet.</p>
      )}

      {courses.status === 'ready' && courses.items.length > 0 && (
        <form className="bulk-form" onSubmit={submit}>
          <div className="field">
            <label htmlFor="course-select">Course</label>
            <select
              id="course-select"
              value={courseId}
              onChange={(event) => {
                setCourseId(event.target.value);
                startOver();
              }}
              disabled={busy}
            >
              {courses.items.map((course) => (
                <option key={course.id} value={course.id}>
                  {course.title} — {course.eligible} eligible of {course.enrollments}
                </option>
              ))}
            </select>
          </div>

          <div className="field field-meta">
            <span className="label">This run</span>
            <p className="meta-line">
              {selected ? (
                <>
                  <strong>{selected.eligible}</strong> eligible ·{' '}
                  {selected.completed - selected.eligible} already certified ·{' '}
                  {selected.enrollments - selected.completed} incomplete
                </>
              ) : (
                'Select a course'
              )}
            </p>
            <code className="key" title="Idempotency key for this attempt">key: {idempotencyKey.slice(0, 8)}…</code>
          </div>

          <div className="field field-action">
            <button
              type="submit"
              className="btn btn-primary"
              disabled={busy || !selected || selected.eligible === 0}
            >
              {busy ? 'Issuing…' : 'Issue to eligible learners'}
            </button>
            {selected && selected.eligible === 0 && !busy && (
              <p className="muted small">No eligible learners for this course right now.</p>
            )}
          </div>
        </form>
      )}

      {run.status === 'running' && (
        <div className="state state-loading" role="status">
          <span className="spinner" aria-hidden="true" />
          Issuing certificates… the button is disabled until this operation returns.
        </div>
      )}

      {run.status === 'error' && (
        <div className="state state-error" role="alert">
          <strong>Issue failed.</strong>
          <span>{run.error}</span>
          <button type="button" className="btn btn-ghost" onClick={submit} disabled={busy}>
            Retry with the same key
          </button>
        </div>
      )}

      {run.status === 'done' && run.result && (
        <div className="result" role="status">
          <div className="result-head">
            <strong>
              {run.result.totals.issued} issued, {run.result.totals.skipped} skipped
              {run.result.totals.failed > 0 ? `, ${run.result.totals.failed} failed` : ''}
            </strong>
            <span className="muted small">
              operation {run.result.operationId} · {run.result.course.title}
            </span>
            <button type="button" className="btn btn-ghost small" onClick={startOver}>Close</button>
          </div>
          <table className="mini-table">
            <thead>
              <tr>
                <th>Learner</th>
                <th>Outcome</th>
                <th>Detail</th>
              </tr>
            </thead>
            <tbody>
              {run.result.outcomes.map((outcome) => (
                <tr key={`${outcome.learnerId}-${outcome.outcome}`}>
                  <td>{outcome.learnerName}</td>
                  <td>
                    <span className={`pill pill-${outcome.outcome}`}>{OUTCOME_LABEL[outcome.outcome]}</span>
                  </td>
                  <td className="detail-cell">
                    {outcome.outcome === 'issued'
                      ? outcome.serial
                      : REASON_LABEL[outcome.reason] || outcome.reason}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
