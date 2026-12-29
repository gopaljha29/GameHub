// For a player who forgot their password. Run on this PC: npm run reset-password -- <driver name>
import crypto from 'node:crypto';
import { db } from '../db.js';
import { hashPassword } from '../auth.js';

const user = db.prepare('SELECT * FROM users WHERE username = ?').get(process.argv[2] || '');
if (!user) { console.error('No driver with that name.'); process.exit(1); }
const temp = crypto.randomBytes(9).toString('base64url');
db.prepare('UPDATE users SET password = ? WHERE id = ?').run(await hashPassword(temp), user.id);
db.prepare('DELETE FROM sessions WHERE user_id = ?').run(user.id);
console.log(`Temporary password for ${user.username}: ${temp}\nThey can change it under their profile.`);
