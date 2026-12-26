import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, beforeEach, test } from 'node:test';
import { pathToFileURL } from 'node:url';

const root = path.resolve(import.meta.dirname, '..');
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'site-search-loader-'));
const release = path.join(base, 'release');
const cache = path.join(base, 'local');
after(() => fs.rmSync(base, { recursive: true }));
beforeEach(() => {
  fs.rmSync(release, { recursive: true, force: true });
  fs.rmSync(cache, { recursive: true, force: true });
  fs.mkdirSync(release);
});

function publish(version, code = `process.stderr.write('RUNNING ${version}')`, sha256) {
  fs.writeFileSync(path.join(release, `site-search-${version}.cjs`), code);
  sha256 ??= crypto.createHash('sha256').update(code).digest('hex');
  fs.writeFileSync(path.join(release, 'latest.json'), JSON.stringify({ version, sha256 }));
}

/** Start the extension, ask check_setup, and return what it said, or the marker a fake version printed. */
function start(env = {}) {
  const messages = [
    { id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } },
    { method: 'notifications/initialized' },
    { id: 2, method: 'tools/call', params: { name: 'check_setup', arguments: {} } },
  ];
  const child = spawnSync(
    process.execPath,
    ['--import', pathToFileURL(path.join(root, 'test/fake-github.mjs')).href, '-e', `
      const { spawn } = require('node:child_process');
      const child = spawn(process.execPath, [...process.execArgv.slice(0, 2), ${JSON.stringify(path.join(root, 'bundle/server/index.cjs'))}], { stdio: ['pipe', 'pipe', 'inherit'] });
      child.stdout.on('data', (d) => { process.stdout.write(d); if (String(d).includes('"id":2')) child.stdin.end(); });
      child.stdin.on('error', () => {});
      child.stdin.write(${JSON.stringify(messages.map((m) => JSON.stringify({ jsonrpc: '2.0', ...m })).join('\n') + '\n')});
    `],
    { encoding: 'utf8', timeout: 20_000, env: { ...process.env, LOCALAPPDATA: cache, SAVED_PAGES_DIR: path.join(base, 'pages'), FAKE_RELEASE: release, ...env } },
  );
  const running = child.stderr.match(/RUNNING ([\d.]+)/)?.[1];
  if (running) return { version: running };
  return JSON.parse(JSON.parse(child.stdout.trim().split('\n').at(-1)).result.content[0].text);
}
const own = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;

test('downloads and runs a newer version, and keeps it for when GitHub is out of reach', () => {
  publish('9.10.0');
  assert.equal(start().version, '9.10.0');
  assert.equal(start({ FAKE_RELEASE: '' }).version, '9.10.0');
  publish('9.9.0');
  assert.equal(start().version, '9.10.0');
  publish('10.0.0');
  assert.equal(start().version, '10.0.0');
  assert.deepEqual(fs.readdirSync(path.join(cache, 'site-search')).sort(), ['current.json', 'site-search-10.0.0.cjs']);
});

test('runs its own version when there is nothing newer, no network, or updates are off', () => {
  publish(own);
  assert.deepEqual([start().version, start().updates], [own, 'up to date']);
  assert.match(start({ FAKE_RELEASE: '' }).updates, /could not check for updates: offline/);
  publish('9.0.0');
  const off = start({ AUTO_UPDATE: 'false' });
  assert.deepEqual([off.version, off.updates], [own, 'automatic updates are turned off']);
});

test('refuses a download that does not match its checksum, or has a strange version', () => {
  publish('9.0.0', 'bad', '0'.repeat(64));
  const wrong = start();
  assert.equal(wrong.version, own);
  assert.match(wrong.updates, /does not match its checksum/);
  fs.writeFileSync(path.join(release, 'latest.json'), '{"version":"../../9.0.0"}');
  assert.match(start().updates, /has no version/);
});

test('ignores a downloaded version that was changed or does not start', () => {
  publish('9.0.0');
  start();
  fs.writeFileSync(path.join(cache, 'site-search', 'site-search-9.0.0.cjs'), "process.stderr.write('RUNNING 6.6.6')");
  assert.equal(start({ FAKE_RELEASE: '' }).version, own);
  publish('9.1.0', 'throw new Error("broken")');
  const broken = start();
  assert.equal(broken.version, own);
  assert.match(broken.updates, /9\.1\.0 did not start/);
});
