// Dashboard: vlevo a vpravo los aktuálního kola dvou turnajů z chess-results.com.
//
// chess-results nepovoluje čtení z cizích stránek (CORS). Los se proto načítá každých 30 s přes
// vlastního prostředníka (Cloudflare Worker, cloudflare-worker.js), pro jakýkoli turnaj zadaný na stránce.
//
// Parametry adresy:
//   ?vlevo=1516901&vpravo=1507857   turnaje (číslo nebo odkaz)
//   ?tema=svetle                    světlý vzhled
//   ?start=ne                       bez úvodního okna se zadáním turnajů (rovnou zobrazí turnaje)
//   ?zobrazeni=poradi|oba           pořadí, nebo vlevo los a vpravo pořadí levého turnaje
//   ?sloupce=1|2                    pořadí v jednom / dvou sloupcích (výchozí automaticky)

import { parseTournamentInput, chooseTournaments, loadTournament, loadStandings, completedRound, roundDone, winner } from './pairings.js?v=21';

const REFRESH_MS = 30_000;
// Pořadí po dohraném kole se už nemění; znovu se stáhne až po vylosování nebo dohrání kola,
// a mezitím jednou za tuto dobu kvůli opravám výsledků a odloženým partiím.
const STANDINGS_RECHECK_MS = 5 * 60_000;
const IDLE_MS = 4000;
const SCROLL_PX_S = 28;
const SCROLL_PAUSE_MS = 5000;

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);

if (/^(svetle|světlé|light)$/i.test(params.get('tema') || '')) document.documentElement.dataset.theme = 'light';

// paměť prohlížeče: jen pohodlí (poslední turnaje, adresa prostředníka), bez ní vše funguje dál
const store = {
  get(k) {
    try {
      return localStorage.getItem(`dashboard.${k}`) || '';
    } catch {
      return '';
    }
  },
  set(k, v) {
    try {
      if (v) localStorage.setItem(`dashboard.${k}`, String(v));
      else localStorage.removeItem(`dashboard.${k}`);
    } catch {
      /* soukromé okno apod. */
    }
  },
};

let cfg = {}; // scripts/dashboard.json z webu: výchozí turnaje a prostředník
let cfgLoaded = false;
const live = {}; // los načtený živě, podle čísla turnaje
let liveOk = null;
let liveError = null;

const proxyUrl = () => store.get('proxy') || cfg.proxy || '';

// zobrazení: los, nebo pořadí; velikost písma: násobek automatické velikosti
const VIEWS = { los: 'los', poradi: 'poradi', 'pořadí': 'poradi', oba: 'oba' };
let view = VIEWS[(params.get('zobrazeni') || '').toLowerCase()] || store.get('view') || 'los';
let zoom = Math.min(3, Math.max(0.4, Number(store.get('zoom')) || 1));
const ZOOM_STEP = 1.15;
// pořadí ve dvou sloupcích: auto (když to dovolí větší písmo), '2' vždy, '1' nikdy
let columns = ['1', '2'].includes(params.get('sloupce')) ? params.get('sloupce') : store.get('columns') || 'auto';

// turnaje: z adresy, jinak naposledy zadané v tomto prohlížeči, jinak výchozí
const pair = (get) => ({ vlevo: parseTournamentInput(get('vlevo')), vpravo: parseTournamentInput(get('vpravo')) });
const fromUrl = () => pair((k) => params.get(k));
const entered = () => chooseTournaments(fromUrl(), pair(store.get));
const chosen = () => chooseTournaments(entered(), pair((k) => cfg[k]));
const updateUrl = () => {
  const q = String(params);
  history.replaceState(null, '', `${location.pathname}${q ? `?${q}` : ''}`);
};

// ---------- pomocné ----------

const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const fmtPts = (p) => (p == null ? '' : `${Math.floor(p) || (p % 1 ? '' : '0')}${p % 1 ? '½' : ''}`);

const DAYS = ['ne', 'po', 'út', 'st', 'čt', 'pá', 'so'];
function fmtDate(iso) {
  if (!iso) return '';
  const d = new Date(`${iso}T12:00:00`);
  return `${DAYS[d.getDay()]} ${d.getDate()}. ${d.getMonth() + 1}.`;
}
const hhmm = (d) => d.toLocaleTimeString('cs-CZ', { hour: '2-digit', minute: '2-digit' });

// ---------- vykreslení ----------

function headHtml(t, tnr, standings = false) {
  const parts = [];
  if (standings) {
    const after = t?.standings?.after ?? null;
    parts.push(`<span class="round">Pořadí${after ? ` po ${after}. kole` : ''}</span>`);
    if (t?.rounds) parts.push(`${t.rounds} kol`);
  } else {
    if (t?.round) parts.push(`<span class="round">${t.round}. kolo${t.rounds ? ` z ${t.rounds}` : ''}</span>`);
    if (t?.date) parts.push(`${fmtDate(t.date)}${t.time ? ` ${t.time}` : ''}`);
  }
  const flag = t?.error ? `<span class="flag" title="${esc(t.error)}">⚠ poslední stažení selhalo</span>` : '';
  return `<div class="head">
    <h1 class="title">${esc(t?.title || `Turnaj ${tnr}`)}</h1>
    <div class="sub">${parts.join(' · ')}${flag}</div>
  </div>`;
}

function playerHtml(p, side) {
  if (!p || p.bye) return `<span class="bye">${esc(p?.name || 'volno')}</span>`;
  const ttl = p.title ? `<span class="ttl">${esc(p.title)}</span>` : '';
  const metaParts = [p.rating, p.points != null ? `${fmtPts(p.points)} b.` : ''].filter(Boolean);
  const meta = metaParts.length ? `<span class="meta">${esc(metaParts.join(' · '))}</span>` : '';
  const piece = `<span class="piece ${side}" aria-hidden="true"></span>`;
  // kolečko barvy drží u jména, aby se při zalomení neoctlo samo na řádku
  const words = esc(p.name).split(' ');
  const line =
    side === 'w'
      ? `<span class="nb">${piece}${ttl}<span class="name">${words[0]}</span></span> <span class="name">${words.slice(1).join(' ')}</span>`
      : `${ttl}<span class="name">${words.slice(0, -1).join(' ')}</span> <span class="nb"><span class="name">${words[words.length - 1]}</span>${piece}</span>`;
  return `<div class="pc"><span class="line">${line}</span>${meta}</div>`;
}

function individualTable(t) {
  const rows = t.pairings
    .map((g) => {
      const w = winner(g.result);
      return `<tr>
        <td class="bd">${esc(g.board)}</td>
        <td class="pl${w === 1 ? ' win' : ''}">${playerHtml(g.white, 'w')}</td>
        <td class="res${g.result ? '' : ' empty'}">${esc(g.result || '–')}</td>
        <td class="pl right${w === -1 ? ' win' : ''}">${playerHtml(g.black, 'b')}</td>
      </tr>`;
    })
    .join('');
  return `<table class="pairs"><tbody>${rows}</tbody></table>`;
}

function teamTable(t) {
  const rows = t.matches
    .map((m) => {
      const w = winner(m.result);
      return `<tr>
        <td class="bd">${esc(m.board)}</td>
        <td class="pl${w === 1 ? ' win' : ''}"><div class="pc"><span class="line"><span class="name">${esc(m.home.name)}</span></span></div></td>
        <td class="res${m.result ? '' : ' empty'}">${esc(m.result || '–')}</td>
        <td class="pl right${w === -1 ? ' win' : ''}"><div class="pc"><span class="line"><span class="name">${esc(m.away.name)}</span></span></div></td>
      </tr>`;
    })
    .join('');
  return `<table class="pairs team"><tbody>${rows}</tbody></table>`;
}

/** Sloupce pořadí k zobrazení: bez pomocných hodnocení, která jsou u všech stejná; ve dvou sloupcích nejvýš tři. */
function standingsColumns(st, max = 4) {
  const keep = st.columns.map((_, j) => j === 0 || new Set(st.rows.map((r) => r.values[j])).size > 1);
  return st.columns.map((_, j) => j).filter((j) => keep[j]).slice(0, max);
}

function standingsTable(t, list = t.standings.rows, max = 4) {
  const cols = standingsColumns(t.standings, max);
  const st = {
    ...t.standings,
    columns: cols.map((j) => t.standings.columns[j]),
    rows: list.map((r) => ({ ...r, values: cols.map((j) => r.values[j]) })),
  };
  const head = st.columns.map((c, i) => `<th class="num${i === 0 ? ' main' : ''}">${esc(c)}</th>`).join('');
  const rows = st.rows
    .map((r, i) => {
      const same = i > 0 && st.rows[i - 1].rank === r.rank;
      const ttl = r.title ? `<span class="ttl">${esc(r.title)}</span>` : '';
      const meta = r.rating ? `<span class="meta">${r.rating}</span>` : '';
      const vals = r.values.map((v, j) => `<td class="num${j === 0 ? ' main' : ''}">${esc(v)}</td>`).join('');
      return `<tr${r.rank <= 3 && !same ? ` class="top${r.rank}"` : ''}>
        <td class="bd">${same ? '' : esc(r.rank ?? '')}</td>
        <td class="pl"><div class="pc"><span class="line">${ttl}<span class="name">${esc(r.name)}</span></span>${meta}</div></td>
        ${vals}
      </tr>`;
    })
    .join('');
  // šířka podle nejdelší hodnoty v celém pořadí (½ je široká jako dva znaky)
  const width = (j) => Math.max(3.4, 0.9 + 0.62 * Math.max(...t.standings.rows.map((r) => r.values[j].replace('½', ',5').length)));
  const colgroup = `<colgroup><col class="c-bd"><col>${cols.map((j) => `<col style="width:${width(j)}em">`).join('')}</colgroup>`;
  return `<table class="pairs stand">${colgroup}<thead><tr><th></th><th></th>${head}</tr></thead><tbody>${rows}</tbody></table>`;
}

const panelState = new WeakMap();

function renderPanel(el, tnr, view) {
  const t = tnr ? live[tnr] : null;
  let html;
  let table = false;
  let variants = null;
  if (!tnr) {
    html = `<div class="empty-state"><strong>Není vybraný turnaj</strong>
      <span>Klikni na ⚙ Turnaje a zadej číslo nebo odkaz z chess-results.com.</span></div>`;
  } else if (view === 'poradi' && t?.standings?.rows?.length) {
    const head = headHtml(t, tnr, true);
    const rows = t.standings.rows;
    html = `${head}<div class="body"><div class="scroller">${standingsTable(t, rows)}</div></div>`;
    if (rows.length >= 8 && columns !== '1') {
      const half = Math.ceil(rows.length / 2);
      variants = [
        html,
        `${head}<div class="body"><div class="scroller"><div class="cols2">${standingsTable(t, rows.slice(0, half), 2)}${standingsTable(t, rows.slice(half), 2)}</div></div></div>`,
      ];
    }
    table = true;
  } else if (view === 'poradi' && (t?.pairings || t?.matches)) {
    const why = t.standingsError
      ? `Pořadí se nepodařilo načíst (${esc(t.standingsError)}).`
      : t.standingsRound === 0
        ? 'Pořadí se ukáže, až bude celé kolo dohrané.'
        : t.standings === null
        ? 'Pořadí zatím není zveřejněné.'
        : 'Načítám pořadí…';
    html = `${headHtml(t, tnr, true)}<div class="empty-state"><span>${why}</span></div>`;
  } else if (t?.pairings?.length || t?.matches?.length) {
    html = `${headHtml(t, tnr)}<div class="body"><div class="scroller">${t.kind === 'team' ? teamTable(t) : individualTable(t)}</div></div>`;
    table = true;
  } else if (t?.error) {
    html = `${headHtml(t, tnr)}<div class="empty-state"><strong>Los se nepodařilo načíst</strong>
      <span>${esc(t.error)}</span><span>Zkouší se znovu každých 30 s.</span></div>`;
  } else {
    html = '<div class="empty-state"><span>Načítám los…</span></div>';
  }
  const prev = panelState.get(el);
  const key = `${columns}|${html}`;
  if (prev?.key === key) return;
  el.innerHTML = html;
  // po překreslení stejného kola posouvání pokračuje, jinak by se konec dlouhého losu nikdy neukázal
  const id = `${tnr}|${view}|${t?.round}`;
  panelState.set(el, { key, id, table, variants: variants ?? [html], scrolled: prev?.id === id ? prev.scrolled : 0 });
  fitTitle(el);
  if (table) {
    layoutPanel(el);
  }
}

/** Co je v kterém panelu: los/pořadí dvou turnajů, nebo los a pořadí jednoho turnaje (levého, je-li zadaný). */
function panels() {
  const { vlevo, vpravo } = chosen();
  if (view === 'oba') return [[vlevo || vpravo, 'los'], [vlevo || vpravo, 'poradi']];
  return [[vlevo, view], [vpravo, view]];
}

function renderWaiting() {
  for (const el of [$('panelL'), $('panelR')]) {
    el.innerHTML = '<div class="empty-state"><span>Zadej turnaje, které se mají zobrazit.</span></div>';
    panelState.delete(el);
  }
}

function render() {
  if (!started) return;
  const [l, r] = panels();
  renderPanel($('panelL'), ...l);
  renderPanel($('panelR'), ...r);
  renderStatus();
}

const hhmmss = (d) => d.toLocaleTimeString('cs-CZ', { hour: '2-digit', minute: '2-digit', second: '2-digit' });

function renderStatus() {
  const s = [];
  if (liveOk) s.push(`Živě z chess-results · obnoveno v ${hhmmss(liveOk)}`);
  if (liveError) s.push(`<span class="bad">⚠ ${esc(liveError)}</span>`);
  if (liveOk && Date.now() - liveOk > 3 * REFRESH_MS) s.push('<span class="warn">⚠ los se delší dobu neobnovil</span>');
  $('status').innerHTML = s.join(' · ') || 'Načítám los…';
}

// ---------- přizpůsobení velikosti ----------

/**
 * Největší písmo, při kterém se los vejde na výšku a nic nepřetéká do strany.
 * Zkouší tři rozložení: vše na řádku; rating a body pod jménem; k tomu zalomená dlouhá jména.
 * Bohatší rozložení vyhraje, jen když dovolí znatelně větší písmo.
 */
const LAYOUTS = ['', 'stack', 'stack wrap'];
function fit(panel) {
  const body = panel.querySelector('.body');
  const scroller = body?.querySelector('.scroller');
  const tables = [...(scroller?.querySelectorAll('table.pairs') ?? [])];
  if (!tables.length) return 0;
  // písmo se nastavuje na obal, tabulky (u pořadí ve dvou sloupcích jsou dvě) ho dědí
  const box = scroller;
  stopScroll(panel);
  scroller.style.transform = '';
  const H = body.clientHeight;
  let lineLimit = true;
  const noOverflow = () => {
    for (const t of tables) if (t.offsetWidth > t.parentElement.clientWidth + 1) return false;
    // jméno musí mít aspoň trochu místa (jinak by sloupce s čísly jméno úplně zmáčkly)
    for (const n of box.querySelectorAll('.pl')) if (n.clientWidth < parseFloat(box.style.fontSize) * 4) return false;
    for (const n of box.querySelectorAll('.pl, .res, .num')) if (n.scrollWidth > n.clientWidth) return false;
    // scrollWidth se zaokrouhluje na celé pixely, takže o kousek delší jméno by prošlo se zkrácením;
    // proto se měří skutečná šířka textu uvnitř řádku jména
    for (const n of box.querySelectorAll('.line')) {
      const r = n.getBoundingClientRect();
      for (const k of n.querySelectorAll('.name, .piece, .ttl')) {
        const kr = k.getBoundingClientRect();
        if (kr.right > r.right + 0.01 || kr.left < r.left - 0.01) return false;
      }
    }
    if (lineLimit && tables[0].classList.contains('wrap')) {
      // nejvýš dva řádky na jméno
      const max = parseFloat(box.style.fontSize) * 1.15 * 2 + 2;
      for (const n of box.querySelectorAll('.line')) if (n.offsetHeight > max) return false;
    }
    return true;
  };
  const best = () => {
    let lo = 0;
    let hi = Math.min(80, Math.max(14, H / 4));
    for (let i = 0; i < 10; i++) {
      const mid = (lo + hi) / 2;
      box.style.fontSize = `${mid}px`;
      if (box.offsetHeight <= H && noOverflow()) lo = mid;
      else hi = mid;
    }
    return lo;
  };
  const setLayout = (l) => {
    for (const t of tables) {
      t.classList.remove('stack', 'wrap', 'nometa', 'split');
      if (l) t.classList.add(...l.split(' '));
    }
  };
  const MIN = 16;
  let pick = { layout: '', size: 0 };
  // nevejde-li se na výšku ani nejmenší písmo v nejnižším rozložení, hledání nic nenajde (a u stovek řádků trvá sekundy)
  setLayout('');
  box.style.fontSize = `${MIN}px`;
  const tooLong = box.offsetHeight > H;
  for (const l of tooLong ? [] : LAYOUTS) {
    setLayout(l);
    const size = best();
    // bohatší rozložení musí dovolit znatelně větší písmo, zalomení ještě o něco víc
    if (size > pick.size * (l.includes('wrap') ? 1.3 : 1.15)) pick = { layout: l, size };
  }
  let widthOk = true;
  if (pick.size < MIN) {
    // čitelné písmo a celá jména: dlouhý los se posouvá, takže se jména smí zalomit i vedle ratingu;
    // když to nestačí nebo je panel jen úzký, rating a body se schovají
    const whole = (tooLong ? ['', 'wrap'] : []).find((l) => {
      setLayout(l);
      return noOverflow();
    });
    pick = { layout: whole ?? 'nometa wrap split', size: MIN };
    widthOk = false;
  }
  setLayout(pick.layout);
  box.style.fontSize = `${pick.size}px`;
  if (zoom !== 1) {
    // ruční velikost: násobek automatické; při zvětšení se hledá rozložení, kde se jména nezkracují,
    // a co se nevejde na výšku, se posouvá
    const size = Math.min(200, Math.max(8, pick.size * zoom));
    box.style.fontSize = `${size}px`;
    // Rozložení se při zvětšení nemění na „rating pod jménem“ (řádky by se natáhly do výšky);
    // když se jméno nevejde, schová se nejdřív rating a body, pak se jméno zalomí.
    const stacked = zoom < 1 && pick.layout.includes('stack');
    const order = zoom > 1 ? ['', 'nometa', 'nometa wrap'] : [pick.layout];
    const ok = order.find((l) => {
      setLayout(l);
      return noOverflow();
    });
    if (ok != null) setLayout(ok);
    else {
      // ani se zalomením se nevejde: tak velké písmo, aby se nelámala slova (víc řádků nevadí)
      setLayout(stacked ? 'stack wrap' : 'nometa wrap');
      lineLimit = false;
      let lo = Math.min(pick.size, size);
      let hi = size;
      for (let i = 0; i < 9; i++) {
        const mid = (lo + hi) / 2;
        box.style.fontSize = `${mid}px`;
        if (noOverflow()) lo = mid;
        else hi = mid;
      }
      lineLimit = true;
      box.style.fontSize = `${lo}px`;
      if (!stacked) setLayout('nometa wrap split');
    }
  }
  const scroll = box.offsetHeight > H + 2;
  if (scroll) startScroll(panel, scroller, box.offsetHeight - H);
  return { size: pick.size, ok: widthOk, scroll };
}

/**
 * Rozmístí obsah panelu. Pořadí může mít dvě podoby (jeden, nebo dva sloupce); automaticky
 * vyhrají dva sloupce, když dovolí znatelně větší písmo.
 */
function layoutPanel(el) {
  fitTitle(el);
  const st = panelState.get(el);
  if (!st?.table) return;
  const [one, two] = st.variants;
  if (!two) {
    fit(el);
    return;
  }
  const use = (html) => {
    if (el.innerHTML !== html) {
      el.innerHTML = html;
      fitTitle(el);
    }
  };
  if (columns === '2') {
    use(two);
    fit(el);
    return;
  }
  use(one);
  const s1 = fit(el);
  if (columns === '1') return;
  use(two);
  const s2 = fit(el);
  // dva sloupce, když se v nich jména nezkracují a buď se pořadí vejde celé (v jednom sloupci
  // by se posouvalo), nebo je písmo znatelně větší
  const better = s2.ok && !s2.scroll && (s1.scroll || !s1.ok || s2.size >= s1.size * 1.2);
  if (!better) {
    use(one);
    fit(el);
  }
}

/** Název turnaje na jeden řádek: písmo se zmenší, nejvýš na 55 %, pak se název zkrátí. */
function fitTitle(el) {
  const h = el.querySelector('.title');
  if (!h) return;
  h.style.fontSize = '';
  const base = parseFloat(getComputedStyle(h).fontSize);
  let lo = base * 0.55;
  let hi = base;
  if (h.scrollWidth <= h.clientWidth) return;
  for (let i = 0; i < 8; i++) {
    const mid = (lo + hi) / 2;
    h.style.fontSize = `${mid}px`;
    if (h.scrollWidth <= h.clientWidth) lo = mid;
    else hi = mid;
  }
  h.style.fontSize = `${lo}px`;
}

function refitAll() {
  for (const p of [$('panelL'), $('panelR')]) layoutPanel(p);
}

function setZoom(z) {
  zoom = Math.min(3, Math.max(0.4, Math.round(z * 100) / 100));
  store.set('zoom', zoom === 1 ? '' : zoom);
  refitAll();
  flash(zoom === 1 ? 'Velikost: automaticky' : `Velikost: ${Math.round(zoom * 100)} %`);
}

function setView(v) {
  view = v;
  store.set('view', v === 'los' ? '' : v);
  markView();
  render();
  load();
}

let flashTimer;
function flash(msg) {
  const el = $('flash');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(flashTimer);
  flashTimer = setTimeout(() => (el.hidden = true), 1500);
}

const scrolls = new WeakMap();
function stopScroll(panel) {
  const s = scrolls.get(panel);
  if (s) cancelAnimationFrame(s.raf);
  scrolls.delete(panel);
}
function startScroll(panel, scroller, distance) {
  const s = { raf: 0 };
  scrolls.set(panel, s);
  const travel = (distance / SCROLL_PX_S) * 1000;
  const cycle = SCROLL_PAUSE_MS + travel + SCROLL_PAUSE_MS + 600;
  const st = panelState.get(panel);
  const t0 = performance.now() - st.scrolled;
  const step = (now) => {
    const t = Math.max(0, now - t0) % cycle;
    st.scrolled = t;
    let y;
    if (t < SCROLL_PAUSE_MS) y = 0;
    else if (t < SCROLL_PAUSE_MS + travel) y = ((t - SCROLL_PAUSE_MS) / travel) * distance;
    else if (t < cycle - 600) y = distance;
    else y = distance * (1 - (t - (cycle - 600)) / 600);
    scroller.style.transform = `translateY(${-y}px)`;
    s.raf = requestAnimationFrame(step);
  };
  s.raf = requestAnimationFrame(step);
}

let resizeTimer;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    refitAll();
  }, 150);
});

// ---------- data ----------

// AbortSignal.timeout starší prohlížeče v televizích neznají
async function fetchText(url) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 20_000);
  try {
    const res = await fetch(url, { cache: 'no-store', signal: ctrl.signal });
    if (!res.ok) throw new Error(`prostředník vrátil HTTP ${res.status}`);
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

const parser = new DOMParser();
async function getDoc(url) {
  const proxy = proxyUrl();
  if (!proxy) throw new Error('není nastavený prostředník (⚙ Turnaje)');
  try {
    return parser.parseFromString(await fetchText(`${proxy}${proxy.includes('?') ? '&' : '?'}url=${encodeURIComponent(url)}`), 'text/html');
  } catch (e) {
    throw new Error(e.name === 'AbortError' ? 'chess-results neodpověděl do 20 s' : e.message === 'Failed to fetch' ? 'prostředník nedostupný (zkontroluj adresu a internet)' : e.message);
  }
}

// pořadí podle čísla turnaje: { state, value: { standings, standingsRound }, at }; state = kolo a jestli je dohrané
const standingsCache = {};

/** Doplní k turnaji pořadí po posledním dohraném kole; stahuje jen, když je ho potřeba. */
async function addStandings(t) {
  const state = `${t.round}|${roundDone(t)}`;
  const c = standingsCache[t.tnr];
  if (c?.state === state && Date.now() - c.at < STANDINGS_RECHECK_MS) {
    Object.assign(t, c.value);
    return;
  }
  try {
    const rd = await completedRound(t, getDoc);
    const value = { standings: rd ? await loadStandings(t.tnr, t.kind === 'team', rd, getDoc) : null, standingsRound: rd };
    standingsCache[t.tnr] = { state, value, at: Date.now() };
    Object.assign(t, value);
  } catch (e) {
    // zůstane dřív stažené pořadí (s nadpisem svého kola), jinak chyba; zkusí se při dalším obnovení
    if (c) Object.assign(t, c.value);
    else t.standingsError = e.message;
  }
}

async function loadConfig() {
  try {
    cfg = JSON.parse(await fetchText(`scripts/dashboard.json?t=${Date.now()}`));
    cfgLoaded = true;
  } catch {
    /* zkusí se znovu při dalším načítání losu */
  }
}

async function loadLive() {
  if (!cfgLoaded) await loadConfig();
  const want = panels();
  const ids = [...new Set(want.map(([tnr]) => tnr).filter(Boolean))];
  const needStandings = (tnr) => want.some(([id, v]) => id === tnr && v === 'poradi');
  let err = null;
  for (const tnr of ids) {
    try {
      const t = await loadTournament(tnr, getDoc);
      // los se ukáže hned, pomalé pořadí ho nezdrží; do stažení nového zůstává předchozí
      live[tnr] = Object.assign(t, standingsCache[tnr]?.value);
      liveOk = new Date();
      if (needStandings(tnr)) {
        render();
        await addStandings(t);
      }
    } catch (e) {
      err = `turnaj ${tnr}: ${e.message}`;
      live[tnr] = live[tnr]?.pairings || live[tnr]?.matches ? { ...live[tnr], error: e.message } : { tnr, error: e.message };
    }
  }
  liveError = err;
}

let loading = null;
let again = false;
function load() {
  if (!started) return;
  // změna turnaje nebo zobrazení během načítání: po dokončení se načte ještě jednou
  if (loading) again = true;
  // jedno načítání naráz; pomalý chess-results nesmí vrstvit požadavky
  loading ??= (async () => {
    try {
      do {
        again = false;
        await loadLive();
        render();
      } while (again);
    } finally {
      loading = null;
    }
  })();
  return loading;
}

// ---------- hodiny, celá obrazovka, nečinnost ----------

function tick() {
  $('clock').textContent = hhmm(new Date());
}
setInterval(tick, 1000);
tick();
setInterval(() => started && renderStatus(), 30_000);

const isFull = () => !!document.fullscreenElement;
let wakeLock = null;
async function keepAwake() {
  try {
    if ('wakeLock' in navigator && !wakeLock) {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => (wakeLock = null));
    }
  } catch {
    /* zařízení to nepovolí, nevadí */
  }
}
document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && keepAwake());

async function toggleFull() {
  try {
    if (isFull()) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
  } catch {
    /* prohlížeč celou obrazovku nepovolil */
  }
  keepAwake();
}
document.addEventListener('fullscreenchange', () => {
  $('btnFull').textContent = isFull() ? '✕ Zavřít celou obrazovku' : '⛶ Celá obrazovka';
});

$('btnFull').addEventListener('click', toggleFull);

let idleTimer;
function active() {
  document.body.classList.remove('idle');
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    if (!$('settings').open) document.body.classList.add('idle');
  }, IDLE_MS);
}
['mousemove', 'mousedown', 'keydown', 'touchstart'].forEach((ev) => document.addEventListener(ev, active, { passive: true }));
active();

document.addEventListener('keydown', (e) => {
  if ($('settings').open || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === 'f' || e.key === 'F') toggleFull();
  if (e.key === 's' || e.key === 'S') {
    e.preventDefault(); // jinak by se písmeno zapsalo do prvního políčka
    openSettings();
  }
  if (e.key === 'p' || e.key === 'P') setView(view === 'poradi' ? 'los' : 'poradi');
  if (e.key === 'l' || e.key === 'L') setView('los');
  if (e.key === 'o' || e.key === 'O') setView('oba');
  if (e.key === '+' || e.key === '=') setZoom(zoom * ZOOM_STEP);
  if (e.key === '-' || e.key === '_') setZoom(zoom / ZOOM_STEP);
  if (e.key === '0') setZoom(1);
});

$('btnLos').addEventListener('click', () => setView('los'));
$('btnPoradi').addEventListener('click', () => setView('poradi'));
$('btnZoomIn').addEventListener('click', () => setZoom(zoom * ZOOM_STEP));
$('btnZoomOut').addEventListener('click', () => setZoom(zoom / ZOOM_STEP));
$('btnZoomAuto').addEventListener('click', () => setZoom(1));
$('btnOba').addEventListener('click', () => setView('oba'));
function markView() {
  $('btnLos').classList.toggle('on', view === 'los');
  $('btnPoradi').classList.toggle('on', view === 'poradi');
  $('btnOba').classList.toggle('on', view === 'oba');
}
markView();

// ---------- nastavení ----------

// Úvodní okno: po otevření stránky se nejdřív zadají turnaje (předvyplněné naposledy zadanými)
// a teprve potom se cokoli načítá. ?start=ne ho přeskočí (např. pro záložku na sálovém počítači).
let started = false;
let startMode = false;

function openSettings(start = false) {
  startMode = start === true;
  const c = startMode ? entered() : chosen();
  $('inL').value = c.vlevo || '';
  $('inR').value = c.vpravo || '';
  $('settingsTitle').textContent = startMode ? 'Které turnaje zobrazit?' : 'Turnaje na dashboardu';
  $('btnCancel').hidden = startMode;
  $('btnDefault').hidden = startMode;
  $('btnApplyFull').hidden = isFull() || !document.fullscreenEnabled;
  $('btnApply').textContent = $('btnApplyFull').hidden ? 'Zobrazit' : 'Zobrazit v okně';
  $('btnApply').classList.toggle('primary', $('btnApplyFull').hidden);
  $('settingsErr').textContent = '';
  $('selColumns').value = columns;
  $('inProxy').value = store.get('proxy') || '';
  $('inProxy').placeholder = cfg.proxy ? `výchozí: ${cfg.proxy}` : 'https://neco.workers.dev';
  $('settingsNote').innerHTML = proxyUrl()
    ? 'Živé načítání je zapnuté: los se načítá přímo z chess-results každých 30 sekund, pro jakýkoli turnaj.'
    : 'Bez prostředníka se los nenačte. Jak ho zřídit, je v README repozitáře.';
  $('settings').showModal();
  if (startMode && !$('inL').value) $('inL').focus();
}

// v úvodním okně Esc nic nezavře: bez turnajů by nebylo co zobrazit
$('settings').addEventListener('cancel', (e) => {
  if (startMode) e.preventDefault();
});

function start() {
  if (started) return;
  started = true;
  keepAwake();
  render();
  load();
  // načítá se jen na viditelné stránce: záložka na pozadí ani minimalizované okno nic nestahují
  setInterval(() => document.visibilityState === 'visible' && !loading && load(), REFRESH_MS);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') load();
  });
}

$('btnSettings').addEventListener('click', () => openSettings());
$('btnCancel').addEventListener('click', () => $('settings').close());
$('btnDefault').addEventListener('click', () => {
  params.delete('vlevo');
  params.delete('vpravo');
  store.set('vlevo', '');
  store.set('vpravo', '');
  updateUrl();
  $('settings').close();
  if (!started) start();
  else {
    render();
    load();
  }
});
$('settingsForm').addEventListener('submit', (e) => {
  const l = $('inL').value.trim();
  const r = $('inR').value.trim();
  const nl = l ? parseTournamentInput(l) : null;
  const nr = r ? parseTournamentInput(r) : null;
  if ((l && !nl) || (r && !nr)) {
    e.preventDefault();
    $('settingsErr').textContent = 'Zadej číslo turnaje nebo odkaz na stránku turnaje na chess-results.com.';
    return;
  }
  if (startMode && !nl && !nr) {
    e.preventDefault();
    $('settingsErr').textContent = 'Zadej aspoň jeden turnaj.';
    return;
  }
  const proxy = $('inProxy').value.trim();
  if (proxy && !/^(?:https:\/\/[^\s/]+|http:\/\/localhost\b)/i.test(proxy)) {
    e.preventDefault();
    $('settingsErr').textContent = 'Adresa prostředníka musí začínat https://';
    return;
  }
  store.set('proxy', proxy);
  columns = $('selColumns').value;
  store.set('columns', columns === 'auto' ? '' : columns);
  params.delete('sloupce');
  nl ? params.set('vlevo', nl) : params.delete('vlevo');
  nr ? params.set('vpravo', nr) : params.delete('vpravo');
  store.set('vlevo', nl);
  store.set('vpravo', nr);
  updateUrl();
  // celou obrazovku jde zapnout jen přímo po kliknutí, proto hned tady
  if (e.submitter?.id === 'btnApplyFull' && !isFull()) toggleFull();
  startMode = false;
  if (!started) start();
  else {
    render();
    load();
  }
});

async function init() {
  await loadConfig();
  // turnaje z adresy si prohlížeč zapamatuje, příště stačí otevřít stránku bez parametrů
  const { vlevo, vpravo } = entered();
  store.set('vlevo', vlevo);
  store.set('vpravo', vpravo);
  if (/^(ne|no|0)$/i.test(params.get('start') || '')) start();
  else {
    renderWaiting();
    openSettings(true);
  }
}
init();
