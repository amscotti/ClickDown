import { join } from 'node:path';
import { db } from '../src/config/database';
import { oauthService } from '../src/services/oauth.service';
import { userService } from '../src/services/user.service';
import { hashPassword, validatePassword } from '../src/utils/password';

const [, , emailArg, newPassword] = process.argv;

if (!emailArg || !newPassword) {
  console.error('Usage: bun run password:reset <email> <new-password>');
  process.exit(1);
}

const email = emailArg.trim().toLowerCase();
const pwCheck = validatePassword(newPassword);
if (!pwCheck.valid) {
  console.error('Password does not meet requirements:');
  for (const err of pwCheck.errors) console.error(`  - ${err}`);
  process.exit(1);
}

const user = db.prepare('SELECT id, email FROM users WHERE email = ?').get(email) as
  | { id: string; email: string }
  | undefined;

if (!user) {
  console.error(`No user found with email: ${email}`);
  db.close();
  process.exit(1);
}

const passwordHash = await hashPassword(newPassword);
db.transaction(() => {
  db.prepare('UPDATE users SET password_hash = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(
    passwordHash,
    user.id
  );
  userService.deleteAllSessionsForUser(user.id);
  oauthService.revokeAllForUser(user.id);
})();

console.log(`Password updated for ${user.email}. All sessions and OAuth connections were revoked.`);
console.log(`(Database: ${process.env.DB_PATH || join(process.cwd(), 'data', 'clickdown.db')})`);
db.close();
