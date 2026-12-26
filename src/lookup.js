import { writeLookupLog } from './log.js';
import { parseProduct, whyNotProduct } from './product-text.js';
import { NO_KEY } from './providers.js';
import { UserError, asinFromUrl } from './util.js';

const PAGE_TEXT_CHARS = 4_000;

/**
 * Look one product up: the page itself through Tavily Extract, then a search for the ASIN, then a
 * search for the title. Only a page whose link has this ASIN is accepted. Extract often drops the
 * price and features from Amazon pages, so other forms of the same page are tried to fill those in.
 * When every step fails, the error gives each step's reason. The exact requests and raw responses
 * are saved to the log when a lookup fails or comes back incomplete.
 */
export async function lookUpProduct({ providers, asin, host, title, savedPagesDir }) {
  if (providers.length === 0) throw new UserError(NO_KEY);
  const link = `https://www.${host}/dp/${asin}`;
  const log = [];
  const problems = [];

  const attempt = async (step, run) => {
    try {
      const page = await run((entry) => log.push({ step, ...entry }));
      const text = page.content || page.snippet;
      return { step, published: page.published ?? null, ...parseProduct(text, page.title ?? title) };
    } catch (error) {
      if (!(error instanceof UserError)) console.error(error);
      problems.push(`${step}: ${error.message}`);
      return null;
    }
  };

  const extract = (provider, label, options) =>
    attempt(`${provider.name} ${label}`, async (record) => {
      const found = await provider.extract(link, { record, ...options });
      if (asinFromUrl(found.url) !== asin) throw new UserError(`it returned a different page, ${found.url}`);
      const reason = whyNotProduct(found.content);
      if (reason) throw new UserError(reason);
      return found;
    });

  const search = (provider, label, query, exact) =>
    attempt(`${provider.name} search for the ${label}`, async (record) => {
      const results = await provider.search(query, host, 10, { exact, full: true, record });
      const matches = results.filter((r) => asinFromUrl(r.url) === asin);
      if (!matches.length) throw new UserError(`${results.length} results, none with ${asin} in the link`);
      const usable = matches.filter((r) => !whyNotProduct(r.content || r.snippet));
      if (!usable.length) throw new UserError(whyNotProduct(matches[0].content || matches[0].snippet));
      // Translated copies have a path like /-/es/. Use one only when there is nothing else.
      return usable.find((r) => !/\/-\/[a-z]{2}(_[A-Z]{2})?\//.test(r.url)) ?? usable[0];
    });

  const saveLog = async () => {
    try {
      return `The exact requests and raw responses are in ${await writeLookupLog(savedPagesDir, asin, log)} (read_lookup_log shows them).`;
    } catch (error) {
      return `The log could not be saved: ${error.message}`;
    }
  };

  const extractors = providers.filter((p) => p.extract);
  let product = null;
  for (const provider of extractors) product ??= await extract(provider, 'Extract');
  const extracted = Boolean(product);
  for (const provider of providers) product ??= await search(provider, 'ASIN', asin, true);
  if (title) for (const provider of providers) product ??= await search(provider, 'title', title, false);

  if (!product) {
    throw new UserError(
      [
        `Could not look up ${asin}.`,
        ...problems.map((problem) => `- ${problem}`),
        ...(title ? [] : ["- Title search: skipped, because no title was given. Try again with the product's name as title."]),
        await saveLog(),
        `Or ask the user to open ${link}, click their Save for Claude bookmark (or save the page into ${savedPagesDir}), and use read_saved_page.`,
      ].join('\n'),
    );
  }

  const { step, published, page_text, page_asin, ...details } = product;
  const filledFrom = {};
  if (extracted) {
    const name = title ?? details.title;
    const more = [
      ...extractors.flatMap((p) => [
        () => extract(p, 'Extract as plain text', { format: 'text' }),
        () => extract(p, 'Extract (advanced)', { depth: 'advanced' }),
      ]),
      ...(name ? providers.map((p) => () => search(p, 'title', name, false)) : []),
    ];
    for (const run of more) {
      if (details.price && details.features.length) break;
      const other = await run();
      for (const field of ['price', 'features']) {
        if (other?.[field]?.length && !details[field]?.length) {
          details[field] = other[field];
          filledFrom[field] = other.step;
        }
      }
      if (other?.availability?.startsWith('No featured offers')) details.availability = other.availability;
    }
  }

  // The site asks not to be read automatically, so this is a link for the user to open.
  const priceHistory = host === 'amazon.com' && `https://camelcamelcamel.com/product/${asin}`;
  const missing = ['title', 'price', 'features', 'specs'].filter((f) => !details[f] || !Object.keys(details[f]).length);
  return {
    asin,
    link,
    ...details,
    ...(priceHistory && { price_history_for_user_to_open: priceHistory }),
    source: step,
    ...(Object.keys(filledFrom).length && { filled_from: filledFrom }),
    checked: new Date().toISOString(),
    page_dated: published,
    note: `${missing.includes('price') ? `No price could be read. For the price, ask the user to open the link and click their Save for Claude bookmark. ` : ''}Price and stock can change. Give the date and the link with them.`,
    ...(page_asin && page_asin !== asin && {
      warning: `The page text names a different ASIN, ${page_asin}, so this may be another version of the product.`,
    }),
    ...(missing.length && { missing, page_text: page_text.slice(0, PAGE_TEXT_CHARS), log: await saveLog() }),
    ...(problems.length && { earlier_problems: problems }),
  };
}
