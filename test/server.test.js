// Runs the built extension file as Claude Desktop would, over stdio, with the network faked.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';

const root = path.resolve(import.meta.dirname, '..');
const KEYS = { TAVILY_API_KEY: 'tav-secret', BRAVE_API_KEY: 'brave-secret', EBAY_CLIENT_ID: 'id', EBAY_CLIENT_SECRET: 'secret' };
let dir;

before(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'site-search-'));
});
after(() => fs.rm(dir, { recursive: true }));

async function withServer(env, run) {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ['--import', pathToFileURL(path.join(root, 'test/fake-services.mjs')).href, path.join(root, 'bundle/server/app.cjs')],
    env: { ...process.env, SAVED_PAGES_DIR: path.join(dir, 'pages'), DOWNLOADS_DIR: path.join(dir, 'downloads'), ...env },
    stderr: 'ignore',
  });
  const client = new Client({ name: 'test', version: '1' });
  await client.connect(transport);
  try {
    await run(async (name, args = {}) => {
      const result = await client.callTool({ name, arguments: args });
      const text = result.content[0].text;
      return result.isError ? { error: text } : JSON.parse(text);
    }, client);
  } finally {
    await client.close();
  }
}

test('lists the same tools as the manifest', () =>
  withServer({}, async (_, client) => {
    const manifest = JSON.parse(await fs.readFile(path.join(root, 'manifest.json'), 'utf8'));
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map((t) => t.name).sort(), manifest.tools.map((t) => t.name).sort());
  }));

test('product search removes duplicates and links to other sites', () =>
  withServer(KEYS, async (call) => {
    const out = await call('search_products', { query: 'mouse', max_price: 30 });
    assert.deepEqual(out['amazon.com'].products.map((p) => p.asin), ['B09HM94VDS', 'B0D1XSKZRJ', 'B0FB21526X']);
    assert.equal(out['amazon.com'].products[1].url, 'https://www.amazon.com/dp/B0D1XSKZRJ');
    assert.match(out['amazon.com'].note, /out of date/);
    assert.equal(out.ebay.listings[0].price, '20.00 USD');
    assert.match(out.ebay.listings[0].title, /price:\[\.\.30\],priceCurrency:USD/);
  }));

test('falls back to Brave when Tavily is used up', () =>
  withServer({ ...KEYS, FAKE_FAIL: 'tavily' }, async (call) => {
    const out = await call('search_site', { query: 'q', site: 'https://www.Reddit.com/r/x' });
    assert.equal(out.source, 'Brave Search');
    assert.equal(out.site, 'reddit.com');
    assert.match(out.problems[0], /used up/);
    assert.equal(out.results.length, 1);
  }));

test('one failing source does not hide the other', async () => {
  await withServer({ ...KEYS, FAKE_FAIL: 'ebay' }, async (call) => {
    const out = await call('search_products', { query: 'q' });
    assert.match(out.ebay.problem, /500/);
    assert.equal(out['amazon.com'].products.length, 3);
  });
  await withServer({ ...KEYS, BRAVE_API_KEY: '', FAKE_FAIL: 'tavily' }, async (call) => {
    const out = await call('search_products', { query: 'q' });
    assert.match(out['amazon.com'].problem, /used up/);
    assert.equal(out.ebay.listings.length, 1);
  });
});

const TAVILY_ONLY = { TAVILY_API_KEY: 'tav-secret' };

test('looks up a product from its page', () =>
  withServer(TAVILY_ONLY, async (call) => {
    const out = await call('get_amazon_product', { product: 'https://www.amazon.co.uk/x/dp/B0GOOD0001/ref=y' });
    assert.equal(out.link, 'https://www.amazon.co.uk/dp/B0GOOD0001');
    assert.equal(out.title, 'Golf Cart Battery 48V');
    assert.equal(out.price, '$1,010.10');
    assert.deepEqual(out.features, ['Built-in 200A BMS', '4000+ cycles']);
    assert.deepEqual(out.specs, { Brand: 'VEVOR', 'Item Weight': '85 pounds' });
    assert.equal(out.source, 'Tavily Extract');
    assert.equal(out.page_dated, '2026-12-20');
    assert.match(out.checked, /^\d{4}-/);
    assert.match((await call('get_amazon_product', { product: 'https://evil.com/dp/B0GOOD0001' })).error, /not an Amazon/);
  }));

test('falls back to searching for the ASIN, then the title, and needs the ASIN in the link', () =>
  withServer(TAVILY_ONLY, async (call) => {
    const filled = await call('get_amazon_product', { product: 'B0SPARSE01' });
    assert.equal(filled.source, 'Tavily Extract');
    assert.equal(filled.price, '$1,010.10');
    assert.equal(filled.filled_from.price, 'Tavily Extract as plain text');
    assert.equal(filled.missing, undefined);
    const partial = await call('get_amazon_product', { product: 'B0SPARSE02' });
    assert.deepEqual(partial.missing, ['price', 'features']);
    assert.match(partial.note, /No price could be read/);
    assert.equal(JSON.parse((await call('read_lookup_log', { asin: 'B0SPARSE02' })).log).steps.length, 4);

    const byAsin = await call('get_amazon_product', { product: 'b0search01' });
    assert.equal(byAsin.source, 'Tavily search for the ASIN');
    assert.equal(byAsin.title, 'Golf Cart Battery 48V');
    assert.equal(byAsin.page_dated, '2026-12-01');
    assert.match(byAsin.earlier_problems[0], /Failed to retrieve content/);
    const byTitle = await call('get_amazon_product', { product: 'B0TITLE001', title: 'VEVOR battery' });
    assert.equal(byTitle.source, 'Tavily search for the title');
    assert.equal(byTitle.title, 'VEVOR battery');
    assert.equal(byTitle.price, null);
    assert.match(byTitle.page_text, /Long life/);
    assert.match((await call('get_amazon_product', { product: 'B0WRONG001', title: 'VEVOR battery' })).error, /search for the title: 1 results, none with B0WRONG001/);
  }));

test('a failed lookup gives every real reason and logs the requests and raw responses', () =>
  withServer(TAVILY_ONLY, async (call) => {
    assert.match((await call('read_lookup_log', { asin: 'B0NEVER001' })).error, /no failed or incomplete lookup/);
    const { error } = await call('get_amazon_product', { product: 'B0MISSING1' });
    assert.match(error, /Tavily Extract: Tavily could not get the page: "Failed to retrieve content"/);
    assert.match(error, /search for the ASIN: 1 results, none with B0MISSING1/);
    assert.match(error, /Title search: skipped/);
    const { steps } = JSON.parse((await call('read_lookup_log', { asin: 'B0MISSING1' })).log);
    assert.deepEqual(steps.map((s) => s.request.url), ['https://api.tavily.com/extract', 'https://api.tavily.com/search']);
    assert.deepEqual(JSON.parse(steps[0].request.body).urls, ['https://www.amazon.com/dp/B0MISSING1']);
    assert.match(steps[0].response.body, /Failed to retrieve content/);

    assert.match((await call('get_amazon_product', { product: 'B0ROBOT001' })).error, /robot check/);
    assert.match((await call('get_amazon_product', { product: 'B0MOVED001' })).error, /different page/);

    const echoed = await call('get_amazon_product', { product: 'B0ECHO0001' });
    assert.match(echoed.error, /error 403.*It said: "Bad key \[key hidden\]"/);
    const { log } = await call('read_lookup_log');
    assert.match(log, /B0ECHO0001/);
    assert.match(log, /Bearer \[key hidden\]/);
    assert.doesNotMatch(log + echoed.error, /tav-secret/);
  }));

test('a lookup still gives the real error when the log cannot be written', async () => {
  const file = path.join(dir, 'a-file');
  await fs.writeFile(file, '');
  await withServer({ ...TAVILY_ONLY, SAVED_PAGES_DIR: file }, async (call) => {
    const { error } = await call('get_amazon_product', { product: 'B0MISSING1' });
    assert.match(error, /Failed to retrieve content/);
    assert.match(error, /log could not be saved/);
  });
});

test('bad keys and missing keys give useful messages without showing the key', async () => {
  await withServer({ TAVILY_API_KEY: 'wrong-key' }, async (call) => {
    const { error } = await call('search_site', { query: 'q', site: 'amazon.com' });
    assert.match(error, /key was rejected/);
    assert.doesNotMatch(error, /wrong-key/);
  });
  // Claude Desktop can pass unfilled settings through as literal placeholders.
  await withServer({ TAVILY_API_KEY: '${user_config.tavily_api_key}' }, async (call) => {
    assert.match((await call('search_site', { query: 'q', site: 'amazon.com' })).error, /No search key/);
    assert.equal((await call('check_setup')).web_search, 'not set up');
  });
});

test('rejects bad input and hides internal errors', () =>
  withServer(KEYS, async (call) => {
    assert.match((await call('search_site', { query: 'q', site: 'not a site' })).error, /not a website address/);
    assert.match((await call('search_site', { query: 'crash', site: 'amazon.com' })).error, /Something went wrong/);
  }));

test('reads saved pages, newest first, and nothing outside the folder', () =>
  withServer({}, async (call) => {
    assert.deepEqual((await call('list_saved_pages')).pages, []);
    assert.match((await call('read_saved_page')).error, /No pages are saved/);
    const pages = path.join(dir, 'pages');
    await fs.writeFile(path.join(dir, 'private.txt'), 'private');
    await fs.symlink(path.join(dir, 'private.txt'), path.join(pages, 'link.txt'));
    await fs.writeFile(path.join(pages, 'old.txt'), 'x'.repeat(25_000));
    await fs.utimes(path.join(pages, 'old.txt'), 1, 1);
    await fs.writeFile(path.join(pages, 'new.html'), '<title>T</title><p>Hello</p>');
    assert.deepEqual((await call('list_saved_pages')).pages.map((p) => p.file), ['new.html', 'old.txt']);
    assert.equal((await call('read_saved_page')).text, 'Hello');
    const long = await call('read_saved_page', { file: 'old.txt' });
    assert.equal(long.next_offset, 20_000);
    assert.equal((await call('read_saved_page', { file: 'old.txt', offset: 20_000 })).text.length, 5_000);
    await fs.mkdir(path.join(dir, 'downloads'));
    await fs.writeFile(path.join(dir, 'downloads', 'claude-page-Dock-20261226.html'), '<title>D</title><p>Dock</p>');
    await fs.writeFile(path.join(dir, 'downloads', 'bank.html'), 'private');
    assert.equal((await call('list_saved_pages')).pages.length, 3);
    assert.equal((await call('read_saved_page')).text, 'Dock');
    assert.match((await call('read_saved_page', { file: 'bank.html' })).error, /no saved page/);
    for (const file of ['../private.txt', path.join(dir, 'private.txt'), 'link.txt']) {
      assert.match((await call('read_saved_page', { file })).error, /no saved page/);
    }
  }));

test('works with a client that speaks the older protocol', async () => {
  const { spawn } = await import('node:child_process');
  const child = spawn(process.execPath, [path.join(root, 'bundle/server/app.cjs')], { stdio: ['pipe', 'pipe', 'ignore'] });
  const send = (message) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
  let output = '';
  child.stdout.on('data', (chunk) => {
    output += chunk;
    if (output.includes('"id":2')) child.stdin.end();
  });
  send({ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'old', version: '1' } } });
  send({ method: 'notifications/initialized' });
  send({ id: 2, method: 'tools/list' });
  await new Promise((resolve) => child.on('exit', resolve));
  const [init, list] = output.trim().split('\n').map((line) => JSON.parse(line));
  assert.equal(init.result.protocolVersion, '2025-06-18');
  assert.equal(list.result.tools.length, 7);
});
