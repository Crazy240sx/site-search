// Loaded into the extension with --import. Serves files from FAKE_RELEASE in place of GitHub.
import fs from 'node:fs';
import path from 'node:path';

globalThis.fetch = async (url) => {
  const prefix = 'https://raw.githubusercontent.com/Crazy240sx/site-search/main/release/';
  if (!process.env.FAKE_RELEASE || !url.startsWith(prefix)) throw new TypeError('offline');
  const file = path.join(process.env.FAKE_RELEASE, url.slice(prefix.length));
  return fs.existsSync(file) ? new Response(fs.readFileSync(file)) : new Response('', { status: 404 });
};
