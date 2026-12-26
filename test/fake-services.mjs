// Loaded into the server with --import. Replaces the network with canned answers.
const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
const PRODUCT = `# Golf Cart Battery 48V
List Price: $1,299.99
2-Year Protection Plan
$24.99
$1,010.10$1,010.10
# About this item
- Built-in 200A BMS
- [4000+ cycles](https://x.test)
## Product information
| Brand | VEVOR |
| --- | --- |
| Item Weight | 85 pounds |
| Compare | This | Other |`;

const SPARSE = '# Golf Cart Battery 48V\n# About this item\n## Product information\n| Brand | VEVOR |';

function extract(url, format) {
  const page = (raw_content, at = url) => json({ results: [{ url: at, raw_content, published_date: '2026-12-20' }], failed_results: [] });
  if (url.endsWith('/B0GOOD0001')) return page(PRODUCT);
  if (url.endsWith('/B0SPARSE01')) return page(format === 'text' ? PRODUCT : SPARSE);
  if (url.endsWith('/B0SPARSE02')) return page(SPARSE);
  if (url.endsWith('/B0ROBOT001')) return page('Enter the characters you see below');
  if (url.endsWith('/B0MOVED001')) return page(PRODUCT, 'https://www.amazon.com/dp/B0OTHER001');
  if (url.endsWith('/B0ECHO0001')) return json({ detail: { error: 'Bad key tav-secret' } }, 403);
  return json({ results: [], failed_results: [{ url, error: 'Failed to retrieve content' }] });
}

const fail = (process.env.FAKE_FAIL ?? '').split(',');

globalThis.fetch = async (url, options = {}) => {
  const { hostname, pathname, searchParams } = new URL(url);
  if (hostname === 'api.tavily.com') {
    if (fail.includes('tavily')) return json({ detail: { error: 'limit' } }, 432);
    if (options.headers.Authorization !== 'Bearer tav-secret') return json({}, 401);
    const body = JSON.parse(options.body);
    if (pathname === '/extract') return extract(body.urls[0], body.format);
    const { query, include_domains, max_results } = body;
    if (query.startsWith('"') !== Boolean(body.exact_match)) return json({}, 400);
    if (query === '"B0SEARCH01"') {
      return json({
        results: [
          { title: 'x', url: 'https://www.amazon.com/dp/B0OTHER001', content: 'B0SEARCH01', raw_content: 'wrong product' },
          { title: 'es', url: 'https://www.amazon.com/-/es/x/dp/B0SEARCH01', content: '', raw_content: '# Batería de litio' },
          { title: 'Amazon.com: Battery', url: 'https://www.amazon.com/dp/B0SEARCH01?tag=x', content: '', raw_content: PRODUCT, published_date: '2026-12-01' },
        ],
      });
    }
    if (query.startsWith('"')) return json({ results: [{ title: 'deals', url: 'https://www.amazon.com/b?node=1', content: 'list' }] });
    if (query === 'VEVOR battery') {
      return json({ results: [{ title: 'Amazon.com: VEVOR battery', url: 'https://www.amazon.com/dp/B0TITLE001', content: '# About this item\n- Long life battery' }] });
    }
    if (query === 'crash') return json({ results: [{ url: 'https://www.amazon.com/x', title: 'x' }, null] });
    const site = include_domains[0];
    return json({
      results: [
        { title: `${query} A`, url: `https://www.${site}/Thing-Name/dp/B09HM94VDS?th=1`, content: 'Was $99' },
        { title: `${query} A again`, url: `https://www.${site}/dp/B09HM94VDS`, content: 'dup' },
        { title: 'ad for A', url: `https://www.${site}/sspa/click?ie=UTF8&url=%2Fdp%2FB09HM94VDS%2Fref%3Dsspa%3Fpsc%3D1`, content: 'ad' },
        { title: 'A in Spanish', url: `https://www.${site}/-/es/Cosa/dp/B09HM94VDS`, content: 'es' },
        { title: 'ad for C', url: `https://www.${site}/sspa/click?ie=UTF8&url=%2Fdp%2FB0D1XSKZRJ%2Fref%3Dx`, content: 'ad' },
        { title: 'B', url: `https://${site}/gp/product/B0FB21526X/ref=x`, content: 'other' },
        { title: 'lookalike', url: `https://not${site}/dp/B000000000`, content: 'must be dropped' },
        { title: 'script', url: 'javascript:alert(1)', content: 'must be dropped' },
      ].slice(0, max_results),
    });
  }
  if (hostname === 'api.search.brave.com') {
    if (options.headers['X-Subscription-Token'] !== 'brave-secret') return json({}, 401);
    const site = searchParams.get('q').split('site:')[1];
    return json({ web: { results: [{ title: 'From Brave', url: `https://${site}/page`, description: 'd', extra_snippets: ['e'] }] } });
  }
  if (hostname === 'api.ebay.com' && pathname.endsWith('/oauth2/token')) {
    const expected = `Basic ${Buffer.from('id:secret').toString('base64')}`;
    if (options.headers.Authorization !== expected) return json({}, 401);
    return json({ access_token: 'token', expires_in: 7200 });
  }
  if (hostname === 'api.ebay.com') {
    if (fail.includes('ebay')) return json({}, 500);
    return json({
      itemSummaries: [
        {
          title: `ebay ${searchParams.get('q')} ${searchParams.get('filter')}`,
          itemWebUrl: 'https://www.ebay.com/itm/1',
          price: { value: '20.00', currency: 'USD' },
          condition: 'New',
          seller: { username: 's' },
        },
      ],
    });
  }
  throw new TypeError(`unexpected request to ${hostname}`);
};
