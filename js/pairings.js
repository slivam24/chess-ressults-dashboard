// Los aktuálního kola z chess-results.com. Běží v prohlížeči i v testech v Node (linkedom),
// proto pracuje jen s obecným DOM.
//
// Podoba stránek:
//   turnaj jednotlivců, art=2   nadpis <h3>'4. Kolo Datum kola 2026/11/14 Hodina 14:20'</h3>
//                                záhlaví: Šach. | | | White | ELO | Body | Výsledek | Body | | Black | ELO | |
//                                Bez parametru rd ukazuje chess-results samo aktuální kolo.
//   turnaj družstev, art=3&rd=N  řádek kola: '2. Kolo Datum kola 2026/11/08 Hodina 10:00'
//                                řádek zápasu: Šach. | 12 | Družstvo | Rtg | - | 7 | Družstvo | Rtg | 5½:2½
//                                pod ním šachovnice; na dashboardu stačí zápasy.

export const clean = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

const DATE_ISO_RE = /\b(20\d{2})[/.\-](\d{1,2})[/.\-](\d{1,2})\b/;
const DATE_CS_RE = /\b(\d{1,2})\.\s?(\d{1,2})\.\s?(20\d{2})\b/;
const pad = (n) => String(+n).padStart(2, '0');

/** Datum jako RRRR-MM-DD: '2026/11/14' i '14. 11. 2026'. */
export function parseDate(text) {
  const iso = DATE_ISO_RE.exec(text);
  if (iso) return `${iso[1]}-${pad(iso[2])}-${pad(iso[3])}`;
  const cs = DATE_CS_RE.exec(text);
  if (cs) return `${cs[3]}-${pad(cs[2])}-${pad(cs[1])}`;
  return null;
}

const ROUND_RE = /(\d{1,2})\s*\.\s*(?:kolo|round|runde|rd|ronda|tour|turno|kolo)\b/i;
const TIME_RE = /\b(\d{1,2}):(\d{2})\b/;
const TITLE_RE = /^(?:GM|IM|FM|CM|WGM|WIM|WFM|WCM|AGM|AIM|AFM|ACM)$/;
const RESULT_RE = /^(?:[½01+\-=]|0K|1K|½K|-K|\+K)\s*[-:]\s*(?:[½01+\-=]|0K|1K|½K|-K|\+K)$/i;
// celá slova: jinak by zmizel hráč Volnohradský
const BYE_RE = /\b(?:bye|volno|nehraje|spielfrei|soupeře|not paired|ausgelost|allocated)\b/i;

const isTeamHeader = (t) => /^(?:šach|bo|br|tisch|board|brd|č)\.?$/i.test(t);

function directCells(tr) {
  return [...tr.children].filter((el) => el.tagName === 'TD' || el.tagName === 'TH');
}

const text = (el) => clean(el?.textContent);

const num = (s) => (/^\d{3,4}$/.test(clean(s)) ? Number(clean(s)) : null);

/** Body hráče: '2½' -> 2.5. */
function points(s) {
  const t = clean(s).replace(',', '.');
  const m = /^(\d{1,2})?(½|\.5)?$/.exec(t);
  if (!t || !m || (!m[1] && !m[2])) return null;
  return Number(m[1] || 0) + (m[2] ? 0.5 : 0);
}

function normResult(s) {
  const t = clean(s);
  if (!t || t === '-' || t === ':') return '';
  // kontumace: '+ - -' a '- - +'
  if (/^\+\s*-\s*-$/.test(t)) return '+ – −';
  if (/^-\s*-\s*\+$/.test(t)) return '− – +';
  if (/^-\s*-\s*-$/.test(t)) return '− – −';
  return RESULT_RE.test(t.replace(/\s/g, '')) ? t.replace(/\s*([-:])\s*/, ' – ') : t;
}

/** Kdo vyhrál: 1 bílý / domácí, -1 černý / hosté, 0 remíza nebo nehráno. */
export function winner(result) {
  const m = /^\s*([\d½K+−-]+)\s*[–:-]\s*([\d½K+−-]+)\s*$/.exec(result || '');
  if (!m) return 0;
  const val = (s) => (s.startsWith('+') ? 1 : /^[−-]/.test(s) ? 0 : parseFloat(s.replace('½', '.5').replace(/^\./, '0.').replace('K', '')) || 0);
  const a = val(m[1]);
  const b = val(m[2]);
  return a > b ? 1 : a < b ? -1 : 0;
}

/** Kolo, datum a hodina z textu nadpisu kola. */
export function parseRoundHeading(s) {
  const t = clean(s);
  const m = ROUND_RE.exec(t);
  if (!m) return null;
  const tm = TIME_RE.exec(t.slice(m.index + m[0].length));
  return {
    round: Number(m[1]),
    date: parseDate(t),
    time: tm ? `${tm[1].padStart(2, '0')}:${tm[2]}` : null,
  };
}

/** Čísla kol, na která stránka odkazuje (art=2&rd=N u jednotlivců, art=3&rd=N u družstev). */
export function roundLinks(doc, art) {
  const re = new RegExp(`[?&]art=${art}&(?:amp;)?rd=(\\d{1,2})\\b`, 'i');
  const set = new Set();
  for (const a of doc.querySelectorAll('a[href]')) {
    const m = re.exec(a.getAttribute('href'));
    if (m) set.add(Number(m[1]));
  }
  return [...set].sort((x, y) => x - y);
}

/** Turnaj družstev se pozná podle odkazů na nasazení hráčů po kolech (art=3). */
export const isTeamTournament = (doc) => roundLinks(doc, 3).length > 0;

/** Počet kol z hlavičky turnaje (zobrazí se s turdet=YES). */
export function totalRounds(doc) {
  for (const tr of doc.querySelectorAll('tr')) {
    const c = directCells(tr);
    if (c.length !== 2) continue;
    if (/^(?:number of rounds|počet kol|anzahl der runden|rundenanzahl)$/i.test(text(c[0]))) {
      const n = Number(text(c[1]));
      if (n > 0 && n < 100) return n;
    }
  }
  return null;
}

/** Název turnaje: první <h2> v obsahu, záložně <title>. */
export function pageTitle(doc) {
  for (const h of doc.querySelectorAll('h2')) {
    const t = text(h);
    if (t && !/^(?:nasazení|pairings|paarungen|los|nasazení hráčů)/i.test(t)) return t.slice(0, 160);
  }
  const t = text(doc.querySelector('title')).replace(/^.*?chess-results\.com\s*-\s*/i, '');
  return t.slice(0, 160) || null;
}

function roundInfoFor(table) {
  // u jednotlivců je kolo v <h3> těsně před tabulkou, u družstev v prvním řádku tabulky
  for (const tr of table.querySelectorAll('tr')) {
    const c = directCells(tr);
    if (c.length === 1) {
      const info = parseRoundHeading(text(c[0]));
      if (info) return info;
    }
    break;
  }
  let el = table.previousElementSibling;
  for (let i = 0; el && i < 4; i++, el = el.previousElementSibling) {
    const info = parseRoundHeading(text(el));
    if (info) return info;
  }
  return null;
}

const playerLink = (td) =>
  [...td.querySelectorAll('a[href]')].some((a) => /[?&](?:amp;)?snr=\d+/i.test(a.getAttribute('href')));

function player(cells, nameIdx, ratingIdx, pointsIdx) {
  const name = text(cells[nameIdx]);
  const before = text(cells[nameIdx - 1]);
  return {
    name,
    title: TITLE_RE.test(before) ? before : null,
    rating: ratingIdx != null ? num(text(cells[ratingIdx])) : null,
    points: pointsIdx != null ? points(text(cells[pointsIdx])) : null,
  };
}

/**
 * Los kola turnaje jednotlivců (stránka art=2). Vrací { round, date, time, pairings } nebo null.
 * Sloupce se hledají podle záhlaví, protože se liší podle nastavení turnaje (tituly, kluby, federace).
 */
export function parseIndividualRound(doc) {
  // Stránka může mít všechna kola od nejnovějšího. Kola dopředu bývají zveřejněná jen
  // s nevylosovanými hráči, proto vyhrává nejnovější kolo s aspoň jednou opravdovou partií.
  let fallback = null;
  for (const table of doc.querySelectorAll('table.CRs1')) {
    const rows = [...table.querySelectorAll('tr')].filter((tr) => tr.closest('table') === table);
    const headIdx = rows.findIndex((tr) => directCells(tr).some((c) => /^(?:výsledek|výsl\.?|result|erg\.?|ergebnis|wynik|résultat)$/i.test(text(c))));
    if (headIdx < 0) continue;
    const head = directCells(rows[headIdx]).map(text);
    const resIdx = head.findIndex((t) => /^(?:výsledek|výsl\.?|result|erg\.?|ergebnis|wynik|résultat)$/i.test(t));
    const isRating = (t) => /^(?:elo|rtg|rating|fide|rtgi|rtgn|nat|elo int|elo nat)$/i.test(t);
    const isPoints = (t) => /^(?:body|pts\.?|pkt\.?|punkte|points|pont)$/i.test(t);

    // sloupce se jmény podle záhlaví: u skončených turnajů chess-results odkazy na hráče skrývá
    const nameHead = head
      .map((t, i) => (/^(?:white|black|bílý|černý|bílé|černé|jméno|name|weiß|schwarz|spieler|player)$/i.test(t) ? i : -1))
      .filter((i) => i >= 0);

    const pairings = [];
    for (const tr of rows.slice(headIdx + 1)) {
      const cells = directCells(tr);
      if (cells.length < 3) continue;
      let names = cells.map((c, i) => (playerLink(c) ? i : -1)).filter((i) => i >= 0);
      if (!names.length && cells.length >= head.length - 1) {
        names = nameHead.filter((i) => {
          const t = text(cells[i]);
          return t && !BYE_RE.test(t) && !/nenasazen|not paired/i.test(t);
        });
      }
      if (!names.length) continue;
      const board = text(cells[0]);
      const w = names[0];
      const b = names.find((i) => i > resIdx) ?? null;
      const wRating = head.findIndex((t, i) => i > w && i < resIdx && isRating(t));
      const wPoints = head.findIndex((t, i) => i > w && i < resIdx && isPoints(t));
      const bRating = b != null ? head.findIndex((t, i) => i > b && isRating(t)) : -1;
      const bPoints = head.findIndex((t, i) => i > resIdx && (b == null || i < b) && isPoints(t));
      const white = player(cells, w, wRating >= 0 ? wRating : null, wPoints >= 0 ? wPoints : null);
      let black = null;
      let result = normResult(text(cells[resIdx]));
      if (b != null) {
        black = player(cells, b, bRating >= 0 ? bRating : null, bPoints >= 0 ? bPoints : null);
      } else {
        // volno (bye) nebo nenasazený hráč: soupeř není
        const rest = cells.slice(w + 1).map(text).join(' ');
        const name = /nenasazen|not paired|nicht ausgelost/i.test(rest) ? 'nenasazen' : 'volno';
        black = { name, title: null, rating: null, points: null, bye: true };
        if (BYE_RE.test(result)) result = '';
      }
      pairings.push({ board: /^\d{1,4}$/.test(board) ? Number(board) : board, white, black, result });
    }
    if (!pairings.length) continue;
    const round = { ...(roundInfoFor(table) || {}), pairings };
    if (pairings.some((g) => !g.black?.bye)) return round;
    fallback ??= round;
  }
  return fallback;
}

/**
 * Zápasy kola turnaje družstev (stránka art=3&rd=N). Vrací { round, date, time, matches } nebo null.
 */
export function parseTeamRound(doc) {
  for (const table of doc.querySelectorAll('table.CRs1')) {
    const rows = [...table.querySelectorAll('tr')].filter((tr) => tr.closest('table') === table);
    const matches = [];
    let info = null;
    for (const tr of rows) {
      const c = directCells(tr);
      if (c.length === 1 && !info) info = parseRoundHeading(text(c[0]));
      const t = c.map(text);
      // řádek šachovnice pod zápasem: '1.1' | titul | jméno | Rtg | - | titul | jméno | Rtg | '1 - 0'
      if (c.length >= 7 && /^\d{1,3}\.\d{1,2}$/.test(t[0]) && matches.length) {
        const dash = t.findIndex((x, i) => i > 2 && x === '-');
        const m = matches[matches.length - 1];
        m.boards++;
        if (dash >= 0 && normResult(t[t.length - 1])) m.played++;
        continue;
      }
      if (c.length < 7 || !isTeamHeader(t[0])) continue;
      // Šach. | č. | Družstvo | Rtg | - | č. | Družstvo | Rtg | skóre; některé soutěže mají za Rtg další sloupec
      const dash = t.findIndex((x, i) => i > 2 && x === '-');
      if (dash < 0) continue;
      const home = t[2];
      const away = t[dash + 2];
      if (!home || !away) continue;
      matches.push({
        board: matches.length + 1,
        home: { name: home },
        away: { name: away },
        result: t[t.length - 1].replace(/^[-:]$/, '').replace(/\s*:\s*/, ' : '),
        boards: 0, // šachovnic pod zápasem
        played: 0, // z toho se zadaným výsledkem
      });
    }
    if (matches.length) return { ...(info || roundInfoFor(table) || {}), matches };
  }
  return null;
}

/**
 * Pořadí turnaje (jednotlivci art=1, družstva art=46). Vrací { after, columns, rows } nebo null.
 * Sloupce se hledají podle záhlaví; ukazují se body a pomocná hodnocení tak, jak je pojmenuje
 * chess-results (např. 'PH 1'), nejvýš čtyři.
 */
export function parseStandings(doc) {
  const isRank = (t) => /^(?:poř\.?|pořadí|rk\.?|rang|pos\.?|pl\.?|m\.?)$/i.test(t);
  const isName = (t) => /^(?:jméno|name|družstvo|team|mannschaft|hráč|player|spieler)$/i.test(t);
  const isRating = (t) => /^(?:rtg|elo|rating|rtgi|rtgn|fide|elo int|elo nat)$/i.test(t);
  const isPoints = (t) => /^(?:body|pts\.?|pkt\.?|punkte|points|mp)$/i.test(t);
  const isTb = (t) => /^(?:ph|tb|wtg|fw|bh|sb)\s*\d{1,2}$/i.test(t);
  let after = null;
  for (const h of doc.querySelectorAll('h2, h3')) {
    const m = /pořadí po (\d{1,2})\b/i.exec(text(h));
    if (m) {
      after = Number(m[1]);
      break;
    }
  }
  for (const table of doc.querySelectorAll('table.CRs1')) {
    const rows = [...table.querySelectorAll('tr')].filter((tr) => tr.closest('table') === table);
    const headIdx = rows.findIndex((tr) => {
      const t = directCells(tr).map(text);
      return t.length > 2 && isRank(t[0]) && t.some(isName);
    });
    if (headIdx < 0) continue;
    const head = directCells(rows[headIdx]).map(text);
    const nameIdx = head.findIndex(isName);
    const ratingIdx = head.findIndex(isRating);
    const valueIdx = [head.findIndex(isPoints), ...head.map((t, i) => (isTb(t) ? i : -1))].filter((i) => i > nameIdx).slice(0, 4);
    const out = [];
    let lastRank = null;
    for (const tr of rows.slice(headIdx + 1)) {
      const cells = directCells(tr);
      if (cells.length <= nameIdx) continue;
      const name = text(cells[nameIdx]);
      if (!name) continue;
      const r = text(cells[0]).replace(/\.$/, '');
      const rank = /^\d{1,4}$/.test(r) ? Number(r) : lastRank;
      lastRank = rank;
      const before = text(cells[nameIdx - 1]);
      out.push({
        rank,
        name,
        title: TITLE_RE.test(before) ? before : null,
        rating: ratingIdx >= 0 ? num(text(cells[ratingIdx])) : null,
        values: valueIdx.map((i) => text(cells[i]).replace(/,5$/, '½').replace(/^0½$/, '½')),
      });
    }
    if (out.length) return { after, columns: valueIdx.map((i) => head[i]), rows: out };
  }
  return null;
}

/**
 * Má kolo všechny výsledky?
 * Jednotlivci: každá partie má výsledek (volno a nenasazení hráči se nepočítají).
 * Družstva: každá šachovnice každého zápasu má výsledek; zápas bez šachovnic (volno) se nepočítá.
 * Kontumace jsou výsledek.
 */
export function roundDone(t) {
  if (!t?.round) return false;
  if (t.kind === 'team') {
    const all = t.matches || [];
    const withBoards = all.filter((m) => m.boards > 0);
    return withBoards.length
      ? withBoards.every((m) => m.played >= m.boards)
      : all.length > 0 && all.every((m) => m.result); // stránka bez šachovnic, jen se skóre zápasů
  }
  const games = (t.pairings || []).filter((g) => !g.black?.bye);
  return games.length > 0 && games.every((g) => g.result);
}

/**
 * Poslední kolo, které má všechny výsledky (0 = ještě žádné). Průběžné pořadí uprostřed kola
 * nedává smysl, proto se pořadí ukazuje po tomto kole. Starší kola se stahují a kontrolují také:
 * další kolo se může vylosovat, i když v předchozím zbývá odložená partie.
 */
export async function completedRound(t, getDoc) {
  if (roundDone(t)) return t.round;
  for (let rd = t.round - 1; rd > 0; rd--) {
    const round =
      t.kind === 'team'
        ? parseTeamRound(await getDoc(teamRoundUrl(t.tnr, rd)))
        : parseIndividualRound(await getDoc(`${individualUrl(t.tnr)}&rd=${rd}`));
    if (roundDone({ ...round, kind: t.kind, round: rd })) return rd;
  }
  return 0;
}

/** Adresy stránek. turdet=YES přidá hlavičku turnaje (počet kol). */
export const individualUrl = (tnr) => `https://chess-results.com/tnr${tnr}.aspx?lan=5&art=2&turdet=YES&zeilen=0`;
export const teamRoundUrl = (tnr, rd) => `https://chess-results.com/tnr${tnr}.aspx?lan=5&art=3&rd=${rd}&turdet=NO&zeilen=0`;
/** Pořadí po kole rd (art=1&rd=6 → „Pořadí po 6 kole“). */
export const standingsUrl = (tnr, team, rd) =>
  `https://chess-results.com/tnr${tnr}.aspx?lan=5&art=${team ? 46 : 1}&rd=${rd}&turdet=NO&zeilen=0`;

/** Číslo turnaje z čísla nebo odkazu na kteroukoli stránku turnaje. */
export function parseTournamentInput(raw) {
  const t = clean(raw);
  if (/^\d{3,9}$/.test(t)) return Number(t);
  const m = /chess-results\.com\/tnr(\d{3,9})\.aspx/i.exec(t);
  return m ? Number(m[1]) : null;
}

/** Turnaje z prvního zdroje, kde je zadaný aspoň jeden; zdroje se nemíchají, aby vedle zadaného nenaskočil cizí turnaj. */
export const chooseTournaments = (...sources) => sources.find((s) => s.vlevo || s.vpravo) ?? { vlevo: null, vpravo: null };

/**
 * Stáhne a přečte los aktuálního kola jednoho turnaje.
 * getDoc(url) vrací Promise s dokumentem stránky (v testech přes linkedom, v prohlížeči přes DOMParser).
 */
export async function loadTournament(tnr, getDoc) {
  const doc = await getDoc(individualUrl(tnr));
  const base = { tnr, title: pageTitle(doc), rounds: totalRounds(doc) };
  const team = isTeamTournament(doc);
  if (team) {
    const rd = Math.max(...roundLinks(doc, 3));
    const round = parseTeamRound(await getDoc(teamRoundUrl(tnr, rd)));
    if (!round) throw new Error(`v ${rd}. kole nejsou zápasy`);
    return { ...base, kind: 'team', round: round.round ?? rd, date: round.date, time: round.time, matches: round.matches };
  }
  const round = parseIndividualRound(doc);
  if (!round) throw new Error('na stránce není los kola (turnaj možná ještě není vylosovaný)');
  return { ...base, kind: 'individual', round: round.round, date: round.date, time: round.time, pairings: round.pairings };
}

/**
 * Pořadí po dohraném kole rd. Vrací { after, columns, rows } nebo null.
 * after je kolo z nadpisu stránky; tabulka družstev ho v nadpisu nemá, pak platí rd.
 */
export async function loadStandings(tnr, team, rd, getDoc) {
  const st = parseStandings(await getDoc(standingsUrl(tnr, team, rd)));
  return st && { ...st, after: st.after ?? rd };
}
