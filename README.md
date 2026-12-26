# Site Search

An extension for Claude Desktop. It lets Claude search sites it can't open directly, starting with Amazon, and read pages you save from your own browser.

## Install on Windows

You don't need to install Node or Python.

1. Get a free key at [tavily.com](https://tavily.com). It needs no card and covers 1,000 searches a month.
2. In Claude Desktop, open **Settings > Desktop app** and click **Manage** next to **Extensions**. In older versions, open **Settings > Extensions**.
3. Click **Advanced settings**, find **Extension Developer**, and click **Install Extension**.
4. Choose `site-search.mcpb`. You can download it from this repository's `release` folder.
5. Paste the key into **Tavily key** and leave the optional boxes empty. Claude Desktop encrypts it with Windows Credential Manager.
6. Ask Claude: "Check the Site Search setup, then find a quiet wireless mouse on Amazon."

Enter keys only in the extension settings, not in a chat, and never in this repository.

## Updates

Each time Claude starts, the extension looks in this repository's `release` folder for a newer version, checks the download against its checksum, and runs it. To update, restart Claude. If GitHub can't be reached, it runs the newest version it already has. Ask Claude to "check the Site Search setup" to see the version.

This means that whoever can change this repository can change what runs on your computer. Keep two-factor sign-in on for the GitHub account, and don't give others write access. To stop updates, turn off **Update automatically** in the extension settings. A version that adds a new setting still has to be installed by hand.

## Save a page with one click

Amazon's own pages are large and slow to save. The **Save for Claude** button keeps only the product details.

1. Download `save-for-claude.html` from this repository and open it in your browser.
2. Press Ctrl+Shift+B to show the bookmarks bar, then drag the button onto it.
3. On a product page, click **Save for Claude**. A small file goes to your Downloads folder.
4. Ask Claude: "Read the page I just saved."

On Amazon it keeps the title, price, stock, delivery, seller, features and specs. On other sites it keeps the main text. It runs only when you click it and sends nothing anywhere. In Downloads, the extension reads only files whose names start with `claude-page-`.

Saving with Ctrl+S into the `Claude Pages` folder in your user folder still works too. A page saved while you are signed in can hold personal details, though the delivery address blocks Amazon is known to use are removed.

## Look up one Amazon product

Give Claude an Amazon link or ASIN, and the product's name if you know it. The lookup tries these in order and accepts only a page whose link has that ASIN:

1. Tavily Extract on the product's page.
2. A search of Amazon for the ASIN.
3. A search of Amazon for the name.

For price history, the answer includes a camelcamelcamel link for you to open. That site asks not to be read automatically, so the extension doesn't.

Extract often leaves the price and features out of Amazon pages. When it does, the lookup tries other forms of the same page, then the search by name, to fill them in. A lookup can use about 2 credits.

The answer says which step worked and when. If a price is missing or unclear, it is left out rather than guessed. Save the page yourself to get the current price.

When every step fails, you get the reason for each one. The exact requests and raw responses of failed and incomplete lookups are saved in `Claude Pages\Lookup logs`, with your key removed. Only the newest 20 are kept. Ask Claude to "read the lookup log" to see the latest.

If Amazon shows Tavily a robot check, the lookup reports that and moves on. It doesn't try to get past it. Save the page yourself instead.

## Sources

| Source | Cost | What it gives |
|---|---|---|
| Tavily | Free for 1,000 credits a month; a search uses 1, and 5 product pages use 1 | Search results from any site, and Amazon product pages |
| Brave Search (optional) | $5 of free credit a month, about 1,000 searches; asks for a card | Backup when Tavily fails |
| eBay (optional) | Free for 5,000 calls a day; needs an approved developer account | Live eBay prices |
| Pages you save | Free | The full page, as you saw it |

Prices checked on 23 December 2026, and Tavily Extract's on 26 December. Tavily's terms let it keep what you search for and use it to improve its products.

Left out on purpose:

- **Amazon's own API** needs an Amazon Associates account with 10 qualifying sales in the past 30 days.
- **Best Buy's API** doesn't give keys to free email addresses such as Gmail or Hotmail.
- **Amazon scraping services** are not licensed by Amazon, and get their data by going around the blocks this project avoids.

## Change it

Needs Node 22 or later.

```
npm install
npm run pack   # builds bundle/, release/, save-for-claude.html and release/site-search.mcpb
npm test       # tests the built extension with the network faked; run pack first
```

To publish a version, raise `version` in `package.json`, run both commands, and commit the result, including `release/`.

`src/providers.js` holds the data sources, and a comment there says how to add one. `src/lookup.js` holds the product lookup steps. `src/pages.js` reads saved pages. `src/save-button.js` is the browser button. `src/loader.js` does the updates. `src/server.js` defines the tools.

`npm audit` reports open advisories in cheerio's own dependencies, the library that reads saved pages. No compatible fix existed on 23 December 2026. Most concern pages built on purpose to be slow or impossible to read. In testing, an extremely nested page made that one read slow and then fail with an error. Run `npm update` and rebuild when cheerio publishes a fix.
