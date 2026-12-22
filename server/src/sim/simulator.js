// Ball simulator: drives live matches, one delivery every BALL_INTERVAL_MS, forever.
// The demo match loops: when a match ends the next ball starts a new "edition"; seq keeps
// increasing so reconnecting clients never see a reset.
import { pool, tx } from '../db.js';
import { matchChannel } from '../lib/bus.js';
import { loadMatch, editionBalls } from '../matchStore.js';
import { applyBall, ballLabel, newMatchState, snapshot, stateFromBalls } from '../cricket/scorecard.js';
import { nextDelivery } from '../cricket/engine.js';

class MatchSimulator {
  constructor({ matchId, bus, intervalMs, onBall }) {
    this.matchId = matchId;
    this.bus = bus;
    this.intervalMs = intervalMs;
    this.onBall = onBall;
    this.running = false;
    this.busy = false;
    this.timer = null;
  }

  async init() {
    this.match = await loadMatch(this.matchId);
    if (!this.match) throw new Error(`Match ${this.matchId} not found`);
    const balls = await editionBalls(this.matchId, this.match.edition);
    this.state = stateFromBalls(this.match, this.match.edition, balls);
  }

  start() {
    this.running = true;
    this.schedule(this.intervalMs);
  }

  pause() {
    this.running = false;
    clearTimeout(this.timer);
  }

  schedule(delay) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.tick(), Math.max(0, delay));
  }

  async tick() {
    if (this.busy) return;
    this.busy = true;
    const started = Date.now();
    try {
      await this.bowl();
    } catch (err) {
      console.error(`[sim:${this.matchId}] ball failed, rebuilding state:`, err.message);
      await this.init().catch((e) => console.error('[sim] rebuild failed', e.message));
    } finally {
      this.busy = false;
      // Fixed cadence: subtract the time spent bowling.
      if (this.running) this.schedule(this.intervalMs - (Date.now() - started));
    }
  }

  async newEdition() {
    this.state = newMatchState(this.match, this.state.edition + 1);
  }

  async bowl() {
    if (this.state.status === 'complete') await this.newEdition();
    const delivery = nextDelivery(this.state);
    const outcome = applyBall(this.state, delivery);
    const score = snapshot(this.state);

    const ball = await tx(async (c) => {
      const { rows } = await c.query('SELECT last_seq FROM matches WHERE id = $1 FOR UPDATE', [this.matchId]);
      const seq = rows[0].last_seq + 1;
      const record = {
        type: 'ball',
        seq,
        ...delivery,
        label: ballLabel(delivery),
        score,
        ts: Date.now(),
      };
      await c.query(
        'INSERT INTO balls (match_id, seq, edition, innings, over_no, data) VALUES ($1, $2, $3, $4, $5, $6)',
        [this.matchId, seq, record.edition, record.innings, record.over, record],
      );
      await c.query(
        `UPDATE matches SET
           last_seq = $2,
           edition_start_seq = CASE WHEN edition <> $3 THEN $2 ELSE edition_start_seq END,
           edition = $3, status = $4, cur_innings = $5, cur_over = $6,
           over_done = $7, innings_done = $8, result = $9
         WHERE id = $1`,
        [this.matchId, seq, record.edition, this.state.status, record.innings, record.over,
          outcome.overDone, outcome.inningsDone, this.state.result],
      );
      return record;
    });
    this.match.edition = ball.edition;

    // Fan-out first; everything else (commentary, scoring, summaries, push) is async.
    this.bus.publish(matchChannel(this.matchId), { ...ball, commentary: null });
    try {
      this.onBall?.(ball, outcome, this.state);
    } catch (err) {
      console.error('[sim] onBall hook failed', err);
    }
    return ball;
  }
}

export class SimulatorManager {
  constructor({ bus, intervalMs, onBall }) {
    this.bus = bus;
    this.intervalMs = intervalMs;
    this.onBall = onBall;
    this.sims = new Map();
  }

  async ensure(matchId) {
    let sim = this.sims.get(matchId);
    if (!sim) {
      sim = new MatchSimulator({ matchId, bus: this.bus, intervalMs: this.intervalMs, onBall: this.onBall });
      await sim.init();
      this.sims.set(matchId, sim);
    }
    return sim;
  }

  async startAll() {
    const { rows } = await pool.query("SELECT id FROM matches WHERE status <> 'scheduled' OR id = 'demo'");
    for (const { id } of rows) (await this.ensure(id)).start();
  }

  /** Admin control messages, delivered over the bus to whichever instance is leader. */
  async control({ matchId, action, intervalMs }) {
    const sim = await this.ensure(matchId);
    switch (action) {
      case 'pause': sim.pause(); break;
      case 'resume':
      case 'start': if (!sim.running) sim.start(); break;
      case 'step': if (!sim.busy) await sim.tick(); break;
      case 'reset':
        sim.pause();
        await sim.newEdition();
        sim.start();
        break;
      case 'speed':
        sim.intervalMs = Math.min(3000, Math.max(300, Number(intervalMs) || this.intervalMs));
        break;
      default: break;
    }
    console.log(`[sim:${matchId}] control ${action}`);
  }

  stopAll() {
    for (const sim of this.sims.values()) sim.pause();
    this.sims.clear();
  }
}
