import { UserError, fetchJson, isOnSite } from './util.js';

/*
 * A web search provider is { name, search(query, site, limit, options) } and resolves to
 * [{ title, url, snippet, content?, published? }]. Options, all optional:
 *   exact   return only pages that contain the query word for word
 *   full    also return the page's full text as content, where the service has it
 *   record  called with each request and raw response, for the lookup log
 * To add one, write a function like these and list it in webProviders().
 */

function tavily(key) {
  const post = (path, body, options) =>
    fetchJson(
      'Tavily',
      `https://api.tavily.com/${path}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
        body: JSON.stringify(body),
      },
      { secret: key, ...options },
    );

  return {
    name: 'Tavily',
    async search(query, site, limit, { exact, full, record } = {}) {
      const data = await post(
        'search',
        {
          query: exact ? `"${query}"` : query,
          include_domains: [site],
          max_results: limit,
          search_depth: 'basic',
          ...(exact && { exact_match: true }),
          ...(full && { include_raw_content: true, include_published_date: true }),
        },
        { record },
      );
      return (data.results ?? []).map((r) => ({
        title: r.title,
        url: r.url,
        snippet: r.content ?? '',
        ...(full && { content: r.raw_content ?? '', published: r.published_date ?? null }),
      }));
    },
    /** Tavily's copy of one page. format is markdown or text, depth is basic or advanced. Fails with the reason Tavily gives. */
    async extract(url, { record, format = 'markdown', depth = 'basic' } = {}) {
      const data = await post(
        'extract',
        { urls: [url], extract_depth: depth, format, include_published_date: true, timeout: 30 },
        { record, timeoutMs: 40_000 },
      );
      const page = data.results?.[0];
      if (!page?.raw_content?.trim()) {
        const reason = data.failed_results?.[0]?.error;
        throw new UserError(reason ? `Tavily could not get the page: "${reason}"` : 'Tavily returned no page and gave no reason.');
      }
      return { url: page.url, content: page.raw_content, published: page.published_date ?? null };
    },
  };
}

function brave(key) {
  return {
    name: 'Brave Search',
    async search(query, site, limit, { exact, record } = {}) {
      const params = new URLSearchParams({
        q: `${exact ? `"${query}"` : query} site:${site}`,
        count: String(limit),
        text_decorations: 'false',
      });
      const data = await fetchJson(
        'Brave Search',
        `https://api.search.brave.com/res/v1/web/search?${params}`,
        { headers: { Accept: 'application/json', 'X-Subscription-Token': key } },
        { secret: key, record },
      );
      return (data.web?.results ?? []).map((r) => ({
        title: r.title,
        url: r.url,
        snippet: [r.description, ...(r.extra_snippets ?? [])].filter(Boolean).join('\n'),
      }));
    },
  };
}

export function webProviders(config) {
  return [config.tavilyKey && tavily(config.tavilyKey), config.braveKey && brave(config.braveKey)].filter(Boolean);
}

export const NO_KEY =
  'No search key is set. Add a free Tavily key (tavily.com, no card needed) in the Site Search extension settings. Pages the user saves can be read without a key.';

/** Search one site. Falls through to the next provider when one fails. */
export async function searchSite(providers, query, site, limit) {
  if (providers.length === 0) {
    throw new UserError(NO_KEY);
  }
  const problems = [];
  for (const provider of providers) {
    try {
      const results = await provider.search(query, site, limit);
      return {
        provider: provider.name,
        results: results.filter((r) => isOnSite(r.url, site)).slice(0, limit),
        problems,
      };
    } catch (error) {
      if (!(error instanceof UserError)) throw error;
      problems.push(error.message);
    }
  }
  throw new UserError(problems.join(' '));
}

/** eBay's official Browse API. */
export function ebay(config) {
  if (!config.ebayClientId || !config.ebayClientSecret) return null;
  let token = null;

  async function getToken() {
    if (token && Date.now() < token.expiresAt) return token.value;
    const basic = Buffer.from(`${config.ebayClientId}:${config.ebayClientSecret}`).toString('base64');
    const data = await fetchJson('eBay', 'https://api.ebay.com/identity/v1/oauth2/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Authorization: `Basic ${basic}` },
      body: new URLSearchParams({
        grant_type: 'client_credentials',
        scope: 'https://api.ebay.com/oauth/api_scope',
      }).toString(),
    });
    token = { value: data.access_token, expiresAt: Date.now() + (Number(data.expires_in) - 60) * 1000 };
    return token.value;
  }

  return {
    async search(query, limit, maxPrice) {
      const params = new URLSearchParams({ q: query, limit: String(limit) });
      if (maxPrice !== undefined) params.set('filter', `price:[..${maxPrice}],priceCurrency:USD`);
      const data = await fetchJson('eBay', `https://api.ebay.com/buy/browse/v1/item_summary/search?${params}`, {
        headers: { Authorization: `Bearer ${await getToken()}`, 'X-EBAY-C-MARKETPLACE-ID': 'EBAY_US' },
      });
      return (data.itemSummaries ?? []).map((item) => ({
        title: item.title,
        url: item.itemWebUrl,
        price: item.price ? `${item.price.value} ${item.price.currency}` : undefined,
        condition: item.condition,
        seller: item.seller?.username,
      }));
    },
  };
}
