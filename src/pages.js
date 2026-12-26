import fs from 'node:fs/promises';
import path from 'node:path';
import * as cheerio from 'cheerio';
import { UserError, asinFromUrl } from './util.js';

const PAGE_TYPES = new Set(['.html', '.htm', '.mhtml', '.mht', '.txt']);
const MAX_BYTES = 40 * 1024 * 1024;

// What the "Save for Claude" button calls its files. Nothing else in Downloads is listed or read.
const BUTTON_FILE = /^claude-page-.*\.html$/i;

async function filesIn(dir, wanted) {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  const files = await Promise.all(
    entries.filter((e) => e.isFile() && wanted(e.name)).map(async (e) => {
      const full = path.join(dir, e.name);
      const stat = await fs.stat(full).catch(() => null);
      return stat && { file: e.name, saved: stat.mtime.toISOString(), bytes: stat.size, full };
    }),
  );
  return files.filter(Boolean);
}

/** Newest first. Creates the saved pages folder on first use so the user has somewhere to save to. */
async function findPages({ savedPagesDir, downloadsDir }) {
  await fs.mkdir(savedPagesDir, { recursive: true });
  const saved = await filesIn(savedPagesDir, (name) => PAGE_TYPES.has(path.extname(name).toLowerCase()));
  const clicked = await filesIn(downloadsDir, (name) => BUTTON_FILE.test(name)).catch(() => []);
  return [...saved, ...clicked].sort((a, b) => b.saved.localeCompare(a.saved));
}

export async function listPages(config) {
  return (await findPages(config)).map(({ full, ...page }) => page);
}

/** Read one page. The name must match a listed file, so nothing else can be opened. */
export async function readPage(config, file) {
  const pages = await findPages(config);
  const page = file ? pages.find((p) => p.file === file) : pages[0];
  if (!page) {
    throw new UserError(
      file
        ? `There is no saved page called "${file}".`
        : `No pages are saved yet. Use the Save for Claude button, or save a page into ${config.savedPagesDir}.`,
    );
  }
  if (page.bytes > MAX_BYTES) throw new UserError(`"${page.file}" is too large to read.`);
  const bytes = await fs.readFile(page.full);
  return { file: page.file, saved: page.saved, ...parsePage(bytes, path.extname(page.file).toLowerCase()) };
}

export function parsePage(bytes, extension) {
  if (extension === '.txt') return { text: bytes.toString('utf8').trim() };
  if (extension.startsWith('.mht')) {
    const { html, url } = htmlFromMhtml(bytes);
    return parseHtml(html, url);
  }
  return parseHtml(decodeHtml(bytes));
}

function decodeHtml(bytes, charset) {
  const head = bytes.subarray(0, 2048).toString('latin1');
  const label = charset ?? head.match(/<meta[^>]+charset=["']?([\w-]+)/i)?.[1] ?? 'utf-8';
  try {
    return new TextDecoder(label).decode(bytes);
  } catch {
    return bytes.toString('utf8');
  }
}

/** Pull the main HTML part out of a "single file" save from Chrome or Edge. */
function htmlFromMhtml(bytes) {
  const raw = bytes.toString('latin1');
  const boundary = raw.match(/boundary="?([^"\r\n;]+)"?/i)?.[1];
  const parts = boundary ? raw.split(`--${boundary}`).slice(1) : [];
  for (const part of parts) {
    const split = part.match(/\r?\n\r?\n/);
    if (!split) continue;
    const headers = part.slice(0, split.index).replace(/\r?\n[ \t]+/g, ' ');
    if (!/content-type:\s*text\/html/i.test(headers)) continue;
    const body = part.slice(split.index + split[0].length);
    const encoding = headers.match(/content-transfer-encoding:\s*([\w-]+)/i)?.[1]?.toLowerCase();
    let content = Buffer.from(body, 'latin1');
    if (encoding === 'base64') content = Buffer.from(body, 'base64');
    if (encoding === 'quoted-printable') {
      const decoded = body
        .replace(/=\r?\n/g, '')
        .replace(/=([0-9A-F]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
      content = Buffer.from(decoded, 'latin1');
    }
    return {
      html: decodeHtml(content, headers.match(/charset="?([\w-]+)/i)?.[1]),
      url: headers.match(/content-location:\s*(\S+)/i)?.[1],
    };
  }
  throw new UserError('That file does not contain a web page that can be read.');
}

const clean = (text) => text.replace(/[\u200e\u200f]/g, '').replace(/\s+/g, ' ').trim();

export function parseHtml(html, knownUrl) {
  const $ = cheerio.load(html);
  // Chrome and Edge write this comment at the top of pages they save.
  const savedFrom = html.slice(0, 4096).match(/<!--\s*saved from url=\(\d+\)(\S+)\s*-->/i)?.[1];
  const url = knownUrl ?? savedFrom ?? $('link[rel="canonical"]').attr('href') ?? null;
  const title = clean($('title').first().text()) || null;

  const product = amazonProduct($, url) ?? structuredProduct($);

  $('script, style, noscript, template, svg, iframe, nav, [aria-hidden="true"]').remove();
  $('header, footer').not('article *, main *').remove();
  // Amazon menus, and the places it shows the signed-in user's name and delivery address.
  $('#navbar, #nav-belt, #nav-main, #navFooter, #skiplink').remove();
  $('#glow-ingress-block, #contextualIngressPt, #contextualIngressPtLabel').remove();
  $('br').replaceWith('\n');
  $('p, div, li, tr, h1, h2, h3, h4, h5, h6, section, article, table, ul, ol, dt, dd').append('\n');
  $('td, th').append(' ');
  // Shops repeat long blocks (Amazon prints its protection plan terms up to eight times). Keep the first copy.
  const seen = new Set();
  const isRepeat = (line) => line.length > 60 && (seen.has(line) || !seen.add(line));
  const text = $('body')
    .text()
    .split('\n')
    .map(clean)
    .filter((line) => line && !isRepeat(line))
    .join('\n');

  return { url, title, ...(product && { product }), text };
}

function amazonProduct($, url) {
  const name = clean($('#productTitle').first().text());
  if (!name) return null;
  const first = (...selectors) => {
    for (const selector of selectors) {
      const text = clean($(selector).first().text());
      if (text) return text;
    }
    return undefined;
  };
  const asin =
    (url && asinFromUrl(url)) || asinFromUrl($('link[rel="canonical"]').attr('href') ?? '') || $('input#ASIN').attr('value');
  return {
    name,
    asin: asin || undefined,
    price: first(
      '#corePriceDisplay_desktop_feature_div .priceToPay .a-offscreen',
      '#corePriceDisplay_desktop_feature_div .priceToPay',
      '#corePrice_feature_div .a-price .a-offscreen',
      '#priceblock_ourprice',
    ),
    rating: first('#acrPopover .a-icon-alt', '#averageCustomerReviews .a-icon-alt'),
    reviews: first('#acrCustomerReviewText'),
    availability: first('#availability span', '#availability'),
    brand: first('#bylineInfo'),
    features: $('#feature-bullets li')
      .map((_, li) => clean($(li).text()))
      .get()
      .filter(Boolean),
  };
}

/** schema.org Product data, which many shops include in their pages. */
function structuredProduct($) {
  for (const element of $('script[type="application/ld+json"]').get()) {
    let data;
    try {
      data = JSON.parse($(element).text());
    } catch {
      continue;
    }
    const nodes = [data].flat().flatMap((n) => [n, ...[n?.['@graph'] ?? []].flat()]);
    const found = nodes.find((n) => [n?.['@type']].flat().includes('Product'));
    if (!found) continue;
    const offer = [found.offers ?? []].flat()[0];
    const price = offer?.price ?? offer?.lowPrice;
    return {
      name: found.name,
      brand: found.brand?.name ?? found.brand,
      price: price === undefined ? undefined : `${price} ${offer.priceCurrency ?? ''}`.trim(),
      availability: offer?.availability?.split('/').pop(),
      rating: found.aggregateRating?.ratingValue,
      reviews: found.aggregateRating?.reviewCount,
    };
  }
  return null;
}
