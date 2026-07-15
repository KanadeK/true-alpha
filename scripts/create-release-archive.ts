import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { strToU8, zipSync } from 'fflate';

const projectRoot = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const distDir = path.join(projectRoot, 'dist');
const archivePath = path.join(projectRoot, 'true-alpha-v0.1.0-static.zip');
const files: Record<string, Uint8Array> = {};

async function collect(directory: string, prefix = ''): Promise<void> {
  const entries = await readdir(directory, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(directory, entry.name);
    const archiveName = path.posix.join(prefix, entry.name);
    if (entry.isDirectory()) await collect(fullPath, archiveName);
    else files[archiveName] = new Uint8Array(await readFile(fullPath));
  }
}

await collect(distDir);
files['DEPLOYMENT.txt'] = strToU8(`TrueAlpha v0.1.0 static deployment

Upload every file in this archive to the root of a static web host.

No server, database, environment variables, or API keys are required.
The site must be served over HTTP or HTTPS because browser workers do not run from file:// URLs.

GitHub Pages builds should use npm ci and npm run build from the source repository so Vite applies the /true-alpha/ base path.
`);

await mkdir(path.dirname(archivePath), { recursive: true });
await writeFile(archivePath, zipSync(files, { level: 9 }));
console.log(`Created ${archivePath}`);
