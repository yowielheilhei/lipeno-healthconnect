/* ============================================================
   admin/index.js — every route below requires a signed-in
   administrator and a valid CSRF token for state changes.
   ============================================================ */
const express = require('express');
const { requireAuth, requireAdmin, verifyCsrf } = require('../../middleware/auth');

const router = express.Router();
router.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
router.use(requireAuth, requireAdmin, verifyCsrf);

router.use('/dashboard', require('./dashboard'));
router.use('/facilities', require('./facilities'));
router.use('/services', require('./services'));
router.use('/catalog', require('./catalog'));
router.use('/gis', require('./gis'));
router.use('/users', require('./users'));
router.use('/settings', require('./settings'));
router.use('/logs', require('./logs'));
router.use('/transfer', require('./transfer'));

module.exports = router;
