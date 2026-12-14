#!/usr/bin/env node
// Web build (decision 0039): after `npx expo export --platform web`, lists the
// built files for the service worker (public/sw.js) to store on install, and
// stamps the page and the worker's registration with this build's id so a new
// build replaces the old files. version.json names the newest build, so a page
// can tell when it is out of date (decision 0050).
//
// Usage: node scripts/web-precache.mjs [dist folder, default dist]

import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

const dist = process.argv[2] ?? 'dist';
// The privacy and account deletion pages (decision 0048) are fetched fresh, never stored.
const SKIP = new Set(['index.html', 'precache.json', 'sw.js', '_headers', 'metadata.json', 'privacy.html', 'delete-account.html', 'version.json']);
// Cloudflare Pages answers a missing file with the app page and "200 OK"
// unless a 404.html is nearby. These make a missing built file a real 404, so
// a page still on an older build never runs the app page as a script.
const NOT_FOUND_DIRS = ['_expo', 'assets'];

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}

const files = walk(dist)
  .map((path) => relative(dist, path).split(sep).join('/'))
  .filter((path) => !SKIP.has(path) && !path.endsWith('.map') && !path.endsWith('/404.html'))
  .sort();
const hash = createHash('sha256');
for (const file of files) hash.update(file).update(readFileSync(join(dist, file)));
const version = hash.digest('hex').slice(0, 12);

writeFileSync(join(dist, 'precache.json'), JSON.stringify(files.map((f) => `/${f}`)));
writeFileSync(join(dist, 'version.json'), JSON.stringify({ build: version }));
for (const dir of NOT_FOUND_DIRS) {
  mkdirSync(join(dist, dir), { recursive: true });
  writeFileSync(join(dist, dir, '404.html'), '<!doctype html><title>Not found</title>');
}
const indexPath = join(dist, 'index.html');
const index = readFileSync(indexPath, 'utf8');
if (!index.includes('__SW_VERSION__')) throw new Error('index.html has no __SW_VERSION__ placeholder');
writeFileSync(indexPath, index.replaceAll('__SW_VERSION__', version));
console.log(`Precache: ${files.length} files, build ${version}`);
