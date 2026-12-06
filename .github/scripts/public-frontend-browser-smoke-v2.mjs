import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const baseUrl = process.env.CSW_BASE_URL || 'http://127.0.0.1:4173/';
const verifyToken = String(process.env.GITHUB_SHA || '').trim();
const navigationUrl = value => {
  const url = new URL(value, baseUrl);
  if (verifyToken) url.searchParams.set('verify', verifyToken);
  return url.href;
};
const chrome = process.env.CHROME_BIN;
if (!chrome) throw new Error('CHROME_BIN is required');

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'csw-chrome-'));
const proc = spawn(chrome, [
  '--headless=new',
  '--no-sandbox',
  '--disable-gpu',
  '--disable-dev-shm-usage',
  '--remote-debugging-port=9222',
  `--user-data-dir=${profile}`,
  'about:blank',
], { stdio: ['ignore', 'ignore', 'pipe'] });

let stderr = '';
proc.stderr.on('data', data => { stderr += String(data); });
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function getJson(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url} HTTP ${response.status}`);
  return response.json();
}

async function waitFor(fn, label, timeout = 15000) {
  const started = Date.now();
  let last;
  while (Date.now() - started < timeout) {
    try {
      last = await fn();
      if (last) return last;
    } catch (error) {
      last = error;
    }
    await sleep(150);
  }
  throw new Error(`Timeout waiting for ${label}${last instanceof Error ? `: ${last.message}` : ''}`);
}

class CDP {
  constructor(url) {
    this.ws = new WebSocket(url);
    this.id = 0;
    this.pending = new Map();
    this.events = [];
  }
  async open(timeout = 20000) {
    await Promise.race([
      new Promise((resolve, reject) => {
        this.ws.addEventListener('open', resolve, { once: true });
        this.ws.addEventListener('error', reject, { once: true });
      }),
      new Promise((_, reject) => setTimeout(() => reject(new Error('CDP websocket open timeout')), timeout)),
    ]);
    this.ws.addEventListener('message', event => {
      const message = JSON.parse(event.data);
      if (message.id) {
        const pending = this.pending.get(message.id);
        if (!pending) return;
        this.pending.delete(message.id);
        clearTimeout(pending.timer);
        message.error
          ? pending.reject(new Error(JSON.stringify(message.error)))
          : pending.resolve(message.result);
      } else {
        this.events.push(message);
      }
    });
  }
  send(method, params = {}, timeout = 20000) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP command timeout: ${method}`));
      }, timeout);
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.ws.send(JSON.stringify({ id, method, params }));
      } catch (error) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(error);
      }
    });
  }
  close() {
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(new Error('CDP closed'));
    }
    this.pending.clear();
    this.ws.close();
  }
}

async function main() {
  await waitFor(async () => {
    try { return await getJson('http://127.0.0.1:9222/json/version'); }
    catch { return false; }
  }, 'Chrome DevTools');

  const pages = await getJson('http://127.0.0.1:9222/json/list');
  const page = pages.find(item => item.type === 'page');
  if (!page) throw new Error('No Chrome page target');

  const cdp = new CDP(page.webSocketDebuggerUrl);
  await cdp.open();
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Page.navigate', { url: navigationUrl(baseUrl) });

  async function evalv(expression) {
    const result = await cdp.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (result.exceptionDetails) throw new Error(`Eval exception: ${result.exceptionDetails.text}`);
    return result.result.value;
  }

  await cdp.send('Page.navigate', { url: navigationUrl(new URL('../', baseUrl).href) });
  await waitFor(() => evalv(`document.readyState==='complete' && /品種収録｜最新：/.test(document.getElementById('home-catalog-summary')?.textContent||'')`), 'home summary');
  const homeLinks = await evalv(`Array.from(document.querySelectorAll('.home-quick-links a')).map(a=>a.getAttribute('href'))`);
  if (JSON.stringify(homeLinks) !== JSON.stringify(['latest/', 'topics/', 'family-tree/', 'all/', 'news/', 'en/'])) throw new Error('Home links mismatch');
  if (await evalv(`!!document.getElementById('latest-disclosure') || !!document.getElementById('all-disclosure')`)) throw new Error('Duplicate home sections');
  await evalv(`(()=>{const e=document.getElementById('search');e.value='Bubble Gum';e.dispatchEvent(new Event('input',{bubbles:true}));return true})()`);
  await waitFor(() => evalv(`!document.getElementById('home-search-results').hidden && document.querySelectorAll('#home-search-grid a').length>0`), 'in-place home search');
  if (!await evalv(`document.querySelector('#home-search-grid a[href$="cultivars/bubble-gum/"]')?.click(), true`)) throw new Error('Home result missing');
  await waitFor(() => evalv(`location.pathname.endsWith('/cultivars/bubble-gum/') && document.querySelector('h1')?.textContent.trim()==='Bubble Gum'`), 'home result opens static detail');
  await cdp.send('Page.navigate', { url: navigationUrl(new URL('../?strain=bubble-gum', baseUrl).href) });
  await waitFor(() => evalv(`location.pathname.endsWith('/cultivars/bubble-gum/') && document.querySelector('h1')?.textContent.trim()==='Bubble Gum'`), 'old home detail link redirects');
  await cdp.send('Page.navigate', { url: navigationUrl(new URL('../latest/', baseUrl).href) });
  await waitFor(() => evalv(`document.readyState==='complete' && document.querySelectorAll('#latest-grid [data-strain-id]').length>=1`), 'latest dedicated page');
  await evalv(`document.querySelector('#latest-grid [data-strain-id]').click(), true`);
  await waitFor(() => evalv(`document.querySelector('#detail-dialog[open] #detail-shell h2')?.textContent.trim().length>0`), 'latest card opens detail');
  await cdp.send('Page.navigate', { url: navigationUrl(new URL('../topics/aromas/sweet/', baseUrl).href) });
  await waitFor(() => evalv(`document.querySelector('a[href$="cultivars/bubble-gum/"] strong')?.textContent.trim()==='Bubble Gum'`), 'topic cultivar link');
  await evalv(`document.querySelector('a[href$="cultivars/bubble-gum/"]').click(), true`);
  await waitFor(() => evalv(`location.pathname.endsWith('/cultivars/bubble-gum/') && document.querySelector('h1')?.textContent.trim()==='Bubble Gum'`), 'topic opens static detail');
  await cdp.send('Page.navigate', { url: navigationUrl(baseUrl) });

  await waitFor(() => evalv(`document.readyState==='complete'`), 'document complete');
  await waitFor(() => evalv(`document.querySelectorAll('#latest-grid [data-strain-id]').length>=1 && document.querySelectorAll('#cultivar-grid [data-strain-id]').length>=1`), 'cultivar cards');
  await evalv(`document.querySelector('#cultivar-grid [data-strain-id]').click(), true`);
  await waitFor(() => evalv(`document.querySelector('#detail-dialog[open] #detail-shell h2')?.textContent.trim().length>0`), 'all card opens detail');
  await evalv(`document.querySelector('#detail-dialog .close-detail').click(), true`);
  await waitFor(() => evalv(`!document.querySelector('#detail-dialog[open]')`), 'all detail closes');
  const initial = await evalv(`({latest:document.querySelectorAll('#latest-grid [data-strain-id]').length,all:document.querySelectorAll('#cultivar-grid [data-strain-id]').length})`);

  const familyExplorerVisible = `location.pathname.endsWith('/family-tree/') && document.querySelector('#family-tree-page').getBoundingClientRect().height>0 && !!document.querySelector('#family-tree-explorer [data-ft-family-anchor="og-kush"]')?.getBoundingClientRect().height && window.__CSWFamilyExplorerV1?.mode==='families'`;
  const allFamilyLink = '.home-family-tree-entry[href="family-tree/"]';
  await waitFor(() => evalv(`document.querySelector('a${allFamilyLink}')?.getBoundingClientRect().height>0`), 'all family tree entry is a visible link');
  await evalv(`document.querySelector('a${allFamilyLink}').click();true`);
  await waitFor(() => evalv(familyExplorerVisible), 'family explorer on dedicated page via all entry');
  const homeFamilyExplorer = await evalv(`(()=>({familyCount:window.__CSWFamilyExplorerV1?.familyCount||0,anchors:[...document.querySelectorAll('[data-ft-family-anchor]')].map(n=>n.dataset.ftFamilyAnchor)}))()`);
  for (const required of ['og-kush','girl-scout-cookies','gelato-33']) {
    if (!homeFamilyExplorer.anchors.includes(required)) throw new Error('Home Family Tree anchor missing: ' + required);
  }
  if (homeFamilyExplorer.familyCount < 6) throw new Error('Home Family Tree family count incomplete: ' + JSON.stringify(homeFamilyExplorer));
  await evalv(`document.querySelector('[data-ft-family-anchor="og-kush"]').click();true`);
  await waitFor(() => evalv(`window.__CSWFamilyExplorerV1?.mode==='members' && window.__CSWFamilyExplorerV1?.familyId==='og-kush' && !!document.querySelector('[data-ft-family-member="ghost-og"]')`), 'OG family member list');
  const ogFamilyMembers = await evalv(`window.__CSWFamilyExplorerV1?.members||[]`);
  for (const required of ['og-kush','ghost-og','the-og-18']) {
    if (!ogFamilyMembers.includes(required)) throw new Error('OG Family Tree member missing: ' + required);
  }
  await evalv(`document.querySelector('[data-ft-family-member="og-kush"]').click();true`);
  await waitFor(() => evalv(`document.querySelector('.csw-family-tree-v1')?.open===true && window.__CSWFamilyTreeViewV1?.centerId==='og-kush'`), 'OG family tree from home');
  await evalv(`document.querySelector('.csw-ft-close').click();true`);
  await waitFor(() => evalv(`document.querySelector('.csw-family-tree-v1')?.open!==true && window.__CSWFamilyExplorerV1?.mode==='members' && window.__CSWFamilyExplorerV1?.familyId==='og-kush' && !new URL(location.href).searchParams.has('strain')`), 'home family tree returns to OG member list');
  await evalv(`document.querySelector('.csw-fx-back').click();true`);
  await waitFor(() => evalv(`window.__CSWFamilyExplorerV1?.mode==='families'`), 'home family explorer returns to family list');
  await cdp.send('Page.navigate', { url: navigationUrl(new URL('../', baseUrl).href) });
  await waitFor(() => evalv(`document.querySelector('.home-quick-links a[href="family-tree/"]')?.textContent.trim()==='系統から探す'`), 'home family tree quick link');
  await evalv(`document.querySelector('.home-quick-links a[href="family-tree/"]').click();true`);
  await waitFor(() => evalv(familyExplorerVisible), 'family explorer on dedicated page via home quick link');
  await cdp.send('Page.navigate', { url: navigationUrl(new URL('?family-tree=1', baseUrl).href) });
  await waitFor(() => evalv(`${familyExplorerVisible} && !new URL(location.href).searchParams.has('family-tree')`), 'legacy family tree URL redirects to dedicated page');
  await cdp.send('Page.navigate', { url: navigationUrl(baseUrl) });
  await waitFor(() => evalv(`location.pathname.endsWith('/all/') && document.querySelectorAll('#cultivar-grid [data-strain-id]').length>=1`), 'returns to all cultivar cards');

  await evalv(`(()=>{const e=document.getElementById('search');e.value='Bubble Gum';e.dispatchEvent(new Event('input',{bubbles:true}));return true})()`);
  await waitFor(() => evalv(`document.querySelectorAll('#cultivar-grid [data-strain-id]').length>=1`), 'search results');
  const searchCount = await evalv(`document.querySelectorAll('#cultivar-grid [data-strain-id]').length`);
  await evalv(`(()=>{const e=document.getElementById('search');e.value='';e.dispatchEvent(new Event('input',{bubbles:true}));return true})()`);

  await evalv(`document.querySelector('[data-explore="sativa"]').click()`);
  await waitFor(() => evalv(`document.querySelector('[data-explore="sativa"]').classList.contains('is-active') && document.querySelectorAll('#cultivar-grid [data-strain-id]').length>=1`), 'sativa filter');
  const sativaCount = await evalv(`document.querySelectorAll('#cultivar-grid [data-strain-id]').length`);
  await evalv(`document.querySelector('[data-explore="all"]').click()`);
  await waitFor(() => evalv(`document.querySelector('[data-explore="all"]').classList.contains('is-active')`), 'type reset');

  await waitFor(() => evalv(`document.querySelectorAll('#generation-options [data-generation]').length>=1`), 'generation options');
  const generation = await evalv(`document.querySelector('#generation-options [data-generation]').dataset.generation`);
  await evalv(`document.querySelector('#generation-options [data-generation]').click()`);
  await waitFor(() => evalv(`document.querySelector('#generation-options [data-generation]').getAttribute('aria-pressed')==='true' && document.querySelectorAll('#cultivar-grid [data-strain-id]').length>=1`), 'generation filter');
  const generationCount = await evalv(`document.querySelectorAll('#cultivar-grid [data-strain-id]').length`);
  await evalv(`document.getElementById('clear-filters').click()`);
  await waitFor(() => evalv(`document.querySelector('#generation-options [data-generation]').getAttribute('aria-pressed')==='false'`), 'generation clear');

  const hasCbd = await evalv(`!!document.querySelector('[data-category="cbd"]')`);
  if (!hasCbd) throw new Error('CBD category control missing');
  await evalv(`document.querySelector('[data-category="cbd"]').click()`);
  await waitFor(() => evalv(`document.querySelector('[data-category="cbd"]').getAttribute('aria-pressed')==='true' && document.querySelectorAll('#cultivar-grid [data-strain-id]').length>=1`), 'CBD category');
  const cbdCount = await evalv(`document.querySelectorAll('#cultivar-grid [data-strain-id]').length`);
  await evalv(`document.getElementById('clear-filters').click()`);
  await waitFor(() => evalv(`document.querySelector('[data-category="cbd"]').getAttribute('aria-pressed')==='false'`), 'category clear');

  await waitFor(() => evalv(`document.querySelectorAll('#breeder-filter option').length>1`), 'breeder options');
  const breeder = await evalv(`Array.from(document.querySelectorAll('#breeder-filter option')).find(o=>o.value)?.value || ''`);
  if (!breeder) throw new Error('No non-empty breeder option');
  await evalv(`(()=>{const e=document.getElementById('breeder-filter');e.value=${JSON.stringify(breeder)};e.dispatchEvent(new Event('change',{bubbles:true}));return e.value})()`);
  await waitFor(() => evalv(`document.getElementById('breeder-filter').value===${JSON.stringify(breeder)} && document.querySelectorAll('#cultivar-grid [data-strain-id]').length>=1`), 'breeder filter');
  const breederCount = await evalv(`document.querySelectorAll('#cultivar-grid [data-strain-id]').length`);
  await evalv(`document.getElementById('clear-filters').click()`);
  await waitFor(() => evalv(`document.getElementById('breeder-filter').value===''`), 'breeder clear');

  await evalv(`document.getElementById('latest-disclosure').open=true;true`);
  const latestId = await evalv(`document.querySelector('#latest-grid [data-strain-id]').dataset.strainId`);
  await evalv(`document.querySelector('#latest-grid [data-strain-id]').click()`);
  await waitFor(() => evalv(`document.getElementById('detail-dialog').open===true && new URL(location.href).searchParams.get('strain')`), 'latest detail open');
  const latestTitle = await evalv(`document.querySelector('#detail-dialog h2')?.textContent?.trim()`);
  await evalv(`document.querySelector('#detail-dialog .close-detail').click()`);
  await waitFor(() => evalv(`document.getElementById('detail-dialog').open===false && !new URL(location.href).searchParams.has('strain')`), 'latest detail close/history');

  await evalv(`document.getElementById('all-disclosure').open=true;true`);
  const allId = await evalv(`document.querySelector('#cultivar-grid [data-strain-id]').dataset.strainId`);
  await evalv(`document.querySelector('#cultivar-grid [data-strain-id]').click()`);
  await waitFor(() => evalv(`document.getElementById('detail-dialog').open===true && new URL(location.href).searchParams.get('strain')`), 'all detail open');
  const allTitle = await evalv(`document.querySelector('#detail-dialog h2')?.textContent?.trim()`);
  await evalv(`document.querySelector('#detail-dialog .close-detail').click()`);
  await waitFor(() => evalv(`document.getElementById('detail-dialog').open===false && !new URL(location.href).searchParams.has('strain')`), 'all detail close/history');

  await cdp.send('Page.navigate', { url: navigationUrl(`${baseUrl}?strain=auto-cinderella-jack`) });
  await waitFor(() => evalv(`document.readyState==='complete'`), 'Auto Cinderella Jack document complete');
  await waitFor(() => evalv(`document.getElementById('detail-dialog').open===true && document.querySelector('.detail-public-v1[data-public-detail-id="auto-cinderella-jack"] [data-cannabinoid-source-context="v1"]')`), 'Auto Cinderella Jack source-declared cannabinoid context');
  const autoCollapsed = await evalv(`(()=>{const card=document.querySelector('.detail-public-v1[data-public-detail-id="auto-cinderella-jack"] .ucd-cannabinoid-card');const grid=card?.querySelector('[data-source-declared-individual-values="v1"]');const context=card?.querySelector('[data-cannabinoid-source-context="v1"]');return {open:!!card?.open,gridDisplay:grid?getComputedStyle(grid).display:null,context:context?.innerText||'',values:[...grid?.querySelectorAll('strong')||[]].map(n=>n.textContent.trim())}})()`);
  if (autoCollapsed.open) throw new Error(`Auto Cinderella Jack cannabinoid card unexpectedly open: ${JSON.stringify(autoCollapsed)}`);
  if (autoCollapsed.gridDisplay !== 'none') throw new Error(`Auto Cinderella Jack individual values visible while collapsed: ${JSON.stringify(autoCollapsed)}`);
  if (!autoCollapsed.context.includes('掲載値 20.84〜25.94%') || !autoCollapsed.context.includes('3検体・5件')) throw new Error(`Auto Cinderella Jack summary context missing: ${JSON.stringify(autoCollapsed)}`);
  await evalv(`document.querySelector('.detail-public-v1[data-public-detail-id="auto-cinderella-jack"] .ucd-cannabinoid-card summary').click()`);
  await waitFor(() => evalv(`(()=>{const card=document.querySelector('.detail-public-v1[data-public-detail-id="auto-cinderella-jack"] .ucd-cannabinoid-card');const grid=card?.querySelector('[data-source-declared-individual-values="v1"]');return !!card?.open && grid && getComputedStyle(grid).display!=='none'})()`), 'Auto Cinderella Jack individual cannabinoid values expanded');
  const autoExpanded = await evalv(`(()=>{const card=document.querySelector('.detail-public-v1[data-public-detail-id="auto-cinderella-jack"] .ucd-cannabinoid-card');const grid=card?.querySelector('[data-source-declared-individual-values="v1"]');return {open:!!card?.open,gridDisplay:grid?getComputedStyle(grid).display:null,values:[...grid?.querySelectorAll('strong')||[]].map(n=>n.textContent.trim())}})()`);
  for (const value of ['20.84%','25.94%','21.3%','22.37%','24.28%']) if (!autoExpanded.values.includes(value)) throw new Error(`Auto Cinderella Jack expanded value missing ${value}: ${JSON.stringify(autoExpanded)}`);

  await cdp.send('Page.navigate', { url: navigationUrl(`${baseUrl}?strain=rush-of-siam`) });
  await waitFor(() => evalv(`document.readyState==='complete'`), 'Rush document complete');
  await waitFor(() => evalv(`document.getElementById('detail-dialog').open===true && document.querySelector('.detail-public-v1[data-public-detail-id="rush-of-siam"]') && document.querySelectorAll('.ucd-aroma-terms [data-aroma-public-term="v1"]').length===8`), 'Rush universal public presentation');
  const rush = await evalv(`(()=>{const root=document.querySelector('.detail-public-v1[data-public-detail-id="rush-of-siam"]');const text=document.getElementById('detail-shell')?.innerText||'';const aroma=[...root.querySelectorAll('.ucd-aroma-terms [data-aroma-public-term="v1"]')].map(node=>({review:node.querySelector('strong')?.textContent?.trim(),meaning:node.querySelector('small')?.textContent?.trim()}));const cannabinoid=[...root.querySelectorAll('.ucd-cannabinoid-grid strong')].map(node=>node.textContent.trim());const ratio=[...root.querySelectorAll('.ucd-ratio-head strong')].map(node=>node.textContent.trim());return {aroma,cannabinoid,ratio,lineageVisible:/Rush of Siam|ネヴィル|Kali China/.test(text),forbiddenEnglish:['ACE Seeds states a 65%','ACE Seeds lists THC at','ACE Seeds lists CBD at','Aroma hierarchy is source-declared','ACE Seeds lists Rush of Siam as','ACE Seeds developed Rush of Siam after Thai Chi'].filter(value=>text.includes(value)),horizontalOverflow:root.scrollWidth>root.clientWidth+1}})()`);
  if (rush.aroma.length !== 8 || rush.aroma.some(item => !item.review || !item.meaning)) throw new Error(`Rush Aroma terminology incomplete: ${JSON.stringify(rush.aroma)}`);
  if (!rush.aroma.some(item => item.review === 'Woody Lemon' && item.meaning)) throw new Error('Rush bilingual Aroma label missing');
  if (!rush.cannabinoid.includes('17.94%') || !rush.cannabinoid.includes('0.04%')) throw new Error(`Rush cannabinoid values missing: ${JSON.stringify(rush.cannabinoid)}`);
  if (!rush.ratio.includes('65%') || !rush.ratio.includes('35%')) throw new Error(`Rush ratio missing: ${JSON.stringify(rush.ratio)}`);
  if (!rush.lineageVisible) throw new Error('Rush lineage missing');
  if (rush.forbiddenEnglish.length) throw new Error(`Rush raw English fallback: ${rush.forbiddenEnglish.join(', ')}`);
  if (rush.horizontalOverflow) throw new Error('Rush detail has horizontal overflow');

  const sampleScopePrepared = await evalv(`(async()=>{const catalog=await window.__CSWRuntimeCatalogPromise;const cultivar=catalog?.cultivars?.find(x=>x.id==='rush-of-siam');const item=cultivar?.cannabinoids?.presentation?.items?.[0];const root=document.querySelector('.detail-public-v1[data-public-detail-id="rush-of-siam"],.ucd-root[data-public-detail-id="rush-of-siam"]');if(!item||!root)return false;window.__CSWSampleScopeSmokeBackup={evidenceType:item.evidenceType,contextLabel:item.contextLabel,evidenceScope:item.evidenceScope};item.evidenceType='SAMPLE_MEASUREMENT';item.contextLabel='確認検体1件';item.evidenceScope='sample';root.appendChild(document.createComment('sample-scope-smoke'));return true})()`);
  if (!sampleScopePrepared) throw new Error('Cannabinoid sample-scope synthetic fixture could not be prepared');
  await waitFor(() => evalv(`(()=>{const root=document.querySelector('.detail-public-v1[data-public-detail-id="rush-of-siam"],.ucd-root[data-public-detail-id="rush-of-siam"]');const cell=root?.querySelector('.ucd-cannabinoid-grid')?.children?.[0];const label=cell?.querySelector('[data-csw-cannabinoid-sample-scope="v1"]');const value=cell?.querySelector('strong');return !!label&&label.textContent.trim()==='確認検体1件'&&value?.nextElementSibling===label&&root?.dataset.cswCannabinoidSampleScope==='v1'})()`), 'visible cannabinoid sample scope in collapsed summary');
  const sampleScopeState = await evalv(`(()=>{const root=document.querySelector('.detail-public-v1[data-public-detail-id="rush-of-siam"],.ucd-root[data-public-detail-id="rush-of-siam"]');const cells=[...root?.querySelectorAll('.ucd-cannabinoid-grid > div')||[]];return {labels:cells.map(cell=>cell.querySelector('[data-csw-cannabinoid-sample-scope="v1"]')?.textContent?.trim()||''),contract:window.__CSWCannabinoidSampleScopeV1||null}})()`);
  if (sampleScopeState.labels[0] !== '確認検体1件') throw new Error(`Cannabinoid sample scope label missing from summary: ${JSON.stringify(sampleScopeState)}`);
  if (sampleScopeState.labels.slice(1).some(Boolean)) throw new Error(`Cannabinoid sample scope leaked to non-sample values: ${JSON.stringify(sampleScopeState)}`);
  if (sampleScopeState.contract?.status !== 'PASS') throw new Error(`Cannabinoid sample scope decorator did not PASS: ${JSON.stringify(sampleScopeState)}`);
  await evalv(`(async()=>{const catalog=await window.__CSWRuntimeCatalogPromise;const cultivar=catalog?.cultivars?.find(x=>x.id==='rush-of-siam');const item=cultivar?.cannabinoids?.presentation?.items?.[0];const backup=window.__CSWSampleScopeSmokeBackup||{};if(item){for(const key of ['evidenceType','contextLabel','evidenceScope']){if(backup[key]===undefined)delete item[key];else item[key]=backup[key]}}delete window.__CSWSampleScopeSmokeBackup;const root=document.querySelector('.detail-public-v1[data-public-detail-id="rush-of-siam"],.ucd-root[data-public-detail-id="rush-of-siam"]');root?.appendChild(document.createComment('sample-scope-smoke-reset'));return true})()`);


  await cdp.send('Page.navigate', { url: navigationUrl(`${baseUrl}?strain=permanent-marker`) });
  await waitFor(() => evalv(`document.readyState==='complete'`), 'Permanent Marker document complete');
  await waitFor(() => evalv(`(()=>{const root=document.querySelector('.detail-public-v1[data-public-detail-id="permanent-marker"],.ucd-root[data-public-detail-id="permanent-marker"]');const lineage=document.querySelector('#detail-shell .ucd-lineage');return document.getElementById('detail-dialog').open===true && !!root && !!lineage && root.dataset.permanentMarkerLineageCollapsed==='v1'})()`), 'Permanent Marker collapsed lineage ready');
  const permanentMarkerLineage = await evalv(`(()=>{const root=document.querySelector('.detail-public-v1[data-public-detail-id="permanent-marker"],.ucd-root[data-public-detail-id="permanent-marker"]');const shell=document.getElementById('detail-shell');const lineage=shell?.querySelector('.ucd-lineage');const note=lineage?.querySelector(':scope > div > p');const external=shell?.querySelector('[data-lineage-note-v1="true"]');const noteText=note?.textContent?.trim()||'';return {noteText,open:!!lineage?.open,external:!!external,marker:root?.dataset.permanentMarkerLineageCollapsed||'',horizontalOverflow:(root?root.scrollWidth>root.clientWidth+1:true)||(shell?shell.scrollWidth>shell.clientWidth+1:true)}})()`);
  if (!permanentMarkerLineage.noteText.includes('親側のS1／Bx1／F2表記') || !permanentMarkerLineage.noteText.includes('完成したPermanent Marker自体の世代記号')) throw new Error(`Permanent Marker lineage generation note missing: ${JSON.stringify(permanentMarkerLineage)}`);
  if (permanentMarkerLineage.open || permanentMarkerLineage.external || permanentMarkerLineage.marker !== 'v1') throw new Error(`Permanent Marker lineage should start collapsed with note inside: ${JSON.stringify(permanentMarkerLineage)}`);
  if (permanentMarkerLineage.horizontalOverflow) throw new Error('Permanent Marker collapsed lineage causes horizontal overflow');
  await evalv(`document.querySelector('#detail-shell .ucd-lineage > summary').click();true`);
  await waitFor(() => evalv(`document.querySelector('#detail-shell .ucd-lineage')?.open===true`), 'Permanent Marker lineage opens on demand');
  const permanentMarkerOpened = await evalv(`(()=>{const lineage=document.querySelector('#detail-shell .ucd-lineage');const note=lineage?.querySelector(':scope > div > p');return {open:!!lineage?.open,noteVisible:!!note&&getComputedStyle(note).display!=='none'}})()`);
  if (!permanentMarkerOpened.open || !permanentMarkerOpened.noteVisible) throw new Error(`Permanent Marker lineage did not open on demand: ${JSON.stringify(permanentMarkerOpened)}`);

  await cdp.send('Page.navigate', { url: navigationUrl(`${baseUrl}?strain=new-caledonia`) });
  await waitFor(() => evalv(`document.readyState==='complete'`), 'New Caledonia document complete');
  await waitFor(() => evalv(`document.getElementById('detail-dialog').open===true && document.querySelector('.detail-public-v1[data-public-detail-id="new-caledonia"]') && document.querySelector('.ucd-lineage summary strong')`), 'New Caledonia universal lineage');
  if (await evalv(`!!document.querySelector('#detail-shell [data-lineage-note-v1="true"]')`)) throw new Error('Permanent Marker lineage note leaked to New Caledonia');
  const newCaledonia = await evalv(`(()=>{const root=document.querySelector('.detail-public-v1[data-public-detail-id="new-caledonia"]');const lineage=document.querySelector('.ucd-lineage summary strong')?.textContent?.trim()||'';return {lineage,generic:lineage==='系譜情報',horizontalOverflow:root.scrollWidth>root.clientWidth+1}})()`);
  if (newCaledonia.lineage !== 'New Caledonia系統（P2・サティバ）') throw new Error(`New Caledonia canonical lineage missing: ${JSON.stringify(newCaledonia)}`);
  if (newCaledonia.generic) throw new Error('New Caledonia generic lineage fallback rendered');
  if (newCaledonia.horizontalOverflow) throw new Error('New Caledonia detail has horizontal overflow');

  await cdp.send('Page.navigate', { url: navigationUrl(`${baseUrl}?strain=shaman`) });
await waitFor(() => evalv(`document.readyState==='complete'`), 'Shaman document complete');
await waitFor(() => evalv(`document.getElementById('detail-dialog').open===true && document.querySelector('.detail-public-v1[data-public-detail-id="shaman"] [data-ucd-tab="morphology"]')`), 'Shaman Morphology presentation');
await evalv(`document.querySelector('.detail-public-v1[data-public-detail-id="shaman"] [data-ucd-tab="morphology"]').click()`);
await waitFor(() => evalv(`(()=>{const root=document.querySelector('.detail-public-v1[data-public-detail-id="shaman"]');const tab=root?.querySelector('[data-ucd-tab="morphology"]');const panel=root?.querySelector('[data-ucd-panel="morphology"]');return tab?.getAttribute('aria-expanded')==='true' && panel && panel.hidden===false && panel.querySelector('[data-morphology-presentation="v1"]')})()`), 'Shaman Morphology panel open');
const shamanMorphology = await evalv(`(()=>{const root=document.querySelector('.detail-public-v1[data-public-detail-id="shaman"]');const panel=root?.querySelector('[data-ucd-panel="morphology"]');const text=panel?.innerText||'';return {text,state:window.__CSWMorphologyPresentationV1||null,horizontalOverflow:root.scrollWidth>root.clientWidth+1}})()`);
if (!shamanMorphology.text.includes('背が高く開いたサティバ寄りの株姿') || !shamanMorphology.text.includes('約半数の表現型')) throw new Error(`Shaman Morphology Japanese summary missing: ${JSON.stringify(shamanMorphology)}`);
if (shamanMorphology.text.includes('tall open sativa structure') || shamanMorphology.text.includes('open branching with long internodes')) throw new Error(`Shaman raw PRIVATE morphology leaked: ${JSON.stringify(shamanMorphology)}`);
if (shamanMorphology.state?.status !== 'PASS' || shamanMorphology.state?.cultivarId !== 'shaman') throw new Error(`Shaman Morphology presentation state invalid: ${JSON.stringify(shamanMorphology.state)}`);
if (shamanMorphology.horizontalOverflow) throw new Error('Shaman Morphology detail has horizontal overflow');

  const flavorCatalog = await getJson(new URL("../runtime/catalog.json", baseUrl).href);
  const flavorTarget = (flavorCatalog.cultivars || []).find(cultivar =>
    ['confirmed','disputed'].includes(cultivar?.flavors?.status) &&
    Array.isArray(cultivar?.flavors?.items) && cultivar.flavors.items.length
  );
  let flavor = null;
  if (flavorTarget) {
    await cdp.send('Page.navigate', { url: navigationUrl(`${baseUrl}?strain=${encodeURIComponent(flavorTarget.id)}`) });
    await waitFor(() => evalv(`document.readyState==='complete'`), 'Flavor target document complete');
    await waitFor(() => evalv(`document.getElementById('detail-dialog').open===true && document.querySelector('.detail-public-v1[data-public-detail-id="${flavorTarget.id}"] [data-ucd-tab="flavor"]') && document.querySelector('.detail-public-v1[data-public-detail-id="${flavorTarget.id}"] [data-profile-kind="flavor"]')`), 'Flavor universal presentation');
    await evalv(`document.querySelector('.detail-public-v1[data-public-detail-id="${flavorTarget.id}"] [data-ucd-tab="flavor"]').click()`);
    await waitFor(() => evalv(`(()=>{const root=document.querySelector('.detail-public-v1[data-public-detail-id="${flavorTarget.id}"]');const btn=root?.querySelector('[data-ucd-tab="flavor"]');const panel=root?.querySelector('[data-profile-kind="flavor"]');return btn?.getAttribute('aria-expanded')==='true' && panel && !panel.hidden})()`), 'Flavor panel expanded');
    flavor = await evalv(`(()=>{const root=document.querySelector('.detail-public-v1[data-public-detail-id="${flavorTarget.id}"]');const panel=root?.querySelector('[data-profile-kind="flavor"]');return {id:${JSON.stringify(flavorTarget.id)},grouped:root?.dataset.cswStagedSensory==='v1',text:panel?.innerText||'',items:[...panel?.querySelectorAll('.ucd-flavor-terms span')||[]].map(n=>({raw:(n.dataset.flavorPublicRaw||n.querySelector('strong')?.textContent||n.textContent||'').trim(),text:(n.textContent||'').trim()})),horizontalOverflow:root.scrollWidth>root.clientWidth+1}})()`);
    for (const item of flavorTarget.flavors.items) if (!flavor.items.some(entry=>entry.raw.toLowerCase()===String(item).trim().toLowerCase())) throw new Error(`Flavor item missing ${item}: ${JSON.stringify(flavor)}`);
    const flavorLabel = flavor.grouped || ['fat-banana-auto','blue-gelato-41'].includes(flavorTarget.id) ? 'フレーバー' : '味わい';
    if (!flavor.text.includes(flavorLabel)) throw new Error(`Flavor Japanese label missing ${flavorLabel}: ${JSON.stringify(flavor)}`);
    if (flavor.horizontalOverflow) throw new Error(`Flavor detail has horizontal overflow: ${JSON.stringify(flavor)}`);
  }

  await cdp.send('Page.navigate', { url: navigationUrl(`${baseUrl}?strain=apple-fritter`) });
await waitFor(() => evalv(`document.readyState==='complete'`), 'Apple Fritter sensory document complete');
const appleSensory = await waitFor(() => evalv(`(()=>{const root=document.querySelector('.detail-public-v1[data-public-detail-id="apple-fritter"]');if(root?.dataset.sensorySemanticPresentation!=='v1'||root.querySelectorAll('[data-csw-staged-sensory-sub]').length!==3)return false;const children=[...root.querySelectorAll('[data-csw-staged-sensory-sub]')].map(button=>({kind:button.dataset.cswStagedSensorySub,label:button.querySelector('span')?.textContent.trim()||'',helper:button.querySelector('small')?.textContent.trim()||''}));const unknown=['aroma','terpene'].filter(kind=>root.querySelector('[data-ucd-panel="'+kind+'"]')?.dataset.unavailableDetailCard==='v1');return {children,unknown,overflow:root.scrollWidth>root.clientWidth+1}})()`), 'Apple Fritter sensory semantic presentation');
if (JSON.stringify(appleSensory.children)!==JSON.stringify([{kind:'aroma',label:'アロマ',helper:'鼻で感じる香り'},{kind:'flavor',label:'フレーバー',helper:'口に含んだ時に感じる風味'},{kind:'terpene',label:'テルペン',helper:'確認できた成分情報'}])) throw new Error(`Apple Fritter sensory semantics mismatch: ${JSON.stringify(appleSensory)}`);
if (JSON.stringify(appleSensory.unknown)!==JSON.stringify(['aroma','terpene'])) throw new Error(`Apple Fritter UNKNOWN domain mismatch: ${JSON.stringify(appleSensory)}`);
if (appleSensory.overflow) throw new Error('Apple Fritter sensory presentation has horizontal overflow');

  await cdp.send('Page.navigate', { url: navigationUrl(`${baseUrl}?strain=blue-gelato-41`) });
  await waitFor(() => evalv(`document.readyState==='complete'`), 'Blue Gelato 41 document complete');
  await waitFor(() => evalv(`(()=>{const root=document.querySelector('.detail-public-v1[data-public-detail-id="blue-gelato-41"]');return !!root && root.querySelectorAll('[data-csw-staged-sensory-parent="v1"]').length===1 && root.querySelectorAll('[data-csw-staged-ec-parent="v1"]').length===1})()`), 'Blue Gelato grouped controls');
  const blueTop = await evalv(`(()=>{const root=document.querySelector('.detail-public-v1[data-public-detail-id="blue-gelato-41"]');return [...root.querySelectorAll('.ucd-profile-nav > [data-ucd-tab]')].filter(x=>x.matches('[data-ucd-tab]')&&getComputedStyle(x).display!=='none').map(x=>x.innerText.trim())})()`);
  if (blueTop.filter(x=>x.includes('香味・テルペン')).length!==1 || blueTop.filter(x=>x.includes('効果・栽培')).length!==1) throw new Error(`Blue Gelato top groups mismatch ${JSON.stringify(blueTop)}`);
  if (blueTop.some(x=>['香り','フレーバー','味わい','風味','テルペン'].includes(x))) throw new Error(`Blue Gelato duplicate sensory top control ${JSON.stringify(blueTop)}`);
  await evalv(`document.querySelector('[data-csw-staged-sensory-parent="v1"]').click()`);
  const blueSensoryHelpers = await evalv(`[...document.querySelectorAll('[data-csw-staged-sensory-sub]')].map(button=>({kind:button.dataset.cswStagedSensorySub,label:button.querySelector('span')?.textContent.trim()||'',helper:button.querySelector('small')?.textContent.trim()||''}))`);
  if (JSON.stringify(blueSensoryHelpers)!==JSON.stringify([{kind:'aroma',label:'アロマ',helper:'鼻で感じる香り'},{kind:'flavor',label:'フレーバー',helper:'口に含んだ時に感じる風味'},{kind:'terpene',label:'テルペン',helper:'確認できた成分情報'}])) throw new Error(`Blue Gelato sensory semantics mismatch: ${JSON.stringify(blueSensoryHelpers)}`);
  await evalv(`document.querySelector('[data-csw-staged-sensory-sub="aroma"]').click()`);
  const blueAroma = await waitFor(() => evalv(`(()=>{const p=document.querySelector('[data-profile-kind="aroma"]');if(!p||p.hidden)return false;return [...p.querySelectorAll('[data-aroma-public-term="v1"] strong')].map(x=>x.textContent.trim())})()`), 'Blue Gelato aroma child');
  for (const term of ['Fresh','Fruity','Berry']) if (!blueAroma.includes(term)) throw new Error(`Blue Gelato Aroma missing ${term}: ${JSON.stringify(blueAroma)}`);
  await evalv(`document.querySelector('[data-csw-staged-sensory-sub="flavor"]').click()`);
  const blueFlavor = await waitFor(() => evalv(`(()=>{const p=document.querySelector('[data-profile-kind="flavor"]');if(!p||p.hidden)return false;return {text:p.innerText,items:[...p.querySelectorAll('.ucd-flavor-terms span')].map(x=>x.textContent.trim())}})()`), 'Blue Gelato flavor child');
  for (const term of ['スイート','アーシー','シトラス']) if (!blueFlavor.items.includes(term)) throw new Error(`Blue Gelato Flavor missing ${term}: ${JSON.stringify(blueFlavor)}`);
  if(!blueFlavor.text.includes('フレーバー')) throw new Error('Blue Gelato Flavor label not normalized');
  const blueTerpeneState = await evalv(`(()=>{
    const button=document.querySelector('[data-csw-staged-sensory-sub="terpene"]');
    const panel=document.querySelector('[data-profile-kind="terpene"]');
    const chevron=button?.querySelector(':scope > i');
    const verification=document.querySelector('[data-csw-verification-kind="terpene"]');
    return {
      state:button?.dataset.cswDetailState||'',
      ariaDisabled:button?.getAttribute('aria-disabled')||'',
      tabIndex:button?.getAttribute('tabindex')||'',
      disabled:button?.disabled===true,
      pointerEvents:button?getComputedStyle(button).pointerEvents:'',
      chevronVisible:!!chevron&&getComputedStyle(chevron).display!=='none',
      panelHidden:panel?.hidden===true,
      message:panel?.textContent||'',
      verification:verification?.textContent||''
    };
  })()`);
  if(blueTerpeneState.state!=='inactive'||blueTerpeneState.ariaDisabled!=='true'||blueTerpeneState.tabIndex!=='-1'||!blueTerpeneState.disabled||blueTerpeneState.pointerEvents!=='none'||blueTerpeneState.chevronVisible||!blueTerpeneState.panelHidden) throw new Error(`Blue Gelato UNKNOWN terpene should be inactive: ${JSON.stringify(blueTerpeneState)}`);
  if(!blueTerpeneState.message.includes('個別テルペンは確認できていません')||!blueTerpeneState.verification.includes('テルペン：未確認')) throw new Error(`Blue Gelato UNKNOWN terpene reason missing: ${JSON.stringify(blueTerpeneState)}`);
  await evalv(`document.querySelector('[data-csw-staged-sensory-sub="terpene"]').click();true`);
  const blueTerpeneStayedClosed = await evalv(`document.querySelector('[data-profile-kind="terpene"]')?.hidden===true`);
  if(!blueTerpeneStayedClosed) throw new Error('Blue Gelato inactive terpene opened after click');
  await evalv(`document.querySelector('[data-csw-staged-ec-parent="v1"]').click()`);
  await evalv(`document.querySelector('[data-csw-staged-ec-sub="effects"]').click()`);
  const blueEffects = await waitFor(() => evalv(`(()=>{const s=document.querySelector('[data-csw-staged-ec-section="effects"]');if(!s||s.hidden)return false;return [...s.querySelectorAll('.csw-staged-effect-terms span')].map(x=>x.textContent.trim())})()`), 'Blue Gelato effects child');
  for (const term of ['頭がクリア','活力','創造的']) if (!blueEffects.includes(term)) throw new Error(`Blue Gelato Effect missing ${term}: ${JSON.stringify(blueEffects)}`);
  await evalv(`document.querySelector('[data-csw-staged-ec-sub="cultivation"]').click()`);
  const blueCultivation = await waitFor(() => evalv(`(()=>{const s=document.querySelector('[data-csw-staged-ec-section="cultivation"]');if(!s||s.hidden)return false;return {labels:[...s.querySelectorAll('.csw-staged-cultivation-row small')].map(x=>x.textContent.trim()),values:[...s.querySelectorAll('.csw-staged-cultivation-value')].map(x=>x.textContent.trim())}})()`), 'Blue Gelato cultivation child');
  for (const value of ['110〜150 cm','700〜800 g/m²','63〜70日','150〜200 cm','2500〜3000 g/株','10月 第2〜第3週']) if (!blueCultivation.values.includes(value)) throw new Error(`Blue Gelato cultivation missing ${value}: ${JSON.stringify(blueCultivation)}`);
  if(!blueCultivation.labels.includes('収穫時期')) throw new Error(`Blue Gelato harvest label missing: ${JSON.stringify(blueCultivation.labels)}`);
  const blueOverflow = await evalv(`(()=>{const r=document.querySelector('.detail-public-v1[data-public-detail-id="blue-gelato-41"]');return r.scrollWidth>r.clientWidth+1||document.documentElement.scrollWidth>document.documentElement.clientWidth+1})()`);
  if(blueOverflow) throw new Error('Blue Gelato detail has horizontal overflow');

  const childRelationshipCases = [
    { parentId: 'acapulco-gold', childIds: ['skunk-1'] },
    { parentId: 'ak-47', childIds: ['serious-happiness', 'white-russian'] },
    { parentId: 'warlock', childIds: ['serious-happiness'] },
    { parentId: 'papaya', childIds: ['california-octane'] },
    { parentId: 'skunk-1', childIds: ['critical-mass', 'early-skunk', 'mazar', 'sensi-skunk', 'shiva-skunk', 'super-skunk', 'tangie'] },
    { parentId: 'super-skunk', childIds: ['sour-diesel'] },
    { parentId: 'sunset-sherbert', childIds: ['blue-gelato-41'] },
    { parentId: 'og-kush', childIds: ['bruce-banner-3', 'cataract-kush'] },
    { parentId: 'ogkb', childIds: ['do-si-dos'] },
    { parentId: 'face-off-og-bx1', childIds: ['do-si-dos'] },
    { parentId: 'chem-d', childIds: ['gmo-cookies'] },
    { parentId: 'forum-gsc', childIds: ['gmo-cookies'] },
    { parentId: 'gelato-33', childIds: ['ice-cream-cake', 'lemon-cherry-gelato'] }
  ];
  const childRelationshipResults = [];
  for (const testCase of childRelationshipCases) {
    await cdp.send('Page.navigate', { url: navigationUrl(`${baseUrl}?strain=${encodeURIComponent(testCase.parentId)}`) });
    await waitFor(() => evalv(`document.readyState==='complete'`), `${testCase.parentId} relationship document complete`);
    await waitFor(() => evalv(`(()=>{
      const root=document.querySelector('.detail-public-v1[data-public-detail-id="${testCase.parentId}"],.ucd-root[data-public-detail-id="${testCase.parentId}"]');
      const lineage=document.querySelector('#detail-shell .ucd-lineage');
      const rows=[...lineage?.querySelectorAll('[data-child-relationship]')||[]];
      return root?.dataset.sitewideLineageRelationships==='v1' && rows.length===${testCase.childIds.length};
    })()`), `${testCase.parentId} child relationships rendered`);
    const relationshipState = await evalv(`(()=>{
      const root=document.querySelector('.detail-public-v1[data-public-detail-id="${testCase.parentId}"],.ucd-root[data-public-detail-id="${testCase.parentId}"]');
      const lineage=document.querySelector('#detail-shell .ucd-lineage');
      const body=lineage?.querySelector(':scope > div');
      const rows=[...lineage?.querySelectorAll('[data-child-relationship]')||[]].map(row=>({
        id:row.dataset.childRelationship,
        name:row.querySelector('.csw-name-rel-name')?.textContent.trim()||'',
        lineage:row.querySelector('.csw-name-rel-lineage')?.textContent.trim()||'',
        label:row.querySelector('.csw-name-rel-label')?.textContent.replace(/\\s+/g,' ').trim()||''
      }));
      const evidence=body?.querySelector(':scope > .ucd-evidence-row');
      return {
        rows,
        state:window.__CSWSitewideLineageRelationshipsV1||null,
        evidenceLast:!!body&&(!evidence||body.lastElementChild===evidence),
        overflow:(root?root.scrollWidth>root.clientWidth+1:true)||(document.getElementById('detail-shell')?.scrollWidth>document.getElementById('detail-shell')?.clientWidth+1)
      };
    })()`);
    const actualIds = relationshipState.rows.map(row=>row.id);
    if (JSON.stringify(actualIds)!==JSON.stringify(testCase.childIds)) throw new Error(`${testCase.parentId} child IDs mismatch: ${JSON.stringify(relationshipState)}`);
    if (relationshipState.rows.some(row=>!row.name||!row.lineage||!row.label.includes('子系統')||!row.label.includes('CHILD LINE'))) throw new Error(`${testCase.parentId} child relationship content invalid: ${JSON.stringify(relationshipState)}`);
    if (relationshipState.state?.status!=='PASS'||relationshipState.state?.cultivarId!==testCase.parentId||relationshipState.state?.childCount!==testCase.childIds.length) throw new Error(`${testCase.parentId} relationship state invalid: ${JSON.stringify(relationshipState)}`);
    if (!relationshipState.evidenceLast) throw new Error(`${testCase.parentId} lineage evidence footer not last`);
    if (relationshipState.overflow) throw new Error(`${testCase.parentId} child relationship overflow`);
    childRelationshipResults.push({parentId:testCase.parentId,childIds:actualIds});
  }

  await cdp.send('Page.navigate', { url: navigationUrl(`${baseUrl}?strain=og-kush`) });
  await waitFor(() => evalv(`document.readyState==='complete'`), 'OG Kush selection document complete');
  await waitFor(() => evalv(`(()=>{
    const root=document.querySelector('.detail-public-v1[data-public-detail-id="og-kush"],.ucd-root[data-public-detail-id="og-kush"]');
    const lineage=document.querySelector('#detail-shell .ucd-lineage');
    return root?.dataset.sitewideLineageRelationships==='v1' && lineage?.querySelectorAll('[data-selection-relationship="the-og-18"]').length===1;
  })()`), 'OG Kush selection relationship rendered');
  const ogRelationshipState = await evalv(`(()=>{
    const root=document.querySelector('.detail-public-v1[data-public-detail-id="og-kush"],.ucd-root[data-public-detail-id="og-kush"]');
    const lineage=document.querySelector('#detail-shell .ucd-lineage');
    const body=lineage?.querySelector(':scope > div');
    const childRows=[...lineage?.querySelectorAll('[data-child-relationship]')||[]].map(row=>row.dataset.childRelationship);
    const selectionRows=[...lineage?.querySelectorAll('[data-selection-relationship]')||[]].map(row=>({
      id:row.dataset.selectionRelationship,
      name:row.querySelector('.csw-name-rel-name')?.textContent.trim()||'',
      relationship:row.querySelector('.csw-name-rel-lineage')?.textContent.trim()||'',
      label:row.querySelector('.csw-name-rel-label')?.textContent.replace(/\\s+/g,' ').trim()||''
    }));
    const evidence=body?.querySelector(':scope > .ucd-evidence-row');
    return {
      childRows,
      selectionRows,
      state:window.__CSWSitewideLineageRelationshipsV1||null,
      evidenceLast:!!body&&body.lastElementChild===evidence,
      overflow:(root?root.scrollWidth>root.clientWidth+1:true)||(document.getElementById('detail-shell')?.scrollWidth>document.getElementById('detail-shell')?.clientWidth+1)
    };
  })()`);
  if (JSON.stringify(ogRelationshipState.childRows)!==JSON.stringify(['bruce-banner-3', 'cataract-kush'])) throw new Error(`OG Kush CHILD LINE must contain only Cataract Kush: ${JSON.stringify(ogRelationshipState)}`);
  if (ogRelationshipState.selectionRows.length!==1) throw new Error(`OG Kush selection row count invalid: ${JSON.stringify(ogRelationshipState)}`);
  const ogSelection=ogRelationshipState.selectionRows[0];
  if (ogSelection.id!=='the-og-18'||ogSelection.name!=='The OG #18'||!ogSelection.relationship||!ogSelection.label.includes('選抜系統')||!ogSelection.label.includes('SELECTION')) throw new Error(`OG Kush selection relationship content invalid: ${JSON.stringify(ogRelationshipState)}`);
  if (/\\b(?:S1|BX)\\b/i.test(ogSelection.relationship)||/\\b(?:S1|BX)\\b/i.test(ogSelection.label)) throw new Error(`The OG #18 selection rail must not resolve the S1/BX generation conflict: ${JSON.stringify(ogRelationshipState)}`);
  if (ogRelationshipState.state?.status!=='PASS'||ogRelationshipState.state?.cultivarId!=='og-kush'||ogRelationshipState.state?.childCount!==2||ogRelationshipState.state?.selectionCount!==1) throw new Error(`OG Kush typed relationship state invalid: ${JSON.stringify(ogRelationshipState)}`);
  if (!ogRelationshipState.evidenceLast) throw new Error('OG Kush lineage evidence footer not last');
  if (ogRelationshipState.overflow) throw new Error('OG Kush typed relationship presentation overflow');

  const familyTreeSource = fs.readFileSync('family-tree-v1.js', 'utf8');
  const familyTreeInternalRelationInvariants = [
    "type: 'selected-cut', label: 'selected cut'",
    "type: 'bx', label: 'BX'",
    "type: 'other', label: 'bagseed'",
    "type: 'selection', label: 'selected line'",
    "type: 's1', label: 'S1'",
    "type: 'parent', label: 'parent'"
  ];
  for (const invariant of familyTreeInternalRelationInvariants) {
    if (!familyTreeSource.includes(invariant)) throw new Error('Family Tree internal relation semantics changed: ' + invariant);
  }
  const familyTreeForbiddenMultiParentSelectionEdges = [
    'sunset sherbert>gelato-33',
    'thin mint gsc>gelato-33',
    'chem d>gmo-cookies',
    'forum gsc>gmo-cookies',
    'pink guava>rainbow-sherbert-11',
    'sunset sherbert>rainbow-sherbert-11',
    'black cherry punch>super-boof',
    'tropicana cookies>super-boof'
  ];
  for (const key of familyTreeForbiddenMultiParentSelectionEdges) {
    if (familyTreeSource.includes("['" + key + "'")) throw new Error('Family Tree multi-parent selection edge regression: ' + key);
  }
  if (!familyTreeSource.includes('FAMILY_TREE_MULTI_PARENT_SELECTION_EDGE_FORBIDDEN')) {
    throw new Error('Family Tree multi-parent selection guard missing');
  }

  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });

  await cdp.send('Page.navigate', { url: navigationUrl(baseUrl + '?strain=do-si-dos') });
  await waitFor(() => evalv("document.readyState==='complete'"), 'Do-Si-Dos family tree document complete');
  await waitFor(() => evalv("!!document.querySelector('.detail-public-v1[data-public-detail-id=\"do-si-dos\"],.ucd-root[data-public-detail-id=\"do-si-dos\"]') && !!document.querySelector('[data-family-tree-entry=\"v1\"]')"), 'Do-Si-Dos family tree entry');
  const lineageCardBeforeFamilyTree = await evalv("document.querySelectorAll('#detail-shell .ucd-lineage').length");
  if (!lineageCardBeforeFamilyTree) throw new Error('Lineage card missing before Family Tree open');
  await evalv("document.querySelector('[data-family-tree-entry=\"v1\"]').click();true");
  await waitFor(() => evalv("document.querySelector('.csw-family-tree-v1')?.open===true && window.__CSWFamilyTreeViewV1?.centerId==='do-si-dos'"), 'Do-Si-Dos Family Tree open');
  const familyTreeLayering = await evalv("(()=>{const tree=document.querySelector('.csw-family-tree-v1');const detail=document.getElementById('detail-dialog');const top=document.elementFromPoint(Math.floor(innerWidth/2),40);return {treeOpen:tree?.open===true,detailOpen:detail?.open===true,topInsideTree:!!top?.closest('.csw-family-tree-v1')}})()");
  if (!familyTreeLayering.treeOpen || !familyTreeLayering.detailOpen || !familyTreeLayering.topInsideTree) throw new Error('Family Tree top-layer visibility guard failed: ' + JSON.stringify(familyTreeLayering));
  await waitFor(() => evalv("(()=>{const labels=[...document.querySelectorAll('.csw-ft-edge-label')].map(n=>n.textContent);return labels.includes('選抜クローン · 表示のみ')&&labels.includes('BX · 表示のみ')})()"), 'Do-Si-Dos Family Tree edge labels');

  const familyTreeDoSiDos = await evalv("(()=>({state:window.__CSWFamilyTreeViewV1||null,center:document.querySelector('.csw-ft-node.is-current .csw-ft-copy strong')?.textContent||'',currentMeta:document.querySelector('.csw-ft-node.is-current .csw-ft-copy small')?.textContent||'',cswMetaCount:[...document.querySelectorAll('.csw-ft-node:not(.is-current) .csw-ft-copy small')].filter(n=>n.textContent==='CSW').length,footer:document.querySelector('.csw-ft-footer')?.textContent||'',ogkb:!!document.querySelector('[data-ft-node-id=\"ogkb\"]'),faceOffBx1:!!document.querySelector('[data-ft-node-id=\"face-off-og-bx1\"]'),gsc:!!document.querySelector('[data-ft-node-id=\"girl-scout-cookies\"]'),faceOffRoot:!!document.querySelector('[data-ft-node-id=\"face-off-og\"]'),faceOffUnpublished:[...document.querySelectorAll('.csw-ft-node.is-unpublished strong')].some(n=>n.textContent==='Face Off OG'),labels:[...document.querySelectorAll('.csw-ft-edge-label')].map(n=>n.textContent),levelLabels:[...document.querySelectorAll('.csw-ft-level')].map(n=>n.dataset.levelLabel||''),arrowedPathCount:[...document.querySelectorAll('.csw-ft-svg path')].filter(n=>n.getAttribute('marker-end')==='url(#csw-ft-arrow-v1)').length,depths:[...document.querySelectorAll('.csw-ft-level')].map(n=>Number(n.dataset.depth)),pageOverflow:document.documentElement.scrollWidth>window.innerWidth+1}))()");
  if (familyTreeDoSiDos.center !== 'Do-Si-Dos') throw new Error('Do-Si-Dos Family Tree center mismatch: ' + JSON.stringify(familyTreeDoSiDos));
  const approvedLineageProof = await evalv("(()=>{const svg=document.querySelector('.csw-ft-svg');const segments=[...svg.querySelectorAll('path[data-ft-approved-pair=do-si-dos]')];return {jointCount:svg.querySelectorAll('circle[data-ft-pair-junction=do-si-dos]').length,joinedSegments:segments.length,joinedArrows:segments.filter(p=>p.getAttribute('marker-end')==='url(#csw-ft-arrow-v1)').length,evidenceButtons:document.querySelectorAll('.csw-ft-evidence-button[data-ft-evidence-claim=csw-lineage-claim-do-si-dos-direct-parents-v1]').length,heldEdges:svg.querySelectorAll('path[data-ft-admission=held]').length};})()");
  if (approvedLineageProof.jointCount !== 1 || approvedLineageProof.joinedSegments !== 3 || approvedLineageProof.joinedArrows !== 1 || approvedLineageProof.evidenceButtons !== 1 || !approvedLineageProof.heldEdges) throw new Error('Approved paired direct parents / separate held legacy relationships failed: ' + JSON.stringify(approvedLineageProof));

  if (!familyTreeDoSiDos.ogkb || !familyTreeDoSiDos.faceOffBx1 || !familyTreeDoSiDos.gsc || !familyTreeDoSiDos.faceOffRoot || familyTreeDoSiDos.faceOffUnpublished) throw new Error('Do-Si-Dos Family Tree node coverage incomplete: ' + JSON.stringify(familyTreeDoSiDos));
  if (!familyTreeDoSiDos.labels.includes('選抜クローン · 表示のみ') || !familyTreeDoSiDos.labels.includes('BX · 表示のみ') || familyTreeDoSiDos.labels.includes('親')) throw new Error('Family Tree special-only relation labels invalid: ' + JSON.stringify(familyTreeDoSiDos.labels));
  for (const requiredLevelLabel of ['祖先（2世代前）','親','現在']) {
    if (!familyTreeDoSiDos.levelLabels.includes(requiredLevelLabel)) throw new Error('Family Tree generation level label missing: ' + requiredLevelLabel);
  }
  if (familyTreeDoSiDos.arrowedPathCount !== familyTreeDoSiDos.state?.edgeCount - 1 || familyTreeDoSiDos.state?.formallyAdmittedEdges !== 2) throw new Error('Family Tree paired-parent arrow/count mismatch: ' + JSON.stringify(familyTreeDoSiDos));
  if (familyTreeDoSiDos.currentMeta !== '現在表示中' || familyTreeDoSiDos.cswMetaCount !== 0) throw new Error('Family Tree current/meta labels invalid: ' + JSON.stringify(familyTreeDoSiDos));
  for (const requiredLabel of ['実線：根拠確認済み','破線：掲載情報のみ（未審査）']) {
    if (!familyTreeDoSiDos.footer.includes(requiredLabel)) throw new Error('Family Tree Japanese footer missing: ' + requiredLabel);
  }
  if (familyTreeDoSiDos.depths.some(depth => Math.abs(depth) > 2)) throw new Error('Family Tree depth exceeded: ' + JSON.stringify(familyTreeDoSiDos.depths));
  if (familyTreeDoSiDos.pageOverflow) throw new Error('Family Tree causes page-level horizontal overflow at 390px');
  const doSiIdentityState = await evalv("(()=>{const keys=[...document.querySelectorAll('[data-ft-node-key]')].map(n=>n.dataset.ftNodeKey);const names=[...document.querySelectorAll('.csw-ft-node strong')].map(n=>n.textContent.trim());const lineage=document.querySelector('#detail-shell .ucd-lineage > div');const entry=lineage?.querySelector('[data-family-tree-entry=\"v1\"]');const evidence=lineage?.querySelector(':scope > .ucd-evidence-row');return {keys,uniqueKeys:new Set(keys).size,aliasNode:names.includes('GSC'),unpublishedClickable:document.querySelectorAll('.csw-ft-node.is-unpublished[data-ft-node-id]').length,entryBeforeEvidence:!!entry&&!!evidence&&entry.parentElement===lineage&&evidence.parentElement===lineage&&lineage.lastElementChild===evidence&&Boolean(entry.compareDocumentPosition(evidence)&Node.DOCUMENT_POSITION_FOLLOWING)}})()");
  if (doSiIdentityState.keys.length!==doSiIdentityState.uniqueKeys || doSiIdentityState.aliasNode || doSiIdentityState.unpublishedClickable || !doSiIdentityState.entryBeforeEvidence) throw new Error('Family Tree identity/entry guard mismatch: ' + JSON.stringify(doSiIdentityState));

  await evalv("document.querySelector('.csw-ft-evidence-button').click();true");
  await waitFor(() => evalv("document.querySelector('.csw-ft-evidence-sheet')?.open===true"), 'Do-Si-Dos approved source opened');
  const actualSource = await evalv("document.querySelector('.csw-ft-evidence-source')?.href||''");
  if (actualSource !== 'https://archiveseedbank.com/products/do-si-dos') throw new Error('Do-Si-Dos approved source URL drift: ' + actualSource);
  await evalv("document.querySelector('.csw-ft-evidence-close').click();true");
  await waitFor(() => evalv("document.querySelector('.csw-ft-evidence-sheet')?.open!==true"), 'Do-Si-Dos approved source closes');

  await evalv("document.querySelector('.csw-ft-close').click();true");
  await waitFor(() => evalv("document.querySelector('.csw-family-tree-v1')?.open!==true && document.getElementById('detail-dialog')?.open===true"), 'Family Tree close returns to detail');
  await evalv("document.querySelector('[data-family-tree-entry=\"v1\"]').click();true");
  await waitFor(() => evalv("document.querySelector('.csw-family-tree-v1')?.open===true && !!document.elementFromPoint(Math.floor(innerWidth/2),40)?.closest('.csw-family-tree-v1')"), 'Family Tree reopen above detail');

  await evalv("document.querySelector('[data-ft-node-id=\"ogkb\"]').click();true");
  await waitFor(() => evalv("new URL(location.href).searchParams.get('strain')==='ogkb' && !!document.querySelector('.detail-public-v1[data-public-detail-id=\"ogkb\"],.ucd-root[data-public-detail-id=\"ogkb\"]')"), 'Family Tree OGKB node navigation');
  await evalv("history.back();true");
  await waitFor(() => evalv("new URL(location.href).searchParams.get('strain')==='do-si-dos' && document.querySelector('.csw-family-tree-v1')?.open===true && window.__CSWFamilyTreeViewV1?.centerId==='do-si-dos'"), 'Family Tree back-state restoration');

  await cdp.send('Page.navigate', { url: navigationUrl(baseUrl + '?strain=skunk-1') });
  await waitFor(() => evalv("document.readyState==='complete'"), 'Skunk #1 family tree document complete');
  await waitFor(() => evalv("!!document.querySelector('[data-family-tree-entry=\"v1\"]')"), 'Skunk #1 family tree entry');
  await evalv("document.querySelector('[data-family-tree-entry=\"v1\"]').click();true");
  await waitFor(() => evalv("document.querySelector('.csw-family-tree-v1')?.open===true && window.__CSWFamilyTreeViewV1?.centerId==='skunk-1'"), 'Skunk #1 Family Tree open');
  const collapsedFamilyBranch = await evalv("document.querySelector('[data-ft-expand=\"down:p:skunk-1\"]')?.textContent||''");
  if (collapsedFamilyBranch !== 'さらに3件') throw new Error('Family Tree branch guard mismatch: ' + collapsedFamilyBranch);
  await evalv("document.querySelector('[data-ft-expand=\"down:p:skunk-1\"]').click();true");
  await waitFor(() => evalv("window.__CSWFamilyTreeViewV1?.expanded?.includes('down:p:skunk-1') && document.querySelectorAll('.csw-ft-level[data-depth=\"1\"] [data-ft-node-id]').length===7"), 'Skunk #1 Family Tree branch expansion');
  const skunkScrollBefore = await evalv("(()=>{const v=document.querySelector('.csw-ft-viewport');v.scrollLeft=Math.min(120,Math.max(0,v.scrollWidth-v.clientWidth));return v.scrollLeft})()");
  await evalv("document.querySelector('[data-ft-node-id=\"super-skunk\"]').click();true");
  await waitFor(() => evalv("new URL(location.href).searchParams.get('strain')==='super-skunk'"), 'Skunk #1 child navigation');
  await evalv("history.back();true");
  await waitFor(() => evalv("new URL(location.href).searchParams.get('strain')==='skunk-1' && document.querySelector('.csw-family-tree-v1')?.open===true && window.__CSWFamilyTreeViewV1?.centerId==='skunk-1' && window.__CSWFamilyTreeViewV1?.expanded?.includes('down:p:skunk-1') && document.querySelectorAll('.csw-ft-level[data-depth=\"1\"] [data-ft-node-id]').length===7"), 'Skunk #1 expanded-state restoration');
  await waitFor(() => evalv("Math.abs((document.querySelector('.csw-ft-viewport')?.scrollLeft||0)-" + skunkScrollBefore + ")<=2"), 'Skunk #1 scroll restoration');

  const familyTreeCases = ['ogkb','girl-scout-cookies','gelato-33','sunset-sherbert','ice-cream-cake'];
  const familyTreeResults = [];
  for (const familyId of familyTreeCases) {
    await cdp.send('Page.navigate', { url: navigationUrl(baseUrl + '?strain=' + encodeURIComponent(familyId)) });
    await waitFor(() => evalv("document.readyState==='complete'"), familyId + ' Family Tree document complete');
    await waitFor(() => evalv("!!document.querySelector('[data-family-tree-entry=\"v1\"]')"), familyId + ' Family Tree entry');
    await evalv("document.querySelector('[data-family-tree-entry=\"v1\"]').click();true");
    await waitFor(() => evalv("document.querySelector('.csw-family-tree-v1')?.open===true && window.__CSWFamilyTreeViewV1?.centerId==='" + familyId + "'"), familyId + ' Family Tree open');
    const state = await evalv("window.__CSWFamilyTreeViewV1");
    if (!state || state.status !== 'PASS' || state.maxDepth !== 2 || state.branchLimit !== 4 || state.directParentsUncapped !== true) throw new Error(familyId + ' Family Tree state invalid: ' + JSON.stringify(state));
    familyTreeResults.push({ id: familyId, nodes: state.nodeCount, edges: state.edgeCount });
  }
  const typedFamilyTreeCases = [
    { id: 'triangle-kush-s1', type: 's1', label: 'S1' },
    { id: 'face-off-og-bx1', type: 'bx', label: 'BX' },
    { id: 'lemon-cherry-gelato', type: 'other', label: 'バッグシード' },
    { id: 'og-kush', type: 'selection', label: '選抜系統' }
  ];
  const typedFamilyTreeResults = [];
  for (const testCase of typedFamilyTreeCases) {
    await cdp.send('Page.navigate', { url: navigationUrl(baseUrl + '?strain=' + encodeURIComponent(testCase.id)) });
    await waitFor(() => evalv("document.readyState==='complete'"), testCase.id + ' typed Family Tree document complete');
    await waitFor(() => evalv("!!document.querySelector('[data-family-tree-entry=\"v1\"]')"), testCase.id + ' typed Family Tree entry');
    await evalv("document.querySelector('[data-family-tree-entry=\"v1\"]').click();true");
    await waitFor(() => evalv("document.querySelector('.csw-family-tree-v1')?.open===true && window.__CSWFamilyTreeViewV1?.centerId==='" + testCase.id + "'"), testCase.id + ' typed Family Tree open');
    await waitFor(() => evalv("window.__CSWFamilyTreeViewV1?.relationTypes?.includes('" + testCase.type + "') && [...document.querySelectorAll('.csw-ft-edge-label')].some(n=>n.textContent==='" + testCase.label + " · 表示のみ')"), testCase.id + ' typed Family Tree labels ready');
    const typedState = await evalv("(()=>{const state=window.__CSWFamilyTreeViewV1||null;const labels=[...document.querySelectorAll('.csw-ft-edge-label')].map(n=>n.textContent);const keys=[...document.querySelectorAll('[data-ft-node-key]')].map(n=>n.dataset.ftNodeKey);const names=[...document.querySelectorAll('.csw-ft-node strong')].map(n=>n.textContent.trim());return {state,labels,keys,uniqueKeys:new Set(keys).size,names,unpublishedClickable:document.querySelectorAll('.csw-ft-node.is-unpublished[data-ft-node-id]').length,pageOverflow:document.documentElement.scrollWidth>window.innerWidth+1}})()");
    if (!typedState.state?.relationTypes?.includes(testCase.type) || !typedState.labels.includes(testCase.label + ' · 表示のみ')) throw new Error(testCase.id + ' typed relation missing: ' + JSON.stringify(typedState));
    if (typedState.keys.length!==typedState.uniqueKeys || typedState.unpublishedClickable || typedState.pageOverflow) throw new Error(testCase.id + ' identity/mobile guard mismatch: ' + JSON.stringify(typedState));
    if (testCase.forbiddenName && typedState.names.includes(testCase.forbiddenName)) throw new Error(testCase.id + ' invented node detected: ' + testCase.forbiddenName);
    typedFamilyTreeResults.push({ id:testCase.id, types:typedState.state.relationTypes, labels:typedState.labels });
  }

  await cdp.send('Page.navigate', { url: navigationUrl(baseUrl + '?strain=satori') });
  await waitFor(() => evalv("document.readyState==='complete'"), 'Satori Family Tree no-context document complete');
  await waitFor(() => evalv("!!document.querySelector('.detail-public-v1[data-public-detail-id=\"satori\"],.ucd-root[data-public-detail-id=\"satori\"]')"), 'Satori detail open');
  // B15 approved contract: an isolated published cultivar is still explorable, but never gains invented relationships.
  await waitFor(() => evalv("!!document.querySelector('[data-family-tree-entry=v1]')"), 'Satori isolated family tree entry');
  await evalv("document.querySelector('[data-family-tree-entry=v1]').click();true");
  await waitFor(() => evalv("document.querySelector('.csw-family-tree-v1')?.open===true && window.__CSWFamilyTreeViewV1?.centerId==='satori'"), 'Satori isolated family tree opens');
  const isolatedSatori = await evalv("(()=>{const svg=document.querySelector('.csw-ft-svg');return {state:window.__CSWFamilyTreeViewV1||null,centerCount:document.querySelectorAll('.csw-ft-node.is-current').length,relationPaths:svg?.querySelectorAll('path[data-ft-admission],path[data-ft-approved-pair]').length||0,evidenceButtons:document.querySelectorAll('[data-ft-evidence-claim]').length}})()");
  if (isolatedSatori.state?.status!=='PASS' || isolatedSatori.state?.nodeCount!==1 || isolatedSatori.state?.edgeCount!==0 || isolatedSatori.state?.formallyAdmittedEdges!==0 || isolatedSatori.state?.heldDisplayEdges!==0 || isolatedSatori.centerCount!==1 || isolatedSatori.relationPaths!==0 || isolatedSatori.evidenceButtons!==0) throw new Error('Satori isolated lineage invented edges or evidence: ' + JSON.stringify(isolatedSatori));

  const lineageCardAfterFamilyTree = await evalv("document.querySelectorAll('#detail-shell .ucd-lineage').length");
  if (!lineageCardAfterFamilyTree) throw new Error('Lineage card missing after Family Tree interactions');

  // Exact newest 10 published on 2026-10-12, plus the preceding five
  // October 7 regression anchors. TYPE must never be inferred from RATIO.
  // A verified ratio stays available inside details, not as a TYPE summary.
  const newestType10 = [
    { id:'frisian-dew', value:'ハイブリッド', label:'タイプ', ratio:null },
    { id:'jelly-donutz', value:'ハイブリッド', label:'タイプ', ratio:['60%','40%'] },
    { id:'mango-smile', value:'未確認', label:'タイプ', ratio:['80%','20%'] },
    { id:'super-malawi-haze', value:'ハイブリッド', label:'タイプ', ratio:['90%','10%'] },
    { id:'think-fast', value:'サティバ優勢ハイブリッド', label:'タイプ', ratio:null },
    { id:'garlic-budder', value:'インディカ', label:'タイプ', ratio:['30%','70%'] },
    { id:'golden-sands', value:'インディカ優勢ハイブリッド', label:'タイプ', ratio:['20%','80%'] },
    { id:'granny-candy', value:'サティバ優勢ハイブリッド', label:'タイプ', ratio:['80%','20%'] },
    { id:'orange-creampop', value:'サティバ優勢ハイブリッド', label:'タイプ', ratio:['70%','30%'] },
    { id:'sour-stomper', value:'未確認', label:'タイプ', ratio:['50%','50%'] }
  ];
  const priorType5 = [
    { id:'black-domina', value:'インディカ', label:'タイプ', ratio:['—','95%'] },
    { id:'hash-plant', value:'インディカ', label:'タイプ', ratio:['—','90%'] },
    { id:'northern-lights', value:'インディカ', label:'タイプ', ratio:['10%','90%'] },
    { id:'sage', value:'サティバ優勢ハイブリッド', label:'タイプ', ratio:null },
    { id:'super-silver-haze', value:'サティバ優勢ハイブリッド', label:'タイプ', ratio:['70%','30%'] }
  ];
  for (const tc of [...newestType10, ...priorType5]) {
    await cdp.send('Page.navigate', {url:navigationUrl(baseUrl + '?strain=' + encodeURIComponent(tc.id))});
    await waitFor(() => evalv("document.readyState==='complete'"), tc.id+' doc ready');
    await waitFor(() => evalv("!!document.querySelector('[data-ucd-primary-tab=type] .ucd-primary-nav-copy strong')"), tc.id+' TYPE ready');
    const card=await evalv("(()=>{const nav=document.querySelector('[data-ucd-primary-tab=type]');const panel=document.querySelector('[data-ucd-primary-panel=type]');const details=panel?.querySelector('.ucd-ratio-card');return {label:nav?.querySelector('.ucd-primary-nav-copy small')?.textContent.trim(),value:nav?.querySelector('.ucd-primary-nav-copy strong')?.textContent.trim(),hasRatio:!!details,sides:details?[...details.querySelectorAll('.ucd-ratio-head > div strong')].map(e=>e.textContent.trim()):[],overflow:document.documentElement.scrollWidth>innerWidth+1}})()");
    if(card.value!==tc.value || card.label!==tc.label || card.overflow) throw new Error('Newest10 type summary mismatch: '+tc.id+' '+JSON.stringify(card));
    if(card.hasRatio!==Boolean(tc.ratio)) throw new Error('Newest10 official ratio presence mismatch: '+tc.id+' '+JSON.stringify(card));
    if(tc.ratio && JSON.stringify(card.sides)!==JSON.stringify(tc.ratio)) throw new Error('Newest10 official ratio amount mismatch: '+tc.id+' '+JSON.stringify(card));
    await waitFor(() => evalv("window.__CSWDetailInteractionV1?.cultivarId==='" + tc.id + "' && window.__CSWDetailInteractionV1?.status==='PASS'"), tc.id+' interaction contract ready');
    const unavailable=tc.value==='未確認' && tc.ratio===null;
    const interaction=await evalv("(()=>{const b=document.querySelector('[data-ucd-primary-tab=type]');const p=document.querySelector('[data-ucd-primary-panel=type]');return {state:b?.dataset.cswDetailState,disabled:b?.disabled,ariaDisabled:b?.getAttribute('aria-disabled'),expanded:b?.getAttribute('aria-expanded'),panelHidden:p?.hidden}})()");
    if(unavailable) {
      if(interaction.state!=='inactive'||interaction.disabled!==true||interaction.ariaDisabled!=='true'||interaction.panelHidden!==true) throw new Error('Newest10 truly UNKNOWN must remain safely inactive: '+tc.id+' '+JSON.stringify(interaction));
      continue;
    }
    if(interaction.state!=='active'||interaction.disabled!==false||interaction.ariaDisabled!=='false') throw new Error('Newest10 verified TYPE/ratio must be active: '+tc.id+' '+JSON.stringify(interaction));
    await evalv("document.querySelector('[data-ucd-primary-tab=type]').click();true");
    await waitFor(() => evalv("(()=>{const b=document.querySelector('[data-ucd-primary-tab=type]');const p=document.querySelector('[data-ucd-primary-panel=type]');return b?.getAttribute('aria-expanded')==='true' && !!p && !p.hidden})()"), tc.id+' TYPE tap expansion');

  }
  // Pin this published 10-cultivar cohort without blocking the next production batch.
  const newestTenIds = newestType10.map(item=>item.id);
  const currentlyPublished = JSON.parse(fs.readFileSync('runtime/catalog.json','utf8')).cultivars;
  const regressionIds = [...newestType10, ...priorType5].map(item=>item.id);
  if(newestTenIds.length!==10 || regressionIds.length!==15 || new Set(regressionIds).size!==15 || regressionIds.some(id=>!currentlyPublished.some(item=>item.id===id))) throw new Error('Published TYPE regression cohort (10+5) audit incomplete');

  const runtimeErrors = cdp.events.filter(event => event.method === 'Runtime.exceptionThrown');
  if (runtimeErrors.length) throw new Error(`Runtime exceptions: ${JSON.stringify(runtimeErrors.slice(0, 3))}`);

  console.log(JSON.stringify({status:'PASS',initial,searchCount,sativaCount,generation,generationCount,cbdCount,breeder,breederCount,latestId,latestTitle,allId,allTitle,autoCollapsed,autoExpanded,rush,newCaledonia,childRelationshipResults,ogRelationshipState,familyTreeDoSiDos,familyTreeResults,typedFamilyTreeResults,runtimeErrors:0}, null, 2));
  cdp.close();
}

const stopChrome = async () => {
  if (proc.exitCode !== null || proc.signalCode !== null) return;
  try { proc.kill('SIGTERM'); } catch {}
  const exited = await Promise.race([
    new Promise(resolve => proc.once('exit', () => resolve(true))),
    sleep(1500).then(() => false),
  ]);
  if (!exited && proc.exitCode === null && proc.signalCode === null) {
    try { proc.kill('SIGKILL'); } catch {}
    await Promise.race([
      new Promise(resolve => proc.once('exit', resolve)),
      sleep(1000),
    ]);
  }
};

try { await main(); }
catch (error) { console.error('CSW_BROWSER_SMOKE_FAIL', error.stack || error); console.error(stderr.slice(-3000)); process.exitCode = 1; }
finally {
  await stopChrome();
  try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch {}
}
