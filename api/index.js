'use strict';
const { createApp } = require('../server/app');
const db = require('../server/db/client');
const { runMigrations } = require('../server/db/migrator');

let ready = null;
const app = createApp();

module.exports = (req, res) => {
  if (!ready) ready = db.init().then(() => runMigrations(db));
  ready
    .then(() => app(req, res))
    .catch((err) => {
      ready = null;
      console.error('Initialization failed:', err);
      if (!res.headersSent) res.status(500).json({ error: 'تعذّر تهيئة الخادم' });
    });
};
