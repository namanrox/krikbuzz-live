import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { config } from '../config.js';
import { pool } from '../db.js';
import { httpError } from './errors.js';

export const hashPassword = (pw) => bcrypt.hash(pw, 10);
export const verifyPassword = (pw, hash) => bcrypt.compare(pw, hash);

export function signToken(user) {
  return jwt.sign({ sub: String(user.id), role: user.role }, config.jwtSecret, {
    algorithm: 'HS256',
    expiresIn: config.jwtTtl,
  });
}

export function verifyToken(token) {
  return jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'] });
}

export function publicUser(u) {
  return { id: u.id, email: u.email, name: u.name, role: u.role };
}

/**
 * Bearer-token auth. The role is re-read from the database on every request, so the
 * server (not the token) is the source of truth for roles; a demoted admin loses access at once.
 */
export function authenticate({ required = true } = {}) {
  return async (req, _res, next) => {
    const match = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization || '');
    if (!match) {
      if (required) throw httpError(401, 'unauthorized', 'Missing bearer token');
      return next();
    }
    let payload;
    try {
      payload = verifyToken(match[1]);
    } catch {
      throw httpError(401, 'invalid_token', 'Token is invalid or expired');
    }
    const { rows } = await pool.query('SELECT id, email, name, role FROM users WHERE id = $1', [payload.sub]);
    if (!rows[0]) throw httpError(401, 'invalid_token', 'User no longer exists');
    req.user = rows[0];
    next();
  };
}

export function requireRole(role) {
  return (req, _res, next) => {
    if (!req.user) throw httpError(401, 'unauthorized', 'Login required');
    if (req.user.role !== role) throw httpError(403, 'forbidden', `Requires ${role} role`);
    next();
  };
}

/** Create the admin account from env on boot (signup can never create admins). */
export async function seedAdmin() {
  const hash = await hashPassword(config.adminPassword);
  await pool.query(
    `INSERT INTO users (email, password_hash, name, role) VALUES ($1, $2, 'Match Admin', 'admin')
     ON CONFLICT ((lower(email))) DO UPDATE SET role = 'admin', password_hash = EXCLUDED.password_hash`,
    [config.adminEmail, hash],
  );
}

/** Optional reviewer account (role fan). Never overwrites an existing account. */
export async function seedDemoFan() {
  if (!config.demoFanPassword) return;
  const hash = await hashPassword(config.demoFanPassword);
  await pool.query(
    `INSERT INTO users (email, password_hash, name, role) VALUES ($1, $2, 'Demo Fan', 'fan')
     ON CONFLICT ((lower(email))) DO NOTHING`,
    [config.demoFanEmail, hash],
  );
}
