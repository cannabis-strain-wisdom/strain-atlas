#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const readArg = (name, required = false) => {
  const prefix = `--${name}=`;
  const hit = args.find(arg => arg.startsWith(prefix));
  if (!hit) {
    if (required) throw new Error(`--${name} is required`);
    return null;
  }
  return hit.slice(prefix.length);
};

const catalogPath = path.resolve(readArg('catalog', true));
const outDir = path.resolve(readArg('out', true));
const indexing = readArg('indexing') || 'closed';
const siteRoot = (readArg('site-root') || 'https://cannabis-strain-wisdom.github.io/strain-atlas/').replace(/\/+$/, '/');

if (!['closed', 'open'].includes(indexing)) throw new Error(`unsupported indexing mode: ${indexing}`);

const catalog = JSON.parse(fs.readFileSync(catalogPath, 'utf8'));
if (!Array.isArray(catalog?.cultivars)) throw new Error('catalog cultivars missing');
const ids = catalog.cultivars.map(item => String(item?.id || '').trim()).sort();
if (!ids.length) throw new Error('catalog has zero cultivars');
if (new Set(ids).size !== ids.length) throw new Error('duplicate cultivar ids in catalog');

const problems = [];
const forbidden = [
  'authorityRole',
  'claimOrigin',
  'rawAnalyteName',
  'rawValue',
  'transcriptionMethod',
  'transcriptionStatus',
  'qualitativeAssertions',
  'observations'
];

const manifestPath = path.join(outDir, 'search-surface-manifest.json');
if (!fs.existsSync(manifestPath)) problems.push('MANIFEST_MISSING');
else {
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  if (manifest.contract !== 'PUBLIC_SEARCH_SURFACE_V1') problems.push('MANIFEST_CONTRACT_INVALID');
  if (manifest.outputPaths?.familyTree !== 'family-tree/index.html') problems.push('FAMILY_TREE_MANIFEST_MISMATCH');
  if (manifest.indexing !== indexing) problems.push(`MANIFEST_INDEXING_MISMATCH:${manifest.indexing}`);
  if (manifest.cultivarCount !== ids.length) problems.push(`MANIFEST_COUNT_MISMATCH:${manifest.cultivarCount}->${ids.length}`);
}

const cultivarIndexPath = path.join(outDir, 'cultivars', 'index.html');
if (!fs.existsSync(cultivarIndexPath)) problems.push('CULTIVAR_INDEX_MISSING');
const cultivarIndex = fs.existsSync(cultivarIndexPath) ? fs.readFileSync(cultivarIndexPath, 'utf8') : '';
const topicRoot = path.join(outDir, 'topics');
const topicManifest = fs.existsSync(manifestPath) ? JSON.parse(fs.readFileSync(manifestPath, 'utf8')) : {};
const topicPaths = topicManifest.outputPaths?.topicPaths || [];
if (!Array.isArray(topicPaths) || !topicPaths.includes('topics/')) problems.push('TOPIC_MANIFEST_INVALID');
const topicIndex = fs.existsSync(path.join(topicRoot, 'index.html')) ? fs.readFileSync(path.join(topicRoot, 'index.html'), 'utf8') : '';
if (!topicIndex.includes('テーマ別まとめ')) problems.push('TOPIC_INDEX_MISSING');
const topicUrlSet = new Set(topicPaths);
if (topicUrlSet.size !== topicPaths.length || topicManifest.topicCount !== topicPaths.length) problems.push('TOPIC_COUNT_MISMATCH');
const topicFiles = fs.existsSync(topicRoot) ? fs.readdirSync(topicRoot, {recursive:true, withFileTypes:true})
  .filter(entry => entry.isFile() && entry.name === 'index.html').map(entry => path.join(entry.parentPath || entry.path, entry.name)) : [];
if (topicFiles.length !== topicPaths.length) problems.push(`TOPIC_FILE_COUNT_MISMATCH:${topicFiles.length}->${topicPaths.length}`);
for (const urlPath of topicPaths) {
  if (!/^topics\/(?:$|(?:aromas|types|breeders)\/[a-z0-9-]+\/$)/.test(urlPath)) { problems.push(`TOPIC_PATH_INVALID:${urlPath}`); continue; }
  const filename = path.join(outDir, urlPath, 'index.html');
  if (!fs.existsSync(filename)) { problems.push(`TOPIC_PAGE_MISSING:${urlPath}`); continue; }
  const html = fs.readFileSync(filename, 'utf8');
  if (!html.includes('このページの品種は正式データの記録に基づく一覧です。推測で追加していません。')) problems.push(`TOPIC_NOTICE_MISSING:${urlPath}`);
  if (!html.includes(`<link rel="canonical" href="${siteRoot}${urlPath}">`)) problems.push(`TOPIC_CANONICAL_MISMATCH:${urlPath}`);
  if (!html.includes(indexing === 'open' ? 'content="index,follow"' : 'content="noindex,nofollow,noarchive"')) problems.push(`TOPIC_ROBOTS_MISMATCH:${urlPath}`);
  if (urlPath !== 'topics/' && !topicIndex.includes(`href="${siteRoot}${urlPath}"`)) problems.push(`TOPIC_INDEX_LINK_MISSING:${urlPath}`);
  const linkedIds = [...html.matchAll(/href="[^\"]*\/cultivars\/([a-z0-9-]+)\/"/g)].map(match => match[1]);
  if (urlPath !== 'topics/' && !linkedIds.length) problems.push(`TOPIC_NO_CULTIVARS:${urlPath}`);
  for (const id of linkedIds) if (!ids.includes(id)) problems.push(`TOPIC_UNKNOWN_CULTIVAR:${urlPath}:${id}`);
  for (const key of forbidden) if (html.includes(key)) problems.push(`TOPIC_PRIVATE_FIELD_LEAK:${urlPath}:${key}`);
}
const homePath = path.join(outDir, 'index.html');
const home = fs.existsSync(homePath) ? fs.readFileSync(homePath, 'utf8') : '';
const allPath = path.join(outDir, 'all/index.html');
const familyTreePath = path.join(outDir, 'family-tree/index.html');
const familyTree = fs.existsSync(familyTreePath) ? fs.readFileSync(familyTreePath, 'utf8') : '';
const latestPath = path.join(outDir, 'latest/index.html');
const all = fs.existsSync(allPath) ? fs.readFileSync(allPath, 'utf8') : '';
const latest = fs.existsSync(latestPath) ? fs.readFileSync(latestPath, 'utf8') : '';
if (!all.includes('id="alphabet-browse"') || !all.includes('id="filter-disclosure"') || !all.includes('<a class="home-family-tree-entry" href="family-tree/">') || !all.includes('id="cultivar-grid"')) problems.push('ALL_CONTROLS_MISSING');
if (!latest.includes('id="latest-grid"') || !latest.includes('id="latest-date-list"')) problems.push('LATEST_CONTENT_MISSING');
if (home.includes('id="latest-disclosure"') || home.includes('id="all-disclosure"') || home.includes('id="cultivar-grid"')) problems.push('HOME_DUPLICATE_SECTIONS');
if (!home.includes('id="home-search-results"') || !home.includes('id="home-catalog-summary"')) problems.push('HOME_SEARCH_AND_SUMMARY_MISSING');
for (const destination of ['latest/', 'topics/', 'family-tree/', 'all/']) {
  if (!home.includes(`href="${destination}"`)) problems.push(`HOME_LINK_MISSING:${destination}`);
}
for (const [route, html] of [['home', home], ['all', all], ['latest', latest]]) {
  const quickLinkRow = html.match(/<nav class="home-quick-links"[^>]*>([\s\S]*?)<\/nav>/)?.[1];
  if (!quickLinkRow?.includes('<a href="family-tree/">系統から探す</a>')) problems.push(`FAMILY_TREE_QUICK_LINK_MISMATCH:${route}`);
}
if (!familyTree.includes('id="family-tree-explorer"') || !familyTree.includes('<h1>系統から探す</h1>') || !familyTree.includes('<script defer src="family-tree-v1.js?')) problems.push('FAMILY_TREE_PAGE_MISSING');
if (!familyTree.includes(`<link rel="canonical" href="${siteRoot}family-tree/">`)) problems.push('FAMILY_TREE_CANONICAL_MISMATCH');
if (!/<script id="csw-route-family-entry">[^<]*searchParams\.get\('family-tree'\)[^<]*new URL\('family-tree\/', document\.baseURI\)[^<]*location\.replace\(target\)/.test(all)) problems.push('FAMILY_TREE_LEGACY_REDIRECT_MISSING');
if (!home.includes('id="evidence-reading-guide"') || !home.includes('id="about"') || !home.includes('data-support-ofuse')) problems.push('HOME_EXPLANATIONS_MISSING');

const expectedRobotsMeta = indexing === 'open'
  ? '<meta name="robots" content="index,follow,max-image-preview:large">'
  : '<meta name="robots" content="noindex,nofollow,noarchive">';

const expectedDirs = new Set(ids);
const cultivarRoot = path.join(outDir, 'cultivars');
const actualDirs = fs.existsSync(cultivarRoot)
  ? fs.readdirSync(cultivarRoot, { withFileTypes: true }).filter(row => row.isDirectory()).map(row => row.name).sort()
  : [];

for (const id of actualDirs) if (!expectedDirs.has(id)) problems.push(`ORPHAN_CULTIVAR_PAGE:${id}`);
for (const id of ids) {
  const pagePath = path.join(cultivarRoot, id, 'index.html');
  if (!fs.existsSync(pagePath)) {
    problems.push(`CULTIVAR_PAGE_MISSING:${id}`);
    continue;
  }
  const html = fs.readFileSync(pagePath, 'utf8');
  const cultivar = catalog.cultivars.find(item => item.id === id);
  const name = String(cultivar?.name || '').trim();
  const canonical = `${siteRoot}cultivars/${id}/`;

  if (!html.includes(expectedRobotsMeta)) problems.push(`ROBOTS_META_MISMATCH:${id}`);
  if (!html.includes(`<link rel="canonical" href="${canonical}">`)) problems.push(`CANONICAL_MISMATCH:${id}`);
  if (!html.includes(`href="${siteRoot}all/?strain=${id}"`)) problems.push(`INTERACTIVE_DETAIL_LINK_MISMATCH:${id}`);
  if (!html.includes(`<title>${name.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;')} | Cannabis Strain Wisdom</title>`)) problems.push(`TITLE_MISMATCH:${id}`);
  if (!/<h1>[^<]+<\/h1>/.test(html)) problems.push(`H1_MISSING:${id}`);
  if (!html.includes('<meta name="description" content="') || !html.includes(`${name.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;')}：`)) problems.push(`DESCRIPTION_MISSING:${id}`);
  for (const text of Object.values(cultivar?.publicContent?.ja || {})) {
    if (typeof text !== 'string' || !text.trim()) continue;
    const escaped = text.trim().replace(/\s+/g, ' ').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
    if (!html.includes(escaped)) problems.push(`PUBLIC_PROSE_MISSING:${id}`);
  }
  if (!/<h2>出典<\/h2><ol><li><a href="https:\/\//.test(html)) problems.push(`SOURCES_MISSING:${id}`);
  const primary = (cultivar?.visuals || []).find(item => item?.role === 'primary') || cultivar?.visuals?.[0];
  if (primary?.src && !html.includes(`../../${primary.src}`)) problems.push(`IMAGE_MISSING:${id}`);
  const sharePath = primary?.src?.endsWith('.svg') ? `assets/cultivars/${id}/share.webp` : primary?.src;
  const shareUrl = sharePath ? `${siteRoot}${sharePath}` : '';
  if (!sharePath?.endsWith('.webp') || !html.includes(`<meta property="og:image" content="${shareUrl}">`) ||
      !html.includes(`<meta name="twitter:image" content="${shareUrl}">`) ||
      !html.includes('<meta property="og:image:type" content="image/webp">') ||
      !html.includes('<meta name="twitter:card" content="summary_large_image">')) {
    problems.push(`SHARE_META_MISMATCH:${id}`);
  }
  const imagePath = path.join(outDir, sharePath || 'missing');
  if (!fs.existsSync(imagePath)) problems.push(`SHARE_IMAGE_MISSING:${id}`);
  else {
    const header = Buffer.alloc(12);
    const file = fs.openSync(imagePath, 'r');
    try { fs.readSync(file, header, 0, 12, 0); } finally { fs.closeSync(file); }
    if (header.toString('ascii', 0, 4) !== 'RIFF' || header.toString('ascii', 8, 12) !== 'WEBP' ||
        fs.statSync(imagePath).size >= 5_000_000) problems.push(`SHARE_IMAGE_INVALID:${id}`);
  }
  if (!html.includes(`?strain=${id}`)) problems.push(`INTERACTIVE_LINK_MISSING:${id}`);
  if (!cultivarIndex.includes(`href="./${id}/"`)) problems.push(`INDEX_LINK_MISSING:${id}`);
  if (all && !all.includes(`href="cultivars/${id}/"`)) problems.push(`CATALOG_LINK_MISSING:${id}`);
  for (const key of forbidden) if (html.includes(key)) problems.push(`PRIVATE_FIELD_LEAK:${id}:${key}`);
}

const sitemapPath = path.join(outDir, 'sitemap.xml');
if (!fs.existsSync(sitemapPath)) problems.push('SITEMAP_MISSING');
else {
  const sitemap = fs.readFileSync(sitemapPath, 'utf8');
  const locs = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(match => match[1]);
  const expected = new Set([siteRoot, `${siteRoot}latest/`, `${siteRoot}all/`, `${siteRoot}family-tree/`, `${siteRoot}cultivars/`, ...ids.map(id => `${siteRoot}cultivars/${id}/`), ...topicPaths.map(urlPath => `${siteRoot}${urlPath}`)]);
  if (locs.length !== expected.size) problems.push(`SITEMAP_COUNT_MISMATCH:${locs.length}->${expected.size}`);
  for (const url of expected) if (!locs.includes(url)) problems.push(`SITEMAP_URL_MISSING:${url}`);
}

const robotsPath = path.join(outDir, 'robots.txt');
if (!fs.existsSync(robotsPath)) problems.push('ROBOTS_TXT_MISSING');
else {
  const robots = fs.readFileSync(robotsPath, 'utf8');
  if (indexing === 'closed') {
    if (!/^User-agent: \*\nAllow: \/\n$/.test(robots)) problems.push('ROBOTS_CLOSED_CONTRACT_MISMATCH');
    if (/Sitemap:/i.test(robots)) problems.push('ROBOTS_CLOSED_MUST_NOT_ADVERTISE_SITEMAP');
  } else {
    if (!robots.includes('Allow: /')) problems.push('ROBOTS_OPEN_ALLOW_MISSING');
    if (!robots.includes(`Sitemap: ${siteRoot}sitemap.xml`)) problems.push('ROBOTS_OPEN_SITEMAP_MISSING');
  }
}

if (actualDirs.length !== ids.length) problems.push(`CULTIVAR_DIRECTORY_COUNT_MISMATCH:${actualDirs.length}->${ids.length}`);

if (problems.length) {
  for (const problem of problems) console.error(problem);
  process.exit(1);
}

console.log(JSON.stringify({
  status: 'PASS',
  contract: 'PUBLIC_SEARCH_SURFACE_V1',
  indexing,
  cultivarCount: ids.length,
  sitemapUrlCount: ids.length + 5 + topicPaths.length,
  topicCount: topicPaths.length,
  privateFieldLeakCount: 0
}));
