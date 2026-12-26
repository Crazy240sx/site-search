/* Reads product details out of the Markdown or plain text that search services return for a product page. */

// Main headings on Amazon product pages that are not the product's name.
const NOT_A_NAME =
  /^(about this item|product (information|description|details|specifications?)|additional information|delivery & support|purchase options.*|from the (brand|manufacturer)|customer reviews|(more )?results|browse by .*|sorry.*|image unavailable|amazon\.com)$/i;
const PRICE = /(?:US)?[$£€]\s?\d[\d,]*(?:\.\d{2})?|\b(?:USD|EUR|GBP|CAD)\s?\d[\d,]*(?:\.\d{2})?/g;
// Product pages are full of other prices. These words just before or after an amount rule it out.
const NOT_BEFORE = /list( price)?:|typical|\bwas\b|\bplan\b|protection|gift card|get a|coupon|\bsave\b|shipping|orders? over|delivery on|bundle|used|renewed|(up to|from|apply)\s*$/i;
const NOT_AFTER = /^\s*(\/|per\b|a month|month|off\b|gift card|coupon|of items|shipping)/i;
const NAME_AREA_ENDS = /about this item|products related|frequently bought|\bsponsored\b|bundles with this item|newer model of this item|deals on related/i;

const clean = (text) =>
  text
    .replace(/!\[[^\]]*\]\((?:[^()]|\([^()]*\))*\)/g, '')
    .replace(/\[([^\]]*)\]\((?:[^()]|\([^()]*\))*\)/g, '$1')
    .replace(/[\u200e\u200f]/g, '')
    .replace(/\\([_*[\]|])/g, '$1')
    .replace(/\*\*|__/g, '')
    .replace(/\s+/g, ' ')
    .trim();

/** The reason a page is not a usable product page, or null. */
export function whyNotProduct(text) {
  const start = text.slice(0, 5_000);
  if (/enter the characters you see|not a robot|api-services-support@amazon|click the button below to continue shopping/i.test(start)) {
    return 'Amazon showed a robot check instead of the product page';
  }
  if (/looking for something\?[\s\S]{0,200}not a functioning page|page not found|dogs of amazon/i.test(start)) {
    return 'Amazon says this page does not exist';
  }
  return text.trim() ? null : 'the page was empty';
}

export function parseProduct(text, knownTitle) {
  const lines = text.split(/\r?\n/).map((raw) => {
    const level = raw.match(/^\s*(#{1,6})\s/)?.[1].length ?? 0;
    return { level, text: clean(raw.replace(/^\s*#{1,6}\s+/, '')) };
  });
  const name = lines.find((l) => l.level === 1 && l.text && !NOT_A_NAME.test(l.text))?.text;
  const title = name ?? (knownTitle?.replace(/^Amazon\.\S+\s*:\s*/, '') || null);
  const flat = lines.map((l) => l.text).filter(Boolean).join('\n');
  const nameAt = title ? flat.indexOf(title) : -1;

  const { 'Customer Reviews': reviews, ...specs } = readSpecs(lines);
  const stars = reviews?.match(/\d(?:\.\d)? out of 5 stars/)?.[0];
  const count = reviews?.match(/\(([\d,]+)\)/)?.[1];
  const about = section(lines, /^about this item$/i);
  const description = section(lines, /^product description$/i);
  const aboutList = bullets(about.lines);
  // Without Markdown there are no bullet marks, so take the long lines.
  const features = aboutList.length || about.marked ? aboutList : about.lines.filter((l) => l.length > 30).slice(0, 15);

  return {
    title,
    price: readPrice(flat, title),
    ...(/no featured offers available/i.test(flat)
      ? { availability: 'No featured offers available when this page was read' }
      : /consider these available items|currently unavailable/i.test(flat.slice(0, Math.max(nameAt, 0) + 2_000)) && {
          availability: 'Probably unavailable: Amazon was showing other items instead when this page was read',
        }),
    ...(stars && { rating: count ? `${stars} (${count} reviews)` : stars }),
    features: features.length ? features : bullets(description.lines),
    ...(!features.length && description.lines.length && { description: description.lines.join('\n').slice(0, 1_500) }),
    specs,
    ...(specs.ASIN && { page_asin: specs.ASIN }),
    page_text: flat.slice(Math.max(nameAt, 0)),
  };
}

/** The lines under a heading, up to the next heading of the same kind. */
function section(lines, heading) {
  const start = lines.findIndex((l) => heading.test(l.text));
  if (start < 0) return { lines: [], marked: false };
  const marked = lines[start].level > 0;
  const found = [];
  for (const line of lines.slice(start + 1)) {
    if (line.level && line.level <= 2) break;
    if (/^(› ?)?see more( product details)?$|^report an issue|^there is a newer model|^products related|^product description$|^product information$/i.test(line.text)) break;
    if (line.text) found.push(line.text);
  }
  return { lines: found, marked };
}

const bullets = (lines) => lines.map((l) => l.match(/^[-*•]\s+(.{5,})$/)?.[1]).filter(Boolean).slice(0, 15);

/** Two-column table rows. Wider tables compare several products, so they are skipped. */
function readSpecs(lines) {
  const specs = {};
  for (const { text } of lines) {
    const cells = text.match(/^\|(.+)\|$/)?.[1].split('|').map((cell) => cell.trim().replace(/\s*See more$/, ''));
    if (cells?.length !== 2 || !cells[0] || !cells[1] || /^[-: ]+$/.test(cells[0])) continue;
    if (cells[0].length > 60 || cells[1].length > 500 || Object.keys(specs).length >= 60) continue;
    if (!Object.hasOwn(specs, cells[0])) specs[cells[0]] = cells[1];
  }
  return specs;
}

/** The first amount after the product's name that is not some other price. Null when in doubt. */
function readPrice(flat, title) {
  if (!title) return null;
  for (let at = flat.indexOf(title); at >= 0; at = flat.indexOf(title, at + title.length)) {
    let area = flat.slice(at + title.length, at + title.length + 2_500);
    const end = area.search(NAME_AREA_ENDS);
    if (end >= 0) area = area.slice(0, end);
    let previous = 0;
    for (const match of area.matchAll(PRICE)) {
      // Words left over from the previous amount's own line belong to that amount.
      const between = area.slice(previous, match.index);
      const before = (previous && between.includes('\n') ? between.slice(between.indexOf('\n')) : between).slice(-45);
      previous = match.index + match[0].length;
      if (!NOT_BEFORE.test(before) && !NOT_AFTER.test(area.slice(previous, previous + 30))) return match[0];
    }
  }
  return null;
}
