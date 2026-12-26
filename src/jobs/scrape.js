// JOB (not part of the API server): node src/jobs/scrape.js <shop>   (shop = carrefoursa | migros | a101)
// Each shop runs as its own K8s CronJob (helm/yersen-api/templates/cronjob.yaml), image = Dockerfile "scraper".
// Local: npm run scrape -- migros   (BROWSER_CHANNEL=msedge in .env on Windows without Chrome)
// Try without DB/R2: npm run scrape -- migros --dry-run   → products go to the log, files to ./scrape-output/
//
// Why a real, VISIBLE browser: shops sit behind bot protection. Plain HTTP (fetch/Scrapy) and
// Playwright's test Chromium get blocked; real Chrome/Edge with automation flags hidden gets through.
// In the container a fake screen (xvfb-run) shows it.

// Fallback init for bare `node src/jobs/...` (no preload): idempotent, same as server.js
const errorTracker = require('../utils/errorTracker');
errorTracker.init();
errorTracker.logInitStatus();

const os = require('node:os');
const { createHash } = require('node:crypto');
const { gzipSync } = require('node:zlib');
const path = require('node:path');
const { chromium } = require('playwright');
const { BROWSER } = require('../utils/config');
const { logger, flushLogger } = require('../utils/logger');
const { pool } = require('../utils/db');
const { mkdir, writeFile } = require('node:fs/promises');

// Dry run: explicit flag only. Missing DB/R2 settings in the cluster must crash, not silently save nothing
const DRY_RUN = process.argv.includes('--dry-run');
const OUT = path.resolve('scrape-output');
const { products, putObject } = DRY_RUN
  ? {
      products: {
        scrapedSince: async () => new Set(), // no resume
        current: async () => null, // every product looks new
        save: async (p) => (
          logger.info({ 'event.name': 'scrape.dry_run', product: p }, `[dry run] ${p.name}`),
          true
        ),
      },
      putObject: async (key, body) => {
        const file = path.join(OUT, key);
        await mkdir(path.dirname(file), { recursive: true });
        await writeFile(file, body);
      },
    }
  : { products: require('../models/products'), putObject: require('../utils/r2').putObject };
const { detectedIn } = require('../utils/additives');
const {
  BlockedError,
  open,
  collectByPages,
  collectByScroll,
  readPage,
  toProduct,
  biggestImage,
  contentHash,
  sleep,
} = require('../scrapers/common');

const SHOPS = {
  carrefoursa: require('../scrapers/carrefoursa'),
  migros: require('../scrapers/migros'),
  a101: require('../scrapers/a101'),
};
const RESUME_HOURS = 20; // a retry (same day) skips products saved in the last 20h
const LOW_COVERAGE = 0.9; // found < 90% of what the site says it has → alert (listing broke?)

// One alert path for "something is off but keep going": log line + GlitchTip event
const warn = (fields, msg) => {
  const trackerEventId = errorTracker.captureException(new Error(msg), {
    mechanism: { type: 'job', handled: true },
    extra: fields,
  });
  logger.warn(
    { 'event.category': 'job', ...fields, 'error.reported': Boolean(trackerEventId) },
    msg,
  );
};

const main = async (shopName) => {
  const shop = SHOPS[shopName];
  if (!shop)
    throw new Error(`Unknown shop "${shopName}" - use one of: ${Object.keys(SHOPS).join(', ')}`);
  const startedAt = Date.now();
  const done = await products.scrapedSince(shop.source, RESUME_HOURS);

  const ctx = await chromium.launchPersistentContext(
    path.join(os.tmpdir(), `scraper-${shop.source}`),
    {
      ...BROWSER, // Chromium (container) / Chrome / Edge (Windows dev) — see config.js
      headless: false, // headless gets blocked; container runs it on a fake screen (xvfb-run)
      locale: 'tr-TR',
      viewport: { width: 1600, height: 900 },
      args: ['--disable-blink-features=AutomationControlled', '--disable-dev-shm-usage'],
      ignoreDefaultArgs: ['--enable-automation'], // hides the "controlled by automated software" flags
    },
  );

  const stats = {
    found: 0,
    saved: 0,
    changed: 0,
    failed: 0,
    noIngredients: 0,
    noNutrition: 0,
    noImage: 0,
  };
  try {
    const page = ctx.pages()[0] ?? (await ctx.newPage());

    // 1) Listing: every category → productId → { url, categoryUrl }. First category wins on overlaps
    const list = new Map();
    for (const categoryUrl of shop.categories) {
      try {
        const found = await (shop.pageUrl ? collectByPages : collectByScroll)(
          page,
          categoryUrl,
          shop,
        );
        const expected = await shop.expectedCount?.(page);
        logger.info(
          {
            'event.name': 'scrape.category',
            'event.category': 'job',
            'scrape.shop': shop.source,
            'url.full': categoryUrl,
            'scrape.found': found.size,
            'scrape.expected': expected,
          },
          `${categoryUrl}: ${found.size}${expected ? ` / ${expected}` : ''} products`,
        );
        // 0 found = the category address no longer works (moved or renamed): loud even when the site shows no count
        if (!found.size)
          warn(
            { 'event.name': 'scrape.empty_category', 'url.full': categoryUrl },
            `${shop.source}: no products in ${categoryUrl} - category moved or renamed?`,
          );
        else if (expected && found.size < expected * LOW_COVERAGE)
          warn(
            {
              'event.name': 'scrape.low_coverage',
              'url.full': categoryUrl,
              'scrape.found': found.size,
              'scrape.expected': expected,
            },
            `${shop.source}: found ${found.size} of ${expected} products in ${categoryUrl} - listing layout changed?`,
          );
        for (const [id, url] of found) if (!list.has(id)) list.set(id, { url, categoryUrl });
      } catch (err) {
        if (err instanceof BlockedError) throw err;
        stats.failed++;
        warn(
          {
            'event.name': 'scrape.category_failed',
            'url.full': categoryUrl,
            'error.message': err.message,
          },
          `${shop.source}: category failed: ${categoryUrl}`,
        );
      }
      await sleep(2000, 4000);
    }
    stats.found = list.size;
    if (!list.size)
      throw new Error(`${shop.source}: no products found in any category - did the site change?`);
    const todo = [...list].filter(([id]) => !done.has(id));

    // 2) Product pages
    for (const [sourceId, { url, categoryUrl }] of todo) {
      try {
        await open(page, url);
        const raw = await page.evaluate(readPage);
        const product = toProduct(raw); // throws when name/price are missing

        const stored = await products.current(shop.source, sourceId);

        // Image file named after its own content: same photo = same name = no re-upload;
        // new photo = new file, the old one stays for history. No image this run = keep the stored one
        const image = await biggestImage(ctx, raw.imageUrls);
        const newImageKey = image
          ? `products/images/${shop.source}/${sourceId}/${createHash('sha256').update(image.body).digest('hex').slice(0, 16)}.${image.type.split('/')[1].replace('jpeg', 'jpg')}`
          : null;
        if (newImageKey && newImageKey !== stored?.imageKey)
          await putObject(newImageKey, image.body, image.type);
        const imageKey = newImageKey ?? stored?.imageKey ?? null;

        // Changed (or new) product → keep the page itself too (gzip, ~30 KB): a parser bug found
        // later can be fixed by re-reading these files, without visiting the shop again
        const hash = contentHash({ ...product, imageKey });
        let rawKey = null;
        if (hash !== stored?.contentHash) {
          rawKey = `scraper/raw/${shop.source}/${sourceId}/${hash}.html.gz`;
          await putObject(rawKey, gzipSync(await page.content()), 'application/gzip');
        }

        if (
          await products.save({
            source: shop.source,
            sourceId,
            url,
            categoryUrl,
            imageKey,
            contentHash: hash,
            rawKey,
            detected: detectedIn(product.ingredients),
            ...product,
          })
        )
          stats.changed++;
        stats.saved++;
        if (!product.ingredients) stats.noIngredients++;
        if (!product.nutrition) stats.noNutrition++;
        if (!image) stats.noImage++;
        logger.info(
          {
            'event.name': 'scrape.product',
            'event.category': 'job',
            'scrape.shop': shop.source,
            'url.full': url,
            'image.bytes': image?.body.length ?? 0,
          },
          `${stats.saved}/${todo.length} ${product.name}`,
        );
      } catch (err) {
        if (err instanceof BlockedError) throw err; // stop everything: continuing only digs the block deeper
        // One broken product must not lose the rest; the job still exits 1 so the retry picks it up
        stats.failed++;
        const trackerEventId = errorTracker.captureException(err, {
          mechanism: { type: 'job', handled: true },
          extra: { url },
        });
        logger.error(
          {
            'event.name': 'scrape.product_failed',
            'event.category': 'job',
            'scrape.shop': shop.source,
            'url.full': url,
            'error.message': err.message,
            'error.reported': Boolean(trackerEventId),
          },
          `Failed: ${url}`,
        );
      }
      await sleep(3000, 7000); // human pace — fast runs get blocked
    }

    // Every saved product lacking the same field = that part of the page changed, not "no data"
    for (const field of ['noIngredients', 'noNutrition', 'noImage'])
      if (stats.saved >= 10 && stats[field] / stats.saved > 0.5)
        warn(
          { 'event.name': 'scrape.missing_fields', 'scrape.field': field, ...stats },
          `${shop.source}: ${stats[field]} of ${stats.saved} products have ${field} - page layout changed?`,
        );
  } finally {
    await ctx.close();
    logger.info(
      {
        'event.name': 'scrape.done',
        'event.category': 'job',
        'scrape.shop': shop.source,
        ...Object.fromEntries(Object.entries(stats).map(([k, v]) => [`scrape.${k}`, v])),
        duration_ms: Date.now() - startedAt,
      },
      `${shop.source}: saved ${stats.saved} (${stats.changed} new or changed), failed ${stats.failed}`,
    );
  }
  if (stats.failed) process.exitCode = 1; // K8s marks the run failed and retries (resumes)
};

// Same bound as server.js: an unreachable OTel collector must not hang the exit
const withTimeout = (promise, ms) =>
  Promise.race([promise, new Promise((r) => setTimeout(r, ms).unref())]);

main(process.argv.slice(2).find((a) => !a.startsWith('--')))
  .catch((err) => {
    process.exitCode = 1;
    const trackerEventId = errorTracker.captureException(err, {
      mechanism: { type: 'job', handled: false },
    });
    logger.error(
      {
        'event.name': 'scrape.crash',
        'event.category': 'error',
        'error.type': err.name,
        'error.message': err.message,
        'error.reported': Boolean(trackerEventId),
        ...(err.stack && { 'error.stack_trace': err.stack }),
      },
      `Scrape failed: ${err.message}`,
    );
  })
  .finally(async () => {
    await Promise.allSettled([
      pool.end(),
      errorTracker.flush(),
      withTimeout(global.__OTEL_SDK__?.shutdown?.() ?? Promise.resolve(), 2000),
    ]);
    await flushLogger();
  });
