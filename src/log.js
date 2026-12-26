import fs from 'node:fs/promises';
import path from 'node:path';
import { UserError } from './util.js';

const KEEP = 20;
const MAX_BODY = 200_000;
const logDir = (savedPagesDir) => path.join(savedPagesDir, 'Lookup logs');

/** File names start with the time, so sorting by name sorts by age. */
async function listLogs(dir) {
  const names = await fs.readdir(dir).catch(() => []);
  return names.filter((name) => /^\d{4}-[\dTZ-]+-[A-Z0-9]{10}\.json$/.test(name)).sort().reverse();
}

/** Save the requests and raw responses of one lookup. Returns the file's path. */
export async function writeLookupLog(savedPagesDir, asin, steps) {
  const dir = logDir(savedPagesDir);
  await fs.mkdir(dir, { recursive: true });
  const time = new Date().toISOString();
  const file = path.join(dir, `${time.replace(/[:.]/g, '-')}-${asin}.json`);
  const trimmed = steps.map((step) => {
    const body = step.response?.body;
    if (!body || body.length <= MAX_BODY) return step;
    return { ...step, response: { ...step.response, body: body.slice(0, MAX_BODY), cut_from_characters: body.length } };
  });
  await fs.writeFile(file, JSON.stringify({ time, asin, steps: trimmed }, null, 2));
  for (const old of (await listLogs(dir)).slice(KEEP)) await fs.unlink(path.join(dir, old));
  return file;
}

export async function readLookupLog(savedPagesDir, asin) {
  const dir = logDir(savedPagesDir);
  const name = (await listLogs(dir)).find((n) => !asin || n.endsWith(`-${asin}.json`));
  if (!name) throw new UserError(`There is no failed or incomplete lookup in the log${asin ? ` for ${asin}` : ''}.`);
  return { file: path.join(dir, name), text: await fs.readFile(path.join(dir, name), 'utf8') };
}
