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
const siteRoot = (readArg('site-root') || 'https://cannabis-strain-wisdom.github.io/strain-atlas/').replace(/\/+$/, '/') ;
const indexing = readArg('indexing') || 'closed';
const activationToken = readArg('activation-token');

if (!['closed', 'open'].includes(indexing)) throw new Error(`unsupported indexing mode: ${indexing}`);
if (indexing === 'open' && activationToken !== 'SEARCH_INDEXING_OPEN_V1') {
  throw new Error('SEARCH_INDEXING_OPEN_REQUIRES_EXPLICIT_ACTIVATION_TOKEN');
}
if (!/^https:\/\/[^/]+\/.+\/$/.test(siteRoot)) throw new Error(`unexpected site root: ${siteRoot}`);
if (!fs.existsSync(catalogPath)) throw new Error(`catalog missing: ${catalogPath}`);

const analytics = fs.readFileSync('index.html', 'utf8').match(
  /<script\b[^>]*\bsrc="https:\/\/cloud\.umami\.is\/script\.js"[^>]*><\/script>/g
);
if (analytics?.length !== 1 || !analytics[0].includes('data-do-not-track="true"')) {
  throw new Error('Expected one DNT-aware homepage Umami tag');
}

const catalog = JSON.parse(fs.readFileSync(catalogPath, 'utf8'));
if (!Array.isArray(catalog?.cultivars)) throw new Error('catalog cultivars missing');

// The pinned English bundle covers the homepage and only these cultivar pages.
const englishCultivars = new Set([
  'ak-47', 'do-si-dos', 'green-poison', 'jack-herer', 'northern-lights',
  'panama-x-bangi-haze', 'super-lemon-haze',
  'white-widow', 'og-kush', 'amnesia-haze', 'blueberry',
  'super-silver-haze', 'sour-diesel', 'durban-poison',
]);
function languageLinks(route) {
  const ja = siteRoot + route;
  const en = siteRoot + 'en/' + route;
  return [['ja', ja], ['en', en], ['x-default', ja]]
    .map(([language, href]) => `\n  <link rel="alternate" hreflang="${language}" href="${escapeHtml(href)}">`)
    .join('');
}

const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;'
}[char]));

const cleanText = value => String(value ?? '').replace(/\s+/g, ' ').trim();

const typeLabels = {
  sativa: 'サティバ',
  'sativa-dominant-hybrid': 'サティバ優勢ハイブリッド',
  indica: 'インディカ',
  'indica-dominant-hybrid': 'インディカ優勢ハイブリッド',
  hybrid: 'ハイブリッド',
  'balanced-hybrid': 'バランス型ハイブリッド',
  unknown: '未分類'
};

function aromaTerms(cultivar) {
  const rows = Array.isArray(cultivar?.aromas?.items) ? cultivar.aromas.items : [];
  const terms = [];
  for (const item of rows) {
    if (typeof item === 'string') {
      const value = cleanText(item);
      if (value) terms.push(value);
      continue;
    }
    if (!item || typeof item !== 'object') continue;
    for (const key of ['display', 'label', 'term', 'name', 'ja', 'canonical']) {
      const value = cleanText(item[key]);
      if (value) {
        terms.push(value);
        break;
      }
    }
  }
  return [...new Set(terms)];
}

// Stable, readable paths for current terms; new official terms also get a
// deterministic Unicode code-point slug without requiring a code change.
const aromaSlugs = {
  'スイート': 'sweet', 'アーシー': 'earthy', 'スパイシー': 'spicy',
  'フローラル': 'floral', 'インセンス': 'incense', 'シトラス': 'citrus',
  'フルーティー': 'fruity', 'ウッディ': 'woody', 'レモン': 'lemon',
  'ガス': 'gas', 'パイン': 'pine', 'クリーミー': 'creamy'
};
const aromaSlug = term => aromaSlugs[term] || `u${[...term].map(char => char.codePointAt(0).toString(16)).join('-')}`;
const typeGroup = value => value === 'sativa' || value === 'indica' ? value
  : value === 'unknown' || !value ? 'unclassified'
  : value === 'hybrid' || value === 'balanced-hybrid' || value === 'sativa-dominant-hybrid' || value === 'indica-dominant-hybrid' ? 'hybrid'
  : null;
const topicNotice = 'このページの品種は正式データの記録に基づく一覧です。推測で追加していません。';

const aromaGlow = {
  sweet: '#b17a39', earthy: '#86664b', spicy: '#b0504a', incense: '#825c9b',
  floral: '#ae698b', citrus: '#b9a443', fruity: '#ba7949', woody: '#79553d',
  lemon: '#c9ba76', gas: '#667f92', pine: '#42715a', creamy: '#d2c1a1',
  'u30d1-30f3-30b0-30a7-30f3-30c8': '#8a7763', 'u30e0-30b9-30ad-30fc': '#736784'
};

function cardExcerpt(item) {
  const history = item?.history?.sourceRefs?.length
    ? cleanText(item.publicContent?.ja?.history) || cleanText(item.history.presentation?.textJa)
    : '';
  return history || (item?.lineage?.sourceRefs?.length ? cleanText(item.publicContent?.ja?.lineageNote) : '');
}

const verticalCardStyles = `
  .list-card{display:grid;grid-template-columns:minmax(0,1fr);gap:10px;align-items:center;min-width:0;padding:12px;text-align:start;border:1px solid #344239;border-radius:12px;background:#101c16;color:#e7eee9;text-decoration:none;overflow-wrap:anywhere}
  .list-card:focus-visible{outline:2px solid #e7cc78;outline-offset:2px}
  .list-card:has(.list-image),.list-card:has(.tile-visual img){grid-template-columns:clamp(64px,21vw,120px) minmax(0,1fr)}
  .list-card .list-image,.list-card .tile-visual{display:block;width:100%;height:auto;aspect-ratio:1;border-radius:8px;overflow:hidden}
  .list-card .list-image,.list-card .tile-visual img{object-fit:cover}
  .list-copy{min-width:0}
  .list-card .list-excerpt{display:block;margin:.2rem 0 0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#bdc7be;font-size:.88rem}
`;

function topicCultivarCard(row) {
  const visual = visualFor(row.cultivar);
  const excerpt = cardExcerpt(row.cultivar);
  return `<li><a class="list-card" href="${escapeHtml(siteRoot)}cultivars/${escapeHtml(row.id)}/">${visual ? `<img class="list-image" src="../../../${escapeHtml(visual.src)}" alt="" loading="lazy">` : ''}<span class="list-copy"><strong>${escapeHtml(row.name)}</strong>${excerpt ? `<small class="list-excerpt">${escapeHtml(excerpt)}</small>` : ''}</span></a></li>`;
}

function topicIndexGroups(rows) {
  return [['aromas','香り'],['types','タイプ'],['breeders','育種元']].map(([group,label]) => {
    const entries = rows.filter(row => new URL(row.href).pathname.includes(`/topics/${group}/`))
      .sort((a,b) => b.count - a.count || a.name.localeCompare(b.name,'ja'));
    const cards = entries.map(row => {
      const slug = new URL(row.href).pathname.split('/').filter(Boolean).at(-1);
      const glow = group === 'aromas' ? aromaGlow[slug] || '#827980' : '';
      return `<li><a class="list-card theme-card" href="${escapeHtml(row.href)}"${glow ? ` style="--theme-glow:${glow}"` : ''}><strong>${escapeHtml(row.name)}</strong><span>${row.count}品種</span></a></li>`;
    }).join('');
    return `<section><h2>${label}</h2><ul class="card-stack">${cards}</ul></section>`;
  }).join('');
}

function topBreadcrumb(href) {
  return `<nav class="list-breadcrumb" aria-label="パンくず"><a href="${href}">図鑑トップ</a></nav>`;
}

function topicPage(title, urlPath, rows, { index = false } = {}) {
  const canonical = new URL(urlPath, siteRoot).href;
  const robots = indexing === 'open' ? 'index,follow' : 'noindex,nofollow,noarchive';
  const items = index ? topicIndexGroups(rows) : `<ul class="card-stack">${rows.map(topicCultivarCard).join('')}</ul>`;
  return `<!doctype html>
<html lang="ja">
<head>
  ${analytics[0]}
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="robots" content="${robots}">
  <meta name="description" content="${escapeHtml(title)}。${escapeHtml(topicNotice)}">
  <link rel="canonical" href="${escapeHtml(canonical)}">
  <title>${escapeHtml(title)} | Cannabis Strain Wisdom</title>
  <style>:root{color-scheme:dark}*{box-sizing:border-box}body{margin:0;background:#06100c;color:#e7eee9;font-family:system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;line-height:1.65}main{width:min(760px,calc(100% - 32px));margin:auto;padding:38px 0 54px}a{color:#e7cc78;overflow-wrap:anywhere}h1{color:#d8bd62;font-size:clamp(1.7rem,6vw,2.8rem)}.card-stack{display:grid;gap:9px;list-style:none;margin:0;padding:0}.theme-card{grid-template-columns:minmax(0,1fr) auto;background:radial-gradient(ellipse at top right,color-mix(in srgb,var(--theme-glow,transparent) 40%,transparent),transparent 70%),#101c16}.theme-card span{color:#bdc7be;white-space:nowrap}nav{margin-top:32px}.list-breadcrumb{margin:0;font-size:.9rem}p{color:#b9c8bc}${verticalCardStyles}</style>
</head>
<body>
  <main>
    ${topBreadcrumb(index ? "../" : "../../../")}
    <h1>${escapeHtml(title)}</h1>
    <p>${topicNotice}</p>
    <p>${rows.length}件${index ? 'のまとめページ' : 'の品種'}</p>
    ${items}
    <nav><a href="${escapeHtml(siteRoot)}topics/">まとめ一覧へ</a> · <a href="${escapeHtml(siteRoot)}">ホームへ</a></nav>
  </main>
</body>
</html>
`;
}

function visualFor(cultivar) {
  const visuals = Array.isArray(cultivar?.visuals) ? cultivar.visuals : [];
  const visual = visuals.find(item => item?.role === 'primary') || visuals[0] || null;
  if (!visual || typeof visual.src !== 'string') return null;
  const src = visual.src.trim();
  if (!/^assets\/cultivars\/[a-z0-9-]+\/[a-z0-9._-]+\.(?:svg|webp|png|jpe?g)$/i.test(src)) return null;
  return { src, alt: cleanText(visual.alt || cultivar.name || '') };
}

function ratioSummary(cultivar) {
  const ratio = cultivar?.classification?.ratio;
  const measured = ratio?.measurement;
  const displayed = ratio?.presentation?.measurement;
  if (ratio?.status !== 'confirmed' || ratio.conflicts?.length ||
      !['A', 'B', 'C'].includes(ratio.confidence) ||
      ratio.presentation?.mode !== 'exact-pair' || !measured || !displayed ||
      measured.kind !== 'pair' || measured.unit !== '%' || measured.approximate !== false ||
      ['kind', 'unit', 'approximate', 'indica', 'sativa'].some(key => measured[key] !== displayed[key]) ||
      ![measured.indica, measured.sativa].every(value => Number.isFinite(value) && value >= 0 && value <= 100) ||
      measured.indica + measured.sativa !== 100 ||
      !Array.isArray(ratio.sourceRefs) || !ratio.sourceRefs.length) return '';
  const sources = ratio.sourceRefs.map(ref => catalog.sources?.[ref]);
  if (sources.some(source => !/^https:\/\/[^\s<>"']+$/.test(source?.url || ''))) return '';
  const labels = `インディカ ${measured.indica}% ／ サティバ ${measured.sativa}%`;
  const citations = sources.map(source => `<a href="${escapeHtml(source.url)}" rel="noopener noreferrer">${escapeHtml(cleanText(source.publisher) || cleanText(source.title) || source.url)}</a>`).join(' ／ ');
  return `<div data-summary-field="ratio"><dt>比率</dt><dd>${escapeHtml(labels)}<span class="ratio-track" aria-hidden="true"><span style="width:${measured.indica}%"></span></span><span class="ratio-source">根拠確度 ${escapeHtml(ratio.confidence)} · ${citations}</span></dd></div>`;
}

function summaryFor(cultivar) {
  const type = typeLabels[cultivar?.classification?.type] || cleanText(cultivar?.classification?.type);
  const lineage = cleanText(cultivar?.lineage?.display);
  const morphology = cleanText(cultivar?.morphology?.presentation?.textJa) || cleanText(cultivar?.publicContent?.ja?.morphologyNote);
  const aromas = aromaTerms(cultivar);
  const fields = [
    ratioSummary(cultivar),
    lineage && `<div data-summary-field="lineage"><dt>LINEAGE</dt><dd>${escapeHtml(lineage)}</dd></div>`,
    morphology && `<div data-summary-field="morphology"><dt>形態</dt><dd>${escapeHtml(morphology)}</dd></div>`,
    aromas.length && `<div data-summary-field="aroma"><dt>AROMA</dt><dd><ul class="aroma-chips">${aromas.map(aroma => `<li>${escapeHtml(aroma)}</li>`).join('')}</ul></dd></div>`
  ].filter(Boolean);
  return {
    badge: type ? `<p class="type-badge">TYPE <strong>${escapeHtml(type)}</strong></p>` : '',
    facts: fields.length ? `<dl class="facts">${fields.join('')}</dl>`
      : type ? '' : '<p class="muted">公開情報を整理中です。</p>'
  };
}

const proseSections = [
  ['lineageNote', '系譜'], ['origin', '起源'], ['history', '歴史'],
  ['aromaNote', '香り'], ['terpeneNote', 'テルペン'],
  ['morphologyNote', '形態'], ['positioning', '品種の位置づけ']
];

function publicProse(cultivar) {
  const prose = cultivar?.publicContent?.ja || {};
  const sections = proseSections.map(([key, label]) => [label, cleanText(prose[key])]).filter(([, value]) => value);
  // Some published S1 entries have no approved prose yet. State only their
  // confirmed public lineage, without filling unknown aroma/history fields.
  if (!sections.length && cultivar?.lineage?.status === 'confirmed' && cleanText(cultivar.lineage.display)) {
    sections.push(['系譜', `確認された系譜：${cleanText(cultivar.lineage.display)}。`]);
  }
  return sections;
}

function sourceRows(cultivar) {
  const refs = new Set();
  const visit = value => {
    if (!value || typeof value !== 'object') return;
    if (Array.isArray(value.sourceRefs)) {
      for (const ref of value.sourceRefs) if (typeof ref === 'string') refs.add(ref);
    }
    for (const [key, child] of Object.entries(value)) {
      if (key !== 'publicPresentation' && key !== 'visuals') visit(child);
    }
  };
  visit(cultivar);
  return [...refs].sort().map(ref => {
    const source = catalog.sources?.[ref];
    if (!source) throw new Error(`public source missing: ${cultivar.id}:${ref}`);
    const url = cleanText(source.url);
    if (!/^https:\/\/[^\s<>"']+$/.test(url)) throw new Error(`invalid public source URL: ${cultivar.id}:${ref}`);
    return { publisher: cleanText(source.publisher), title: cleanText(source.title), url };
  });
}

// Match the published cultivar links in these articles' related sections.
const lineageArticles = new Map([
  ['ak-47-lineage-2026', ['AK-47の系統記事', ['ak-47', 'white-russian', 'white-widow']]],
  ['super-silver-haze-lineage-2026', ['Super Silver Hazeの系統記事', ['super-silver-haze', 'skunk-1', 'northern-lights', 'nevilles-haze']]],
  ['skunk-cheese-lineage-2026', ['Skunk #1とCheeseの系統記事', ['skunk-1']]],
]);
const relatedArticles = new Map([
  ['high-times-sensi-seeds', ['High TimesとSensi Seedsの記事', ['sensi-skunk', 'durban-poison', 'skunk-1', 'jack-herer']]],
  ['leafly-strain-of-the-year-2026', ['Leaflyの年間候補品種の記事', ['blue-lobster', 'zoap']]],
]);

// Explicit matches to published records. The child's confirmed source-backed
// lineage must name the parent. An unrecorded or ambiguous parent is omitted.
const directParents = new Map([
  ['white-russian', ['ak-47', 'white-widow']],
  ['sensi-skunk', ['skunk-1']],
]);
const publicCultivars = new Map(catalog.cultivars.map(item => [item.id, item]));
const parentChildLinks = new Map();

function addCultivarLink(from, to, label) {
  const links = parentChildLinks.get(from) || [];
  links.push([`../${to.id}/`, `${label} ${to.name}`]);
  parentChildLinks.set(from, links);
}

for (const [childId, parentIds] of directParents) {
  const child = publicCultivars.get(childId);
  if (child?.lineage?.status !== 'confirmed' ||
      !child.lineage.sourceRefs?.length || !Array.isArray(child.lineage.parents)) continue;
  for (const parentId of parentIds) {
    const parent = publicCultivars.get(parentId);
    if (!parent || !child.lineage.parents.includes(parent.name)) continue;
    addCultivarLink(childId, parent, '親品種');
    addCultivarLink(parentId, child, '子品種');
  }
}

function relatedNavigation(id) {
  const links = [...(parentChildLinks.get(id) || [])];
  let hasLineageArticle = false;
  for (const articles of [lineageArticles, relatedArticles]) {
    for (const [slug, [label, ids]] of articles) {
      if (!ids.includes(id) || !fs.existsSync(path.join('news', slug, 'index.html'))) continue;
      links.push([`../../news/${slug}/`, label]);
      hasLineageArticle ||= articles === lineageArticles;
    }
  }
  if (hasLineageArticle || parentChildLinks.has(id)) links.push(['../../family-tree/', '家系図で探す']);
  return links.map(([href, label]) =>
    `\n      <a href="${escapeHtml(href)}">${escapeHtml(label)}</a>`).join('');
}

function pageFor(cultivar) {
  const id = cleanText(cultivar?.id);
  const name = cleanText(cultivar?.name);
  if (!/^[a-z0-9-]+$/.test(id)) throw new Error(`invalid cultivar id: ${id}`);
  if (!name) throw new Error(`missing cultivar name: ${id}`);

  const jp = cleanText(cultivar?.jp);
  const canonical = `${siteRoot}cultivars/${encodeURIComponent(id)}/`;
  const interactive = `${siteRoot}all/?strain=${encodeURIComponent(id)}`;
  const prose = publicProse(cultivar);
  const headings = prose.map(([label]) => label);
  const description = name + '：品種記録。' + (headings.length
    ? '掲載項目は' + headings.join('・') + 'です。出典を掲載しています。'
    : '図鑑に掲載された情報と出典を確認できます。');
  const robots = indexing === 'open' ? 'index,follow,max-image-preview:large' : 'noindex,nofollow,noarchive';
  const visual = visualFor(cultivar);
  if (!visual) throw new Error(`cultivar image missing: ${id}`);
  // SVGs remain in the page body, but crawlers receive the WebP rendered by
  // the Pages build. Both paths live under the existing public asset boundary.
  const shareImage = visual.src.toLowerCase().endsWith('.svg')
    ? `assets/cultivars/${id}/share.webp` : visual.src;
  if (!fs.existsSync(path.join(outDir, shareImage))) throw new Error(`share image missing: ${id}:${shareImage}`);
  const imageUrl = new URL(shareImage, siteRoot).href;
  const summary = summaryFor(cultivar);
  const sources = sourceRows(cultivar);
  const visualHtml = visual
    ? `<figure><img src="../../${escapeHtml(visual.src)}" alt="${escapeHtml(visual.alt)}" loading="eager" decoding="async"></figure>`
    : '';
  const proseHtml = prose.map(([label, value]) => `<section class="prose"><h2>${escapeHtml(label)}</h2><p>${escapeHtml(value)}</p></section>`).join('\n    ');
  const sourcesHtml = sources.map(({ publisher, title, url }) =>
    `<li><a href="${escapeHtml(url)}" rel="noopener noreferrer">${escapeHtml(publisher || title || url)}${publisher && title ? ` — ${escapeHtml(title)}` : ''}</a></li>`
  ).join('\n      ');

  return `<!doctype html>
<html lang="ja">
<head>
  ${analytics[0]}
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="robots" content="${robots}">
  <meta name="description" content="${escapeHtml(description)}">
  <link rel="canonical" href="${escapeHtml(canonical)}">${indexing === 'open' && englishCultivars.has(id) ? languageLinks(`cultivars/${id}/`) : ''}
  <meta property="og:type" content="article">
  <meta property="og:site_name" content="Cannabis Strain Wisdom">
  <meta property="og:title" content="${escapeHtml(name)} | Cannabis Strain Wisdom">
  <meta property="og:description" content="${escapeHtml(description)}">
  <meta property="og:url" content="${escapeHtml(canonical)}">
  <meta property="og:image" content="${escapeHtml(imageUrl)}">
  <meta property="og:image:type" content="image/webp">
  <meta property="og:image:alt" content="${escapeHtml(visual.alt || name)}">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:image" content="${escapeHtml(imageUrl)}">
  <meta name="twitter:image:alt" content="${escapeHtml(visual.alt || name)}">
  <title>${escapeHtml(name)} | Cannabis Strain Wisdom</title>
  <style>
    :root{color-scheme:dark}*{box-sizing:border-box}body{margin:0;background:#06100c;color:#e7eee9;font-family:system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;line-height:1.65}main{width:min(760px,calc(100% - 32px));margin:0 auto;padding:38px 0 54px}a{color:#e7cc78;overflow-wrap:anywhere}.kicker{color:#d8bd62;font-size:12px;font-weight:800;letter-spacing:.12em}h1{margin:.3rem 0 0;font-size:clamp(2rem,8vw,4rem);line-height:1.05}.jp{margin:.45rem 0 0;color:#91a198}.lead{margin:1.2rem 0 1.4rem;color:#becac2}.facts{display:grid;gap:10px;margin:22px 0}.facts div{padding:12px 14px;border:1px solid #24352c;border-radius:14px;background:#0a1711}.facts dt{color:#bba45e;font-size:11px;font-weight:800;letter-spacing:.1em}.facts dd{margin:4px 0 0}figure{margin:22px 0}img{display:block;width:100%;height:auto;border-radius:18px}.prose{margin:24px 0}.prose h2,.sources h2{font-size:1.2rem;color:#d8bd62}.sources{margin-top:34px}.sources li{margin:9px 0}.actions{display:flex;flex-wrap:wrap;gap:10px;margin-top:28px}.actions a{display:inline-flex;min-height:44px;align-items:center;padding:0 14px;border:1px solid #3b4b42;border-radius:999px;text-decoration:none}.muted{color:#7f9187}
    .cultivar-summary{min-width:0;overflow-wrap:anywhere}.cultivar-summary figure{margin:12px -16px 18px}.cultivar-summary img{border-radius:0}.type-badge{display:table;margin:.75rem 0 0;padding:3px 10px;border:1px solid #52675a;border-radius:999px;font-size:.85rem}.type-badge strong{margin-inline-start:.35rem}.ratio-track{display:flex;height:9px;margin:.35rem 0;background:#87b2a1;border-radius:999px;overflow:hidden}.ratio-track span{background:#cbb164}.ratio-source{font-size:.85rem;color:#becac2}.aroma-chips{display:flex;flex-wrap:wrap;gap:.35rem;margin:0;padding:0;list-style:none}.aroma-chips li{border:1px solid #52675a;border-radius:999px;padding:2px 9px;max-width:100%}@media(min-width:600px){.cultivar-summary figure{margin-inline:0}.cultivar-summary img{border-radius:18px}}
  </style>
</head>
<body>
  <main>
    <header class="cultivar-summary">
    <div class="kicker">CULTIVAR</div>
    ${visualHtml}
    <h1>${escapeHtml(name)}</h1>
    ${jp ? `<p class="jp">${escapeHtml(jp)}</p>` : ''}
    ${summary.badge}
    <p class="lead">${escapeHtml(description)}</p>
    ${visual?.src && (cultivar.visuals || []).some(item => item.src === visual.src && item.aiGenerated) ? '<p class="muted">画像はAI生成による参考ビジュアルです。実物の写真や品種の同定資料ではありません。</p>' : ''}
    ${summary.facts}
    </header>
    ${proseHtml}
    <section class="sources"><h2>出典</h2><ol>${sourcesHtml}</ol></section>
    <nav class="actions" aria-label="関連リンク">
      <a href="${escapeHtml(interactive)}">図鑑の詳細表示で見る</a>
      <a href="../../cultivars/">品種一覧へ</a>${relatedNavigation(id)}
      <a href="../../">ホームへ</a>
    </nav>
    <p class="muted">本サイトは品種・歴史・系譜等の情報アーカイブです。違法な所持・施用・栽培・輸入・購入を推奨するものではありません。 <a href="../../">法規・注意喚起の詳細</a></p>
  </main>
</body>
</html>
`;
}

const cultivars = catalog.cultivars
  .map(cultivar => ({ cultivar, id: cleanText(cultivar?.id), name: cleanText(cultivar?.name) }))
  .sort((a, b) => a.name.localeCompare(b.name, 'en'));

const seen = new Set();
for (const row of cultivars) {
  if (!/^[a-z0-9-]+$/.test(row.id)) throw new Error(`invalid cultivar id: ${row.id}`);
  if (seen.has(row.id)) throw new Error(`duplicate cultivar id: ${row.id}`);
  seen.add(row.id);
}

const cultivarRoot = path.join(outDir, 'cultivars');
fs.rmSync(cultivarRoot, { recursive: true, force: true });
fs.mkdirSync(cultivarRoot, { recursive: true });

for (const { cultivar, id } of cultivars) {
  const dir = path.join(cultivarRoot, id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'index.html'), pageFor(cultivar));
}

const topicRoot = path.join(outDir, 'topics');
fs.rmSync(topicRoot, { recursive: true, force: true });
const topicLinks = [];
const topicPaths = [];
const writeTopic = (urlPath, title, rows, options) => {
  const dir = path.join(outDir, urlPath);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'index.html'), topicPage(title, urlPath, rows, options));
  topicPaths.push(urlPath);
  if (!options?.index) topicLinks.push({ href: `${siteRoot}${urlPath}`, name: title, count: rows.length });
};

const aromaGroups = new Map();
const breederGroups = new Map();
const typeGroups = new Map(['sativa', 'indica', 'hybrid', 'unclassified'].map(key => [key, []]));
for (const row of cultivars) {
  for (const term of new Set(aromaTerms(row.cultivar))) {
    if (!aromaGroups.has(term)) aromaGroups.set(term, []);
    aromaGroups.get(term).push(row);
  }
  const group = typeGroup(row.cultivar?.classification?.type);
  if (!group) throw new Error(`unsupported classification type: ${row.id}:${row.cultivar.classification.type}`);
  typeGroups.get(group).push(row);
  for (const entityId of new Set((row.cultivar?.relations || [])
    .filter(relation => relation?.roles?.includes('breeder'))
    .map(relation => relation.entityId))) {
    if (!/^[a-z0-9-]+$/.test(entityId) || !catalog.entities?.[entityId]?.name) throw new Error(`unknown breeder entity: ${row.id}:${entityId}`);
    if (!breederGroups.has(entityId)) breederGroups.set(entityId, []);
    breederGroups.get(entityId).push(row);
  }
}

const sortedGroups = groups => [...groups].sort(([a], [b]) => a.localeCompare(b, 'ja'));
const slugs = new Set();
for (const [term, rows] of sortedGroups(aromaGroups)) {
  if (rows.length < 8) continue;
  const slug = aromaSlug(term);
  if (slugs.has(slug)) throw new Error(`duplicate aroma slug: ${slug}`);
  slugs.add(slug);
  writeTopic(`topics/aromas/${slug}/`, `${term}の香りの品種`, rows);
}
for (const [group, rows] of typeGroups) {
  const label = { sativa: 'サティバ', indica: 'インディカ', hybrid: 'ハイブリッド', unclassified: '未分類' }[group];
  writeTopic(`topics/types/${group}/`, `${label}の品種`, rows);
}
for (const [entityId, rows] of sortedGroups(breederGroups)) {
  if (rows.length < 5) continue;
  writeTopic(`topics/breeders/${entityId}/`, `${cleanText(catalog.entities[entityId].name)}の品種`, rows);
}
writeTopic('topics/', 'テーマ別まとめ', topicLinks, { index: true });

// The deploy build copies the homepage before running this generator.
const homePath = path.join(outDir, 'index.html');
if (indexing === 'open' && fs.existsSync(homePath)) {
  const home = fs.readFileSync(homePath, 'utf8');
  const canonical = `<link rel="canonical" href="${escapeHtml(siteRoot)}">`;
  const headEnd = home.indexOf('</head>');
  if (headEnd === -1 || home.slice(0, headEnd).split(canonical).length !== 2) {
    throw new Error('Expected one homepage canonical in the head');
  }
  fs.writeFileSync(homePath, home.replace(canonical, canonical + languageLinks('')));
}

const indexRobots = indexing === 'open' ? 'index,follow' : 'noindex,nofollow,noarchive';
const listItems = cultivars.map(({ id, name }) =>
  `<li><a href="./${escapeHtml(id)}/">${escapeHtml(name)}</a></li>`
).join('\n      ');

// The interactive catalog retains the existing frontend shell on its own route.
// Pages are generated from the current PUBLIC runtime on every deployment.
const catalogShellPath = path.resolve('catalog-shell.html');
if (!fs.existsSync(catalogShellPath)) throw new Error('catalog shell missing');
const shell = fs.readFileSync(catalogShellPath, 'utf8');
function routeShell(route, title, description, hiddenSection) {
  let html = shell.replace('<head>', '<head>\n  <base href="../">')
    .replace(/<link rel="canonical" href="[^"]+">/, `<link rel="canonical" href="${escapeHtml(siteRoot + route)}/">`)
    .replace(/<meta property="og:url" content="[^"]+">/, `<meta property="og:url" content="${escapeHtml(siteRoot + route)}/">`)
    .replace(/<title>[^<]+<\/title>/, `<title>${escapeHtml(title)} | Cannabis Strain Wisdom</title>`)
    .replace(/<meta name="description" content="[^"]+">/, `<meta name="description" content="${escapeHtml(description)}">`)
    .replace('</head>', `<style>.home-content > ${hiddenSection}{display:none!important}</style>\n</head>`)
    .replace('</body>', '<script defer src="name-relationships-v1.js?v=1"></script><script defer src="family-tree-v1.js?v=1"></script><script defer src="detail-interaction-v1.js?v=1"></script><script defer src="detail-share-v2.js?v=1"></script>\n</body>')
    .replace('id="all-disclosure" data-content-panel', 'id="all-disclosure" open data-content-panel');
  const directory = path.join(outDir, route);
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(path.join(directory, 'index.html'), html);
  return html;
}
let catalogPage = routeShell('all', 'すべての品種', '公開中の品種を一覧で確認できます。品種名や別名で検索し、タイプや育種世代、育種元で絞り込めます。', '.latest-section')
  .replace('<main class="shell">', `<main class="shell">\n    ${topBreadcrumb('./')}`);
routeShell('latest', '新着の品種', '図鑑に新しく公開された品種を掲載順に確認できます。各品種のページでは来歴や出典を読めます。', '.all-cultivars-section');
const familyPage = routeShell('family-tree', '系統から探す', '図鑑に掲載している品種を系統一覧から探せます。系譜図では資料に基づく接続状態を区別して表示します。', '.all-cultivars-section')
  .replace(/<h1([^>]* id="site-title"[^>]*)>(.*?)<\/h1>/, '<p$1>$2</p>')
  .replace('<main class="shell">', `<main class="shell" id="family-tree-page">
    <nav aria-label="品種を探す"><a href="./">ホーム</a> · <a href="all/">すべての品種</a></nav>
    <h1>系統から探す</h1>
    <section id="family-tree-explorer" aria-label="系統一覧">
      <header class="csw-fx-header">
        <button type="button" class="csw-fx-back" aria-label="系統一覧へ戻る" hidden>←</button>
        <div><strong class="csw-fx-title"></strong><span class="csw-fx-subtitle"></span></div>
      </header>
      <div class="csw-fx-body"><p role="status">系統を読み込み中…</p></div>
      <footer class="csw-fx-footer">系統一覧は掲載情報をもとにした探索入口です。正式根拠の接続状態は系譜図で区別します。</footer>
    </section>
  </main>
  <main class="shell" hidden style="display:none!important">`);
fs.writeFileSync(path.join(outDir, 'family-tree/index.html'), familyPage);

catalogPage = catalogPage.replace('</head>', `<script id="csw-route-family-entry">
  (() => {
    const source = new URL(location.href);
    if (source.searchParams.get('family-tree') !== '1') return;
    const target = new URL('family-tree/', document.baseURI);
    source.searchParams.delete('family-tree');
    target.search = source.search;
    target.hash = source.hash;
    location.replace(target);
  })();
  </script>
</head>`);
{
  const anchor = '<section class="cultivar-grid" id="cultivar-grid" aria-live="polite"></section>';
  if (catalogPage.split(anchor).length !== 2) throw new Error('catalog anchor missing or duplicated');
  const homeLinks = cultivars.map(({ id, name }) => `<li><a href="cultivars/${escapeHtml(id)}/">${escapeHtml(name)}</a></li>`).join('');
  catalogPage = catalogPage.replace(anchor, `${anchor}\n          <nav aria-label="品種ごとの静的ページ"><details><summary>品種ページ一覧</summary><ul>${homeLinks}</ul></details></nav>`);
  const excerpts = JSON.stringify(Object.fromEntries(cultivars.map(row => [row.id, cardExcerpt(row.cultivar)]).filter(([, excerpt]) => excerpt))).replaceAll('<', '\\u003c');
  catalogPage = catalogPage.replace('</head>', `<style>
${verticalCardStyles}
.list-breadcrumb{margin:0 0 .75rem;font-size:.9rem}
#cultivar-grid{grid-template-columns:minmax(0,1fr)}
#cultivar-grid .list-card{display:grid;min-height:0;overflow:hidden}
#cultivar-grid .list-card .tile-copy{min-width:0;padding:0}
#cultivar-grid .list-card .tile-type,#cultivar-grid .list-card .tile-breeder,#cultivar-grid .list-card:not(:has(img)) .tile-visual{display:none}
#cultivar-grid .list-card .tile-visual img{width:100%;height:100%}
</style></head>`).replace('</body>', `<script>
(() => {
  const grid = document.getElementById('cultivar-grid');
  const excerpts = ${excerpts};
  const decorate = () => {
    for (const card of grid.querySelectorAll('button[data-strain-id]:not(.list-card)')) {
      card.classList.add('list-card');
      const value = Object.hasOwn(excerpts, card.dataset.strainId) && excerpts[card.dataset.strainId];
      if (!value) continue;
      const excerpt = document.createElement('span');
      excerpt.className = 'list-excerpt';
      excerpt.textContent = value;
      card.querySelector('.tile-copy').append(excerpt);
    }
  };
  new MutationObserver(decorate).observe(grid, { childList: true });
  decorate();
})();
</script></body>`);
  fs.writeFileSync(path.join(outDir, 'all/index.html'), catalogPage);
}

fs.writeFileSync(path.join(cultivarRoot, 'index.html'), `<!doctype html>
<html lang="ja">
<head>
  ${analytics[0]}
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="robots" content="${indexRobots}">
  <meta name="description" content="Cannabis Strain Wisdomで公開中の品種一覧。">
  <link rel="canonical" href="${siteRoot}cultivars/">
  <title>品種一覧 | Cannabis Strain Wisdom</title>
</head>
<body>
  <main>
    <h1>品種一覧</h1>
    <p>${cultivars.length} CULTIVARS</p>
    <ul>
      ${listItems}
    </ul>
    <p><a href="../">Cannabis Strain Wisdomへ戻る</a></p>
  </main>
</body>
</html>
`);

const sitemapUrls = [
  siteRoot,
  `${siteRoot}latest/`,
  `${siteRoot}all/`,
  `${siteRoot}family-tree/`,
  `${siteRoot}cultivars/`,
  ...cultivars.map(({ id }) => `${siteRoot}cultivars/${encodeURIComponent(id)}/`),
  ...topicPaths.map(urlPath => `${siteRoot}${urlPath}`)
];
const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${sitemapUrls.map(url => `  <url><loc>${escapeHtml(url)}</loc></url>`).join('\n')}\n</urlset>\n`;
fs.writeFileSync(path.join(outDir, 'sitemap.xml'), xml);

const robotsTxt = indexing === 'open'
  ? `User-agent: *\nAllow: /\nSitemap: ${siteRoot}sitemap.xml\n`
  : 'User-agent: *\nAllow: /\n';
fs.writeFileSync(path.join(outDir, 'robots.txt'), robotsTxt);

const manifest = {
  schemaVersion: 1,
  contract: 'PUBLIC_SEARCH_SURFACE_V1',
  generatedAt: cleanText(catalog.generatedAt) || null,
  indexing,
  siteRoot,
  cultivarCount: cultivars.length,
  topicCount: topicPaths.length,
  sourceCatalog: path.basename(catalogPath),
  outputPaths: {
    latest: 'latest/index.html',
    all: 'all/index.html',
    familyTree: 'family-tree/index.html',
    cultivarIndex: 'cultivars/index.html',
    topicIndex: 'topics/index.html',
    topicPaths,
    sitemap: 'sitemap.xml',
    robots: 'robots.txt'
  }
};
fs.writeFileSync(path.join(outDir, 'search-surface-manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);

console.log(JSON.stringify({
  ok: true,
  contract: manifest.contract,
  indexing,
  cultivarCount: cultivars.length,
  topicCount: topicPaths.length,
  outDir
}));
