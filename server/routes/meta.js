'use strict';

const express = require('express');

/**
 * Two routers on purpose:
 *  - publicRoutes: /bootstrap, the demo-only actor directory (there is no login UI)
 *  - actorRoutes:  everything that must be scoped to the calling tenant
 */
function metaRoutes(db) {
  const publicRoutes = express.Router();
  const actorRoutes = express.Router();

  // Demo-only convenience endpoint: lists the seeded actors and their tokens so
  // the console can offer an actor picker without a login screen. Disable with
  // EXPOSE_DEMO_ACTORS=false.
  publicRoutes.get('/bootstrap', (req, res) => {
    if (process.env.EXPOSE_DEMO_ACTORS === 'false') {
      return res.status(404).json({ error: { code: 'not_found', message: 'Not found.' } });
    }
    const actors = db
      .prepare(
        `SELECT a.id, a.email, a.name, a.token, t.id AS tenant_id, t.name AS tenant_name, t.timezone
           FROM admins a JOIN tenants t ON t.id = a.tenant_id
          ORDER BY a.email`,
      )
      .all()
      .map((a) => ({
        id: a.id,
        email: a.email,
        name: a.name,
        token: a.token,
        tenant: { id: a.tenant_id, name: a.tenant_name, timezone: a.timezone },
      }));
    const tenants = db
      .prepare(`SELECT id, name, timezone FROM tenants ORDER BY id`)
      .all()
      .map((t) => ({ id: t.id, name: t.name, timezone: t.timezone }));
    res.json({ actors, tenants });
  });

  actorRoutes.get('/me', (req, res) => {
    res.json({
      id: req.actor.id,
      email: req.actor.email,
      name: req.actor.name,
      tenant: { id: req.actor.tenant_id, name: req.actor.tenant_name, timezone: req.actor.timezone },
    });
  });

  actorRoutes.get('/courses', (req, res) => {
    const rows = db
      .prepare(
        `SELECT co.id, co.title,
                COUNT(e.id) AS enrollments,
                COALESCE(SUM(CASE WHEN e.status = 'completed' THEN 1 ELSE 0 END), 0) AS completed,
                COALESCE(SUM(CASE WHEN e.status = 'completed'
                                   AND NOT EXISTS (SELECT 1 FROM certificates c
                                                    WHERE c.enrollment_id = e.id AND c.status = 'active')
                                  THEN 1 ELSE 0 END), 0) AS eligible
           FROM courses co
           LEFT JOIN enrollments e ON e.course_id = co.id
          WHERE co.tenant_id = ?
          GROUP BY co.id
          ORDER BY co.title COLLATE NOCASE ASC`,
      )
      .all(req.actor.tenant_id);
    res.json({
      items: rows.map((r) => ({
        id: r.id,
        title: r.title,
        enrollments: r.enrollments,
        completed: r.completed,
        eligible: r.eligible,
      })),
    });
  });

  return { publicRoutes, actorRoutes };
}

module.exports = metaRoutes;
