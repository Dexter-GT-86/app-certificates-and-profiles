'use strict';

// Actor context: the assessment explicitly allows a header/token instead of a
// login UI. Every request is resolved to exactly one admin, and the tenant of
// that admin is the only tenant the request can ever touch.

function resolveActor(db, req) {
  const header = req.get('x-actor-token') || '';
  const bearer = /^Bearer\s+(.+)$/i.exec(req.get('authorization') || '');
  const token = (header || (bearer ? bearer[1] : '')).trim();
  if (!token) return null;
  return (
    db
      .prepare(
        `SELECT a.id, a.email, a.name, a.tenant_id, t.name AS tenant_name, t.timezone
           FROM admins a JOIN tenants t ON t.id = a.tenant_id
          WHERE a.token = ?`,
      )
      .get(token) || null
  );
}

function actorMiddleware(db) {
  return (req, res, next) => {
    const actor = resolveActor(db, req);
    if (!actor) {
      return res.status(401).json({
        error: { code: 'unauthenticated', message: 'Missing or unknown actor token. Send X-Actor-Token.' },
      });
    }
    req.actor = actor;
    next();
  };
}

module.exports = { actorMiddleware, resolveActor };
