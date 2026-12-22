// Prints the manifest of a release's web files (`web.json`): every file under the given folder
// with the content type it is served with. The stack copies the files by this list, so the
// release bucket needs no listing rights. Usage: node scripts/web-manifest.ts <folder>
import { readdirSync } from 'node:fs';
import path from 'node:path';

const CONTENT_TYPES: Record<string, string> = {
  '.aac': 'audio/aac',
  '.css': 'text/css',
  '.gif': 'image/gif',
  '.html': 'text/html',
  '.ico': 'image/x-icon',
  '.jpg': 'image/jpeg',
  '.js': 'text/javascript',
  '.json': 'application/json',
  '.map': 'application/json',
  '.mp3': 'audio/mpeg',
  '.otf': 'font/otf',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain',
  '.wasm': 'application/wasm',
  '.wav': 'audio/wav',
  '.webmanifest': 'application/manifest+json',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

const folder = process.argv[2];
if (!folder) throw new Error('usage: node scripts/web-manifest.ts <folder>');
const files: Record<string, string> = {};
const entries = readdirSync(folder, { recursive: true, withFileTypes: true });
for (const entry of entries.filter((candidate) => candidate.isFile())) {
  const name = path
    .relative(folder, path.join(entry.parentPath, entry.name))
    .split(path.sep)
    .join('/');
  files[name] =
    CONTENT_TYPES[path.extname(name).toLowerCase()] ??
    'application/octet-stream';
}
const sorted = Object.fromEntries(
  Object.entries(files).toSorted(([a], [b]) => (a < b ? -1 : 1)),
);
console.log(JSON.stringify({ files: sorted }));
