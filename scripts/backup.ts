import { cpSync, existsSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { db } from '../src/config/database';

const destRoot = resolve(process.argv[2] || join(process.cwd(), 'backups'));
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const backupDir = join(destRoot, `clickdown-${stamp}`);
const dbBackupPath = join(backupDir, 'clickdown.db');
const uploadDir = resolve(process.env.UPLOAD_DIR || join(process.cwd(), 'data', 'uploads'));

mkdirSync(backupDir, { recursive: true });

// WAL-safe online snapshot via SQLite VACUUM INTO (escapes single quotes in path).
const escapedPath = dbBackupPath.replaceAll("'", "''");
db.exec(`VACUUM INTO '${escapedPath}'`);
console.log(`Database snapshot written to: ${dbBackupPath}`);

if (existsSync(uploadDir)) {
  const uploadsBackupDir = join(backupDir, 'uploads');
  cpSync(uploadDir, uploadsBackupDir, { recursive: true });
  console.log(`Uploads copied to: ${uploadsBackupDir}`);
} else {
  console.log('No uploads directory found — skipped.');
}

db.close();
console.log(`Backup complete: ${backupDir}`);
