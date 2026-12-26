import os from 'node:os';
import path from 'node:path';

/** Claude Desktop may pass an unfilled setting through as "${user_config.name}". Treat that as empty. */
function setting(env, name) {
  const value = (env[name] ?? '').trim();
  return value.startsWith('${') ? '' : value;
}

export function loadConfig(env = process.env) {
  return {
    tavilyKey: setting(env, 'TAVILY_API_KEY'),
    braveKey: setting(env, 'BRAVE_API_KEY'),
    ebayClientId: setting(env, 'EBAY_CLIENT_ID'),
    ebayClientSecret: setting(env, 'EBAY_CLIENT_SECRET'),
    downloadsDir: setting(env, 'DOWNLOADS_DIR') || path.join(os.homedir(), 'Downloads'),
    updates: env.SITE_SEARCH_UPDATES ?? 'not checked',
    savedPagesDir: setting(env, 'SAVED_PAGES_DIR') || path.join(os.homedir(), 'Claude Pages'),
  };
}
