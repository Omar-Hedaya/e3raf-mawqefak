import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const outPath = path.join(rootDir, 'version.json');

const now = new Date();
const pad = (n) => String(n).padStart(2, '0');
const timestamp = `${now.getUTCFullYear()}${pad(now.getUTCMonth() + 1)}${pad(now.getUTCDate())}-${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}${pad(now.getUTCSeconds())}`;

const commitSha = (process.env.VERCEL_GIT_COMMIT_SHA || '').trim();
const version = commitSha ? commitSha.slice(0, 7) : timestamp;

const payload = {
  version,
  builtAt: now.toISOString(),
  message: 'تم إضافة تحديثات وتحسينات جديدة في التطبيق'
};

fs.writeFileSync(outPath, JSON.stringify(payload, null, 2) + '\n', 'utf8');
console.log(`Generated version.json (${payload.version})`);
