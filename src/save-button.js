/*
 * The "Save for Claude" bookmark. It runs in the user's own browser, on the page they are looking at,
 * when they click it. It downloads a small copy with the page's useful parts and sends nothing anywhere.
 * scripts/build.mjs turns this file into the bookmark on the "Save for Claude" page.
 */
(() => {
  const AMAZON_PARTS = [
    '#title_feature_div', '#productTitle', '#bylineInfo', '#averageCustomerReviews', '#acBadge_feature_div',
    '#social-proofing-faceout-title-tk_bought',
    '#corePriceDisplay_desktop_feature_div', '#corePrice_feature_div', '#promoPriceBlockMessage_feature_div',
    '#availability', '#outOfStock', '#mir-layout-DELIVERY_BLOCK', '#offerDisplayFeatures_desktop', '#merchantInfoFeature_feature_div',
    '#fulfillerInfoFeature_feature_div', '#returnsInfoFeature_feature_div', '#olpLinkWidget_feature_div',
    '#productOverview_feature_div', '#feature-bullets', '#productFactsDesktopExpander', '#productDescription',
    '#prodDetails', '#productDetails_feature_div', '#detailBullets_feature_div', '#important-information',
  ];
  const JUNK =
    'script:not([type="application/ld+json"]), style, link, noscript, template, svg, img, picture, video, audio, canvas, iframe, object, form, input, select, textarea, nav, dialog, ' +
    '.a-popover-preload, .aok-hidden, #navbar, #navFooter, #glow-ingress-block, #contextualIngressPt, #contextualIngressPtLabel, [id^="contextualIngressPt"]';

  const escape = (text) => text.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

  const copy = (element) => {
    const clone = element.cloneNode(true);
    clone.querySelectorAll(JUNK).forEach((junk) => junk.remove());
    [clone, ...clone.querySelectorAll('*')].forEach((node) => {
      [...node.attributes].forEach(({ name }) => {
        if (!['id', 'class', 'type'].includes(name)) node.removeAttribute(name);
      });
    });
    return clone.outerHTML;
  };

  const toast = (text) => {
    const note = document.createElement('div');
    note.textContent = text;
    note.style.cssText =
      'position:fixed;z-index:2147483647;top:20px;right:20px;padding:14px 18px;border-radius:8px;background:#1f3d2b;color:#fff;font:16px/1.4 system-ui,sans-serif;box-shadow:0 4px 16px rgba(0,0,0,.3)';
    document.body.append(note);
    setTimeout(() => note.remove(), 4000);
  };

  let parts = [];
  if (document.querySelector('#productTitle')) {
    parts = AMAZON_PARTS.map((selector) => document.querySelector(selector)).filter(Boolean);
    parts = parts.filter((part, i) => parts.indexOf(part) === i && !parts.some((other) => other !== part && other.contains(part)));
  } else {
    const main = document.querySelector('main, [role="main"]') || document.body;
    parts = [...document.querySelectorAll('script[type="application/ld+json"]')].filter((s) => !main.contains(s));
    parts.push(main);
  }

  /* Links can carry sign-in or tracking codes after the "?", so those are left out. */
  const url = location.origin + location.pathname;
  const html =
    `<!DOCTYPE html>\n<!-- saved from url=(${String(url.length).padStart(4, '0')})${url} -->\n` +
    `<html><head><meta charset="utf-8"><title>${escape(document.title)}</title></head><body>\n${parts.map(copy).join('\n')}\n</body></html>`;

  const time = new Date().toISOString().slice(0, 19).replace(/\D/g, '');
  /* Plain letters only: some browsers drop the whole name otherwise, and the extension finds files by it. */
  const name = document.title.replace(/^Amazon\.\S+\s*:\s*/, '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/gi, '-').slice(0, 60).replace(/^-|-$/g, '');
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
  link.download = `claude-page-${name || 'page'}-${time}.html`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10000);
  toast('Saved for Claude. Now ask Claude to read the page you just saved.');
})();
