// Builds the extension folder (bundle/), the files the extension updates itself from (release/),
// and the "Save for Claude" page.
import crypto from 'node:crypto';
import fs from 'node:fs';
import { build } from 'esbuild';

const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
const common = { bundle: true, platform: 'node', target: 'node20', format: 'cjs', legalComments: 'eof' };

fs.rmSync('bundle', { recursive: true, force: true });
fs.rmSync('release', { recursive: true, force: true });
fs.mkdirSync('release');

await build({ ...common, entryPoints: ['src/index.js'], minify: true, outfile: 'bundle/server/app.cjs' });
await build({ ...common, entryPoints: ['src/loader.js'], external: ['./app.cjs'], outfile: 'bundle/server/index.cjs' });

const manifest = JSON.parse(fs.readFileSync('manifest.json', 'utf8'));
fs.writeFileSync('bundle/manifest.json', JSON.stringify({ ...manifest, version: pkg.version }, null, 2));

const app = fs.readFileSync('bundle/server/app.cjs');
fs.writeFileSync(`release/site-search-${pkg.version}.cjs`, app);
const sha256 = crypto.createHash('sha256').update(app).digest('hex');
fs.writeFileSync('release/latest.json', `${JSON.stringify({ version: pkg.version, sha256 }, null, 2)}\n`);

const button = await build({ entryPoints: ['src/save-button.js'], minify: true, charset: 'utf8', target: 'es2020', write: false });
const bookmark = `javascript:${encodeURIComponent(button.outputFiles[0].text.trim())}`;
const page = fs.readFileSync('src/save-button-page.html', 'utf8').replace('__BOOKMARK__', () => bookmark.replace(/'/g, '%27'));
fs.writeFileSync('save-for-claude.html', page);
