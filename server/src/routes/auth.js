import { Router } from 'express';
import { pool } from '../db.js';
import { httpError } from '../lib/errors.js';
import { authenticate, hashPassword, publicUser, signToken, verifyPassword } from '../lib/auth.js';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function authRouter({ authLimiter }) {
  const r = Router();

  r.post('/signup', authLimiter, async (req, res) => {
    const email = String(req.body?.email ?? '').trim().toLowerCase();
    const password = String(req.body?.password ?? '');
    const name = String(req.body?.name ?? '').trim();
    if (!EMAIL_RE.test(email) || email.length > 254) throw httpError(400, 'invalid_email', 'A valid email is required');
    if (password.length < 6 || password.length > 128) throw httpError(400, 'invalid_password', 'Password must be 6-128 characters');
    if (!name || name.length > 40) throw httpError(400, 'invalid_name', 'Name is required (max 40 characters)');

    // Role is never taken from the request: every signup is a fan.
    const hash = await hashPassword(password);
    const { rows } = await pool.query(
      `INSERT INTO users (email, password_hash, name, role) VALUES ($1, $2, $3, 'fan')
       ON CONFLICT ((lower(email))) DO NOTHING RETURNING id, email, name, role`,
      [email, hash, name],
    );
    if (!rows[0]) throw httpError(409, 'email_taken', 'An account with this email already exists');
    res.status(201).json({ token: signToken(rows[0]), user: publicUser(rows[0]) });
  });

  r.post('/login', authLimiter, async (req, res) => {
    const email = String(req.body?.email ?? '').trim().toLowerCase();
    const password = String(req.body?.password ?? '');
    if (!email || !password) throw httpError(400, 'invalid_request', 'email and password are required');
    const { rows } = await pool.query('SELECT * FROM users WHERE lower(email) = $1', [email]);
    const user = rows[0];
    // Same error for unknown email and wrong password (no account enumeration).
    if (!user || !(await verifyPassword(password, user.password_hash))) {
      throw httpError(401, 'invalid_credentials', 'Incorrect email or password');
    }
    res.json({ token: signToken(user), user: publicUser(user) });
  });

  r.get('/me', authenticate(), (req, res) => {
    res.json({ user: publicUser(req.user) });
  });

  return r;
}
