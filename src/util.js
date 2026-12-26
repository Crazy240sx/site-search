/** An expected failure whose message is safe and useful to show to Claude. */
export class UserError extends Error {}

/** "https://www.Amazon.com/foo" -> "amazon.com" */
export function normalizeSite(input) {
  const raw = String(input).trim().toLowerCase();
  let host;
  try {
    host = new URL(/^[a-z]+:\/\//.test(raw) ? raw : `https://${raw}`).hostname;
  } catch {
    host = '';
  }
  host = host.replace(/^www\./, '').replace(/\.$/, '');
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host)) {
    throw new UserError(`"${input}" is not a website address. Use something like amazon.com.`);
  }
  return host;
}

/** True when url is http(s) and on the site or one of its subdomains. */
export function isOnSite(url, site) {
  try {
    const { protocol, hostname } = new URL(url);
    return /^https?:$/.test(protocol) && (hostname === site || hostname.endsWith(`.${site}`));
  } catch {
    return false;
  }
}

export function isAmazonHost(host) {
  return /(^|\.)amazon\.(com|ca|de|fr|it|es|nl|se|pl|in|sg|ae|sa|eg|ie|co\.uk|co\.jp|co\.za|com\.(au|be|br|mx|tr))$/.test(host);
}

/** The ASIN (Amazon's product number) in an Amazon URL, or null. */
export function asinFromUrl(url) {
  try {
    const { hostname, pathname, searchParams } = new URL(url);
    if (!isAmazonHost(hostname)) return null;
    // Ad links look like /sspa/click?...&url=/dp/ASIN/...
    const target = searchParams.get('url');
    if (pathname.startsWith('/sspa/') && target?.startsWith('/dp/')) return asinFromUrl(`https://${hostname}${target}`);
    const match = pathname.match(/\/(?:dp|clp|gp\/product|gp\/aw\/d)\/([A-Z0-9]{10})(?=\/|$)/i);
    return match ? match[1].toUpperCase() : null;
  } catch {
    return null;
  }
}

/** Swap ad-click and affiliate links for the plain product link. Other links are returned unchanged. */
export function plainLink(url) {
  const asin = asinFromUrl(url);
  return asin ? `https://www.${new URL(url).hostname.match(/amazon\..+$/)[0]}/dp/${asin}` : url;
}

const SERVICE_HINTS = {
  401: 'the key was rejected. Check it in the extension settings.',
  403: 'access was refused. Check the key and that the account is approved for this API.',
  429: 'too many requests, or the free allowance is used up.',
  432: 'the free allowance for this key is used up.',
  433: 'the spending limit for this key has been reached.',
};

/** The service's own explanation, from the error shapes Tavily, Brave and eBay use. */
function serviceMessage(body) {
  try {
    const data = JSON.parse(body);
    const found = [data.detail?.error, data.error?.detail, data.error_description, data.errors?.[0]?.message, data.detail, data.error, data.message];
    const text = found.find((value) => typeof value === 'string' && value.trim());
    return text ? text.trim().slice(0, 300) : '';
  } catch {
    return '';
  }
}

/**
 * fetch + JSON with a timeout.
 * secret: the key in use. It is removed from everything that is logged or shown.
 * record: optional, called once with the exact request and the raw response.
 */
export async function fetchJson(service, url, options = {}, { timeoutMs = 20_000, secret, record } = {}) {
  const hide = (text) => (secret ? text.replaceAll(secret, '[key hidden]') : text);
  const { headers = {}, method = 'GET', body } = options;
  const entry = {
    request: {
      method,
      url,
      headers: Object.fromEntries(Object.entries(headers).map(([name, value]) => [name, hide(value)])),
      ...(body && { body: hide(body) }),
    },
  };
  try {
    const response = await fetch(url, { ...options, signal: AbortSignal.timeout(timeoutMs) });
    const raw = hide(await response.text());
    entry.response = { status: response.status, body: raw };
    if (!response.ok) {
      const hint = SERVICE_HINTS[response.status];
      const said = serviceMessage(raw);
      throw new UserError(
        `${service} returned error ${response.status}${hint ? `: ${hint}` : '.'}${said ? ` It said: "${said}"` : ''}`,
      );
    }
    try {
      return JSON.parse(raw);
    } catch {
      throw new UserError(`${service} sent an answer that could not be read.`);
    }
  } catch (error) {
    if (error instanceof UserError) throw error;
    entry.failure = hide(String(error?.cause?.message ?? error?.message ?? error));
    throw new UserError(
      error?.name === 'TimeoutError'
        ? `${service} did not answer within ${timeoutMs / 1000} seconds.`
        : `${service} could not be reached: ${entry.failure}`,
    );
  } finally {
    record?.(entry);
  }
}
