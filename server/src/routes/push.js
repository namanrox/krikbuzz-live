import { Router } from 'express';
import { httpError } from '../lib/errors.js';
import { authenticate } from '../lib/auth.js';
import { loadMatch } from '../matchStore.js';

export function pushRouter({ push }) {
  const r = Router();

  r.use((_req, _res, next) => {
    if (!push) throw httpError(503, 'push_unavailable', 'Push notifications are not configured');
    next();
  });

  r.get('/public-key', (_req, res) => res.json({ publicKey: push.publicKey }));

  r.post('/subscribe', authenticate({ required: false }), async (req, res) => {
    const { matchId, subscription } = req.body ?? {};
    if (!subscription?.endpoint || !/^https:\/\//.test(subscription.endpoint) || !subscription.keys?.p256dh || !subscription.keys?.auth) {
      throw httpError(400, 'invalid_subscription', 'A valid PushSubscription is required');
    }
    if (!(await loadMatch(String(matchId)))) throw httpError(404, 'match_not_found', 'Match not found');
    await push.subscribe({ matchId: String(matchId), userId: req.user?.id, subscription });
    res.status(201).json({ ok: true });
  });

  r.post('/unsubscribe', async (req, res) => {
    const endpoint = String(req.body?.endpoint ?? '');
    if (endpoint) await push.unsubscribe(endpoint);
    res.json({ ok: true });
  });

  return r;
}
