const crypto = require('node:crypto');

module.exports = ({ express, protect, service, subscriptions, webhookSecret }) => {
  const router = express.Router();
  router.post('/cancel-autopay', express.json({ limit: '1kb' }), protect, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const owner = req.user?._id || req.user?.id;
    if (!owner) return res.status(401).json({ success: false });
    try { res.json(await subscriptions.cancel(owner)); }
    catch (error) { res.status(error.status || 503).json({ success: false, error: error.status ? error.message : 'Autopay cancellation could not be confirmed. Please check status.' }); }
  });
  router.post('/reconcile', express.json({ limit: '16kb' }), protect, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
      const userId = req.user?._id || req.user?.id;
      if (!userId) return res.status(401).json({ success: false, error: 'Please sign in again.' });
      const data = req.body?.mode === 'trial'
        ? await subscriptions.reconcile(userId, req.body.reference)
        : await service.reconcileOrder(userId, req.body?.reference);
      res.json({ success: true, data });
    } catch (error) { res.status(error.status || 503).json({ success: false, error: error.status ? error.message : 'Payment status is pending. Check again shortly.' }); }
  });
  // Mount before express.json(). Never verify a re-serialized webhook body.
  router.post('/webhook', express.raw({ type: 'application/json', limit: '256kb' }), async (req, res) => {
    try {
      if (!webhookSecret) return res.status(503).json({ success: false });
      const signature = req.get('X-Razorpay-Signature') || '';
      if (!Buffer.isBuffer(req.body) || !/^[0-9a-f]{64}$/i.test(signature)) return res.status(400).json({ success: false });
      const expected = crypto.createHmac('sha256', webhookSecret).update(req.body).digest();
      if (!crypto.timingSafeEqual(expected, Buffer.from(signature, 'hex'))) return res.status(400).json({ success: false });
      const event = JSON.parse(req.body.toString('utf8'));
      const payment = event.payload?.payment?.entity;
      const subscription = event.payload?.subscription?.entity;
      // Acknowledge only after durable enqueue; provider calls run in the worker.
      const eventId = crypto.createHash('sha256').update(req.get('X-Razorpay-Event-Id') || req.body).digest('hex');
      if (subscription?.id && /^subscription\./.test(event.event || '')) await service.enqueueWebhook(eventId, subscription.id, true);
      else if (['payment.captured', 'order.paid'].includes(event.event)) {
        const reference = payment?.order_id || event.payload?.order?.entity?.id;
        await service.enqueueWebhook(eventId, reference, false);
      }
      res.json({ success: true });
    } catch (_) { res.status(503).json({ success: false }); }
  });
  return router;
};
