import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parsePage } from '../src/pages.js';

const AMAZON = `<!DOCTYPE html>
<!-- saved from url=(0040)https://www.amazon.com/Thing/dp/B09HM94VDS -->
<html><head><meta charset="utf-8"><title>Amazon.com: Thing</title></head><body>
<header id="navbar">Deliver to Pat, Springfield 12345</header><div id="contextualIngressPt">Deliver to Pat - Springfield</div>
<span id="productTitle">  Thing Café Mouse </span><a id="bylineInfo">Visit the Thing Store</a>
<div id="acrPopover"><span class="a-icon-alt">4.5 out of 5 stars</span></div><span id="acrCustomerReviewText">1,234 ratings</span>
<div id="corePriceDisplay_desktop_feature_div"><span class="a-price priceToPay"><span class="a-offscreen"> </span><span aria-hidden="true"><span>$</span><span>79<span>.</span></span><span>99</span></span></span></div>
<div id="availability"><span> In Stock </span></div>
<div id="feature-bullets"><ul><li>Quiet</li><li>Fast</li></ul></div>
<table><tr><td>Weight</td><td>5 oz</td></tr></table><script>var secret = 1</script></body></html>`;

function checkAmazon(page) {
  assert.equal(page.url, 'https://www.amazon.com/Thing/dp/B09HM94VDS');
  assert.deepEqual(page.product, {
    name: 'Thing Café Mouse',
    asin: 'B09HM94VDS',
    price: '$79.99',
    rating: '4.5 out of 5 stars',
    reviews: '1,234 ratings',
    availability: 'In Stock',
    brand: 'Visit the Thing Store',
    features: ['Quiet', 'Fast'],
  });
  assert.match(page.text, /Weight 5 oz/);
  assert.doesNotMatch(page.text, /Springfield|secret/);
}

test('reads an Amazon page saved as HTML', () => checkAmazon(parsePage(Buffer.from(AMAZON), '.html')));

test('reads an Amazon page saved as a single file', () => {
  const quoted = [...Buffer.from(AMAZON.replace(/<!-- saved.*-->\n/, ''))]
    .map((b) => (b > 126 || b === 61 ? `=${b.toString(16).toUpperCase().padStart(2, '0')}` : String.fromCharCode(b)))
    .join('')
    .replace(/(.{70})(?![0-9A-F]{0,2}$)/g, (line) => (/=.?$/.test(line) ? line : `${line}=\r\n`));
  const mhtml = [
    'From: <Saved by Blink>',
    'MIME-Version: 1.0',
    'Content-Type: multipart/related;\r\n\ttype="text/html";\r\n\tboundary="----Multipart--abc----"',
    '',
    '------Multipart--abc----',
    'Content-Type: text/html',
    'Content-Transfer-Encoding: quoted-printable',
    'Content-Location: https://www.amazon.com/Thing/dp/B09HM94VDS',
    '',
    quoted,
    '------Multipart--abc------',
  ].join('\r\n');
  checkAmazon(parsePage(Buffer.from(mhtml, 'latin1'), '.mhtml'));
});

test('reads schema.org product data from other shops', () => {
  const data = { '@graph': [{ '@type': 'WebPage' }, { '@type': ['Product'], name: 'Lamp', offers: [{ price: 12.5, priceCurrency: 'USD', availability: 'https://schema.org/InStock' }] }] };
  const page = parsePage(Buffer.from(`<script type="application/ld+json">{bad</script><script type="application/ld+json">${JSON.stringify(data)}</script><p>x`), '.html');
  assert.equal(page.product.name, 'Lamp');
  assert.equal(page.product.price, '12.5 USD');
  assert.equal(page.product.availability, 'InStock');
});

test('an unreadable single file gives a clear error', () => {
  assert.throws(() => parsePage(Buffer.from('junk'), '.mhtml'), /does not contain a web page/);
});

test('keeps article headings and drops the site header', () => {
  const page = parsePage(Buffer.from('<header>Menu</header><article><header><h1>Headline</h1></header><p>Body</p></article>'), '.html');
  assert.equal(page.text, 'Headline\nBody');
});

test('keeps one copy of long repeated text and every short line', () => {
  const terms = 'Terms and details that a shop prints again and again on the same page.';
  const page = parsePage(Buffer.from(`<p>${terms}</p><p>$5</p><p>${terms}</p><p>$5</p>`), '.html');
  assert.equal(page.text, `${terms}\n$5\n$5`);
});
