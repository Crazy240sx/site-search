/*
 * What Claude Desktop starts. It looks for a newer version in the GitHub repository, checks the
 * download against its published checksum, and runs it. If anything goes wrong it runs the newest
 * version already on this computer, and in the end the one that came with the extension.
 * It must never write to standard output: that carries the MCP protocol.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import pkg from '../package.json' with { type: 'json' };

const SOURCE = `https://raw.githubusercontent.com/${pkg.config.repo}/main/release/`;
const cacheDir = path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), '.cache'), 'site-search');
const currentFile = path.join(cacheDir, 'current.json');

const isVersion = (value) => typeof value === 'string' && /^\d+\.\d+\.\d+$/.test(value);
const isNewer = (a, b) => a.localeCompare(b, 'en', { numeric: true }) > 0;
const sha256 = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
const appFile = (version) => path.join(cacheDir, `site-search-${version}.cjs`);

async function download(name, timeoutMs) {
  const response = await fetch(SOURCE + name, { signal: AbortSignal.timeout(timeoutMs), cache: 'no-store' });
  if (!response.ok) throw new Error(`GitHub returned error ${response.status} for ${name}`);
  return Buffer.from(await response.arrayBuffer());
}

/** The version downloaded earlier, if it is still intact. */
function cached() {
  try {
    const { version, sha256: expected } = JSON.parse(fs.readFileSync(currentFile, 'utf8'));
    if (isVersion(version) && sha256(fs.readFileSync(appFile(version))) === expected) return version;
  } catch {
    // Nothing downloaded yet, or the files are damaged.
  }
  return null;
}

async function update(have) {
  const latest = JSON.parse((await download('latest.json', 5_000)).toString('utf8'));
  if (!isVersion(latest.version)) throw new Error('latest.json has no version');
  if (!isNewer(latest.version, have)) return null;
  const app = await download(`site-search-${latest.version}.cjs`, 20_000);
  if (sha256(app) !== latest.sha256) throw new Error(`version ${latest.version} does not match its checksum`);
  fs.mkdirSync(cacheDir, { recursive: true });
  // Write under another name first, so a half-written file is never run.
  const partial = `${appFile(latest.version)}.${process.pid}.tmp`;
  fs.writeFileSync(partial, app);
  fs.renameSync(partial, appFile(latest.version));
  fs.writeFileSync(currentFile, JSON.stringify({ version: latest.version, sha256: latest.sha256 }));
  for (const name of fs.readdirSync(cacheDir)) {
    if (/^site-search-\d+\.\d+\.\d+\.cjs$/.test(name) && name !== path.basename(appFile(latest.version))) {
      fs.rmSync(path.join(cacheDir, name), { force: true });
    }
  }
  return latest.version;
}

async function main() {
  const downloaded = cached();
  let version = downloaded && isNewer(downloaded, pkg.version) ? downloaded : pkg.version;
  let status = 'up to date';
  if (process.env.AUTO_UPDATE === 'false') {
    status = 'automatic updates are turned off';
  } else {
    try {
      version = (await update(version)) ?? version;
    } catch (error) {
      status = `could not check for updates: ${error.message}`;
      console.error(`Site Search ${status}`);
    }
  }
  process.env.SITE_SEARCH_UPDATES = status;
  if (version !== pkg.version) {
    try {
      require(appFile(version));
      return;
    } catch (error) {
      console.error(error);
      process.env.SITE_SEARCH_UPDATES = `version ${version} did not start, so ${pkg.version} is running`;
    }
  }
  require('./app.cjs');
}

main();
