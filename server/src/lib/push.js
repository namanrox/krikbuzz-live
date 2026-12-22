// Bonus: Web Push notifications for wickets.
// VAPID keys come from env, or are generated once and stored in the settings table
// (so every instance and every restart uses the same pair, and nothing is committed to git).
import webpush from 'web-push';
import { config } from '../config.js';
import { pool } from '../db.js';

async function loadVapidKeys() {
  if (config.vapid.publicKey && config.vapid.privateKey) return config.vapid;
  const existing = await pool.query("SELECT value FROM settings WHERE key = 'vapid'");
  if (existing.rows[0]) return existing.rows[0].value;
  const generated = webpush.generateVAPIDKeys();
  await pool.query("INSERT INTO settings (key, value) VALUES ('vapid', $1) ON CONFLICT (key) DO NOTHING", [generated]);
  const { rows } = await pool.query("SELECT value FROM settings WHERE key = 'vapid'");
  return rows[0].value;
}

export async function initPush() {
  const keys = await loadVapidKeys();
  webpush.setVapidDetails(config.vapid.subject, keys.publicKey, keys.privateKey);

  return {
    publicKey: keys.publicKey,

    async subscribe({ matchId, userId, subscription }) {
      await pool.query(
        `INSERT INTO push_subscriptions (endpoint, match_id, user_id, subscription) VALUES ($1, $2, $3, $4)
         ON CONFLICT (endpoint) DO UPDATE SET match_id = EXCLUDED.match_id, subscription = EXCLUDED.subscription`,
        [subscription.endpoint, matchId, userId ?? null, subscription],
      );
    },

    async unsubscribe(endpoint) {
      await pool.query('DELETE FROM push_subscriptions WHERE endpoint = $1', [endpoint]);
    },

    async notifyWicket(ball) {
      const { rows } = await pool.query('SELECT endpoint, subscription FROM push_subscriptions WHERE match_id = $1', [ball.matchId]);
      if (!rows.length) return;
      const s = ball.score;
      const payload = JSON.stringify({
        title: `WICKET! ${ball.wicket.playerOut} is out`,
        body: `${s.battingTeam} ${s.runs}/${s.wickets} (${s.overs} ov). Bowler: ${ball.bowler}`,
        url: `/match/?id=${encodeURIComponent(ball.matchId)}`,
        tag: `wicket-${ball.matchId}`,
      });
      await Promise.allSettled(
        rows.map(async (r) => {
          try {
            await webpush.sendNotification(r.subscription, payload, { TTL: 60, urgency: 'high' });
          } catch (err) {
            if (err.statusCode === 404 || err.statusCode === 410) await this.unsubscribe(r.endpoint);
          }
        }),
      );
    },
  };
}
