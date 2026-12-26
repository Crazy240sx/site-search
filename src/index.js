import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { loadConfig } from './config.js';
import { createServer } from './server.js';

const config = loadConfig();
// Standard output carries the MCP protocol, so anything for a person goes to standard error.
serveStdio(() => createServer(config), { onerror: (error) => console.error(error) });
