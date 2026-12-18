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
  const catalogData = fetch('runtime/catalog.json').then(response => { if (!response.ok) throw Error('catalog unavailable'); return response.json(); });
  const publicationData = fetch('production/publication.json').then(response => { if (!response.ok) throw Error('publication unavailable'); return response.json(); });
  let catalog = null;
  let entities = {};
  let unavailable = false;
  const render = () => {
    const query = normalize(search.value);
    results.hidden = !query;
    grid.replaceChildren();
    if (!query) return;
    if (unavailable) {
      const fallback = el('a', 'すべての品種の検索へ');
      fallback.href = 'all/';
      status.replaceChildren(fallback);
      return;
    }
    if (!catalog) return;
    const matches = catalog.filter(item => normalize([
      item.id, item.name, item.jp, ...(item.aliases || []),
      item.classification?.type, item.breeding?.generation,
      item.lineage?.display, ...(item.lineage?.parents || []), item.lineage?.note,
      ...(item.aromas?.items || []).map(value => typeof value === 'string' ? value : value?.label || value?.display || ''),
      ...(item.terpenes?.items || []), item.origin?.text, item.history?.text,
      ...(item.relations || []).map(relation => entities[relation.entityId]?.name || relation.entityId)
    ].join(' ')).includes(query) || Number.isFinite(window.CSWSearchNameRank(item, query)))
      .sort((left, right) => window.CSWSearchNameRank(left, query) - window.CSWSearchNameRank(right, query));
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
  const latestCards = document.getElementById('home-latest-cards');
  const safeId = value => typeof value === 'string' && /^[a-z0-9-]+$/.test(value);
  const text = value => typeof value === 'string' ? value.trim() : '';
  const el = (tag, value) => {
    const node = document.createElement(tag);
    if (value) node.textContent = value;
    return node;
  };
  const publishedHistory = item => {
    const history = item.history;
    return history?.sourceRefs?.length
      ? text(item.publicContent?.ja?.history) || text(history.presentation?.textJa)
      : '';
  };
  const timeOf = entry => {
    const time = Date.parse(entry.publishedAt || '');
    return Number.isFinite(time) ? time : Number.NEGATIVE_INFINITY;
  };
  // Keep date and tie ordering in sync with the published-cultivar list on /latest/.
  const latestOrder = (a, b) => timeOf(b.entry) - timeOf(a.entry)
    || b.index - a.index || a.entry.strainId.localeCompare(b.entry.strainId, 'en');
  const dateFormat = new Intl.DateTimeFormat('ja-JP', { dateStyle: 'long', timeZone: 'Asia/Tokyo' });
  const renderEditorial = (runtime, publication) => {
    const byId = new Map(runtime.cultivars.filter(item => safeId(item?.id)).map(item => [item.id, item]));
    const published = publication.entries.map((entry, index) => ({ entry, index }))
      .filter(({ entry }) => entry?.state === 'published' && byId.has(entry.strainId))
      .sort(latestOrder);
    document.getElementById('home-cultivar-count').textContent = new Set(published.map(({ entry }) => entry.strainId)).size;
    document.getElementById('home-count-metric').hidden = false;
    const latestDated = published.find(({ entry }) => Number.isFinite(timeOf(entry)));
    if (latestDated) {
      document.getElementById('home-last-published').textContent =
        '最終追加 ' + dateFormat.format(timeOf(latestDated.entry));
    }
    published.slice(0, 3).forEach(({ entry }, index) => {
      const item = byId.get(entry.strainId);
      const li = el('li');
      const card = el('article');
      const link = el('a');
      link.className = 'editorial-home-card';
      link.href = 'cultivars/' + item.id + '/';
      const copy = el('div');
      const headline = el('h3', item.name);
      if (Number.isFinite(timeOf(entry))) {
        const date = el('time', dateFormat.format(timeOf(entry)));
        date.dateTime = new Date(timeOf(entry)).toISOString();
        copy.append(date);
      }
      copy.append(headline);
      const history = publishedHistory(item) || text(item.publicContent?.ja?.lineageNote);
      if (history) {
        const excerpt = el('p', history.replace(/\s+/g, ' '));
        excerpt.className = 'editorial-home-excerpt';
        copy.append(excerpt);
      }
      const visuals = item.visuals || [];
      const primary = visuals.find(image => image?.role === 'primary') || visuals[0];
      const imagePath = primary?.src || '';
      if (/^assets\/cultivars\/[a-z0-9/_\-.]+\.(webp|svg)$/i.test(imagePath) && !imagePath.includes('..')) {
        link.classList.add('has-image');
        const image = el('img');
        image.alt = '';
        image.decoding = 'async';
        if (index !== 0) image.loading = 'lazy';
        image.addEventListener('error', () => {
          image.remove();
          link.classList.remove('has-image');
        }, { once: true });
        image.src = imagePath;
        link.append(image);
      }
      link.append(copy);
      card.append(link);
      li.append(card);
      latestCards.append(li);
    });
    summary.textContent = published.length
      ? byId.size + '品種収録｜最新：' + byId.get(published[0].entry.strainId).name
      : '新着の掲載はありません。';

  };
  search.addEventListener('input', render);
  catalogData.then(runtime => {
    catalog = runtime.cultivars;
    entities = runtime.entities || {};
    render();
  }).catch(() => { unavailable = true; render(); });
  Promise.all([catalogData, publicationData]).then(([runtime, publication]) => {
    renderEditorial(runtime, publication);
  }).catch(() => {
    summary.hidden = false;
    summary.textContent = '新着を読み込めませんでした。';
  });
  const headline = document.getElementById('home-topic-headline');
  const aromaBand = document.getElementById('home-aroma-band');
  const motionButton = document.getElementById('home-band-motion');
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let motionChoice;
  let touchingAromas = false;
  let hoveringAromas = false;
  const motionEnabled = () => motionChoice ?? !reducedMotion.matches;
  motionButton.setAttribute('aria-controls', 'home-topic-headline home-aroma-band');
  aromaBand.addEventListener('touchstart', () => { touchingAromas = true; }, { passive: true });
  const endAromaTouch = event => { touchingAromas = event.targetTouches.length > 0; };
  aromaBand.addEventListener('touchend', endAromaTouch, { passive: true });
  aromaBand.addEventListener('touchcancel', endAromaTouch, { passive: true });
  aromaBand.addEventListener('pointerenter', event => { if (event.pointerType === 'mouse') hoveringAromas = true; });
  aromaBand.addEventListener('pointerleave', event => { if (event.pointerType === 'mouse') hoveringAromas = false; });
  let topics = [];
  let topicIndex = 0;
  let topicTimer;
  let aromaTimer;
  const showTopic = () => {
    headline.textContent = topics[topicIndex].title;
    headline.href = topics[topicIndex].url;
    headline.hidden = false;
  };
  const updateMotion = () => {
    clearInterval(topicTimer);
    clearInterval(aromaTimer);
    const enabled = motionEnabled();
    motionButton.hidden = false;
    motionButton.textContent = enabled ? '動きを止める' : '動きを出す';
    if (!enabled) return;
    if (topics.length > 1) topicTimer = setInterval(() => {
      if (headline.matches(':hover, :focus')) return;
      topicIndex = (topicIndex + 1) % topics.length;
      showTopic();
    }, 5000);
    let direction = 1;
    aromaTimer = setInterval(() => {
      if (touchingAromas || hoveringAromas || aromaBand.matches(':focus-within, :active')) return;
      const max = aromaBand.scrollWidth - aromaBand.clientWidth;
      if (max <= 0) return;
      if (aromaBand.scrollLeft >= max - 1) direction = -1;
      if (aromaBand.scrollLeft <= 0) direction = 1;
      aromaBand.scrollLeft += 2 * direction;
    }, 32);
  };
  motionButton.addEventListener('click', () => {
    motionChoice = !motionEnabled();
    updateMotion();
  });
  reducedMotion.addEventListener('change', updateMotion);
  updateMotion();
  const news = new URL('news/', location.href);
  fetch(news).then(response => {
    if (!response.ok) throw Error('news unavailable');
    return response.text();
  }).then(markup => {
    const list = new DOMParser().parseFromString(markup, 'text/html');
    const seen = new Set();
    topics = Array.from(list.querySelectorAll('main > .article-list > article.article-card > div > h2 > a')).flatMap(link => {
      const href = link.getAttribute('href');
      const title = text(link.textContent);
      if (!title || !/^[a-z0-9]+(?:-[a-z0-9]+)*\/$/.test(href || '') || seen.has(href)) return [];
      seen.add(href);
      return [{ title, url: new URL(href, news).href }];
    });
    if (topics.length) showTopic();
    updateMotion();
  }).catch(() => { /* The Topics index link remains available. */ });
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
