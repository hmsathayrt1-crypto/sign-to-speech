// Writes dist/sw.js: the service worker template plus a list of every built
// file with a short content hash, so caches update per file.
import { createHash } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join, relative, sep } from 'node:path';

const root = fileURLToPath(new URL('..', import.meta.url));
const dist = join(root, 'dist');

async function* walk(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(path);
    else yield path;
  }
}

const files = {};
for await (const path of walk(dist)) {
  const rel = '/' + relative(dist, path).split(sep).join('/');
  if (rel === '/sw.js' || rel.startsWith('/parity/')) continue;
  files[rel] = createHash('sha256').update(await readFile(path)).digest('hex').slice(0, 12);
}

const template = await readFile(join(root, 'sw-template.js'), 'utf8');
await writeFile(join(dist, 'sw.js'), template.replace('__FILES__', JSON.stringify(files)));
console.log(`sw.js: ${Object.keys(files).length} files`);
