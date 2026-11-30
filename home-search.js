(() => {
  'use strict';
  // Old detail links targeted the catalog dialog on the home route.
  // Keep those bookmarked links useful after moving the catalog to /all/.
  const legacyStrain = new URLSearchParams(location.search).get('strain');
  if (legacyStrain && /^[a-z0-9-]+$/.test(legacyStrain)) {
    location.replace(new URL(`cultivars/${legacyStrain}/`, location.href));
    return;
  }
  const search = document.getElementById('search');
  const summary = document.getElementById('home-catalog-summary');
  const results = document.getElementById('home-search-results');
  const grid = document.getElementById('home-search-grid');
  const status = document.getElementById('home-search-status');
  const normalize = value => String(value ?? '').normalize('NFKC').toLocaleLowerCase().trim();
  const data = Promise.all([
    fetch('runtime/catalog.json').then(response => { if (!response.ok) throw Error('catalog unavailable'); return response.json(); }),
    fetch('production/publication.json').then(response => { if (!response.ok) throw Error('publication unavailable'); return response.json(); })
  ]);
  let catalog = null;
  let entities = {};
  const render = () => {
    const query = normalize(search.value);
    results.hidden = !query;
    grid.replaceChildren();
    if (!query || !catalog) return;
    const matches = catalog.filter(item => normalize([
      item.id, item.name, item.jp, ...(item.aliases || []),
      item.classification?.type, item.breeding?.generation,
      item.lineage?.display, ...(item.lineage?.parents || []), item.lineage?.note,
      ...(item.aromas?.items || []).map(value => typeof value === 'string' ? value : value?.label || value?.display || ''),
      ...(item.terpenes?.items || []), item.origin?.text, item.history?.text,
      ...(item.relations || []).map(relation => entities[relation.entityId]?.name || relation.entityId)
    ].join(' ')).includes(query));
    status.textContent = `${matches.length}件の品種`;
    for (const item of matches.slice(0, 24)) {
      const link = document.createElement('a');
      link.className = 'home-search-card';
      link.href = `cultivars/${encodeURIComponent(item.id)}/`;
      link.textContent = item.name;
      const note = document.createElement('span');
      note.textContent = item.jp || item.classification?.type || '';
      link.append(note);
      grid.append(link);
    }
    if (matches.length > 24) {
      const link = document.createElement('a');
      link.href = `all/?q=${encodeURIComponent(search.value.trim())}`;
      link.textContent = '残りの結果をすべての品種で見る';
      grid.append(link);
    }
  };
  search.addEventListener('input', render);
  data.then(([runtime, publication]) => {
    catalog = runtime.cultivars;
    entities = runtime.entities || {};
    const published = (publication.entries || []).filter(entry => entry.state === 'published');
    const latest = published.filter(entry => entry.publishedAt)
      .sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt))[0];
    const name = catalog.find(item => item.id === latest?.strainId)?.name || '未確認';
    summary.textContent = `${catalog.length}品種収録｜最新：${name}`;
    render();
  }).catch(() => { summary.textContent = '収録情報を読み込めませんでした'; });
  fetch('site-updates.json').then(response => response.json()).then(updates => {
    const list = document.getElementById('updates-list');
    const state = document.getElementById('updates-state');
    if (!list || !state || !Array.isArray(updates.entries)) return;
    state.hidden = true;
    for (const entry of updates.entries.slice(0, 20)) {
      const item = document.createElement('article');
      const heading = document.createElement('strong');
      heading.textContent = `${entry.date}｜${entry.title}`;
      const body = document.createElement('p');
      body.textContent = entry.summary;
      item.append(heading, body);
      list.append(item);
    }
  }).catch(() => {
    const state = document.getElementById('updates-state');
    if (state) state.textContent = '更新履歴を読み込めませんでした';
  });
})();
