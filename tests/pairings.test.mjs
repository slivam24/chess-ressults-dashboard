import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseHTML } from 'linkedom';
import {
  parseIndividualRound,
  parseTeamRound,
  parseRoundHeading,
  parseTournamentInput,
  chooseTournaments,
  isTeamTournament,
  roundLinks,
  totalRounds,
  pageTitle,
  parseStandings,
  completedRound,
  roundDone,
  winner,
  standingsUrl,
  loadTournament,
  loadStandings,
} from '../js/pairings.js';

const load = (f) => parseHTML(fs.readFileSync(new URL(`./fixtures/${f}`, import.meta.url), 'utf8')).document;

test('los kola turnaje jednotlivců', () => {
  const doc = load('pairings-individual.html');
  assert.equal(isTeamTournament(doc), false);
  assert.equal(pageTitle(doc), 'UCT Chess Festival 11/2026 - standard');
  assert.equal(totalRounds(doc), 7);
  assert.deepEqual(roundLinks(doc, 2), [1, 2, 3, 4]);
  const r = parseIndividualRound(doc);
  assert.equal(r.round, 4);
  assert.equal(r.date, '2026-11-14');
  assert.equal(r.time, '14:20');
  assert.equal(r.pairings.length, 8);
  const [first, second] = r.pairings;
  assert.equal(first.board, 1);
  assert.equal(first.white.name, 'Sivr Vojtech');
  assert.equal(first.white.rating, null); // na stránce 0 = bez ratingu
  assert.equal(first.white.points, 2.5);
  assert.equal(first.black.name, 'Jaros Jan');
  assert.equal(first.black.rating, 1301);
  assert.equal(first.result, '½ – ½');
  assert.equal(second.result, ''); // ještě se hraje
  assert.equal(second.white.rating, 1548);
  assert.equal(r.pairings[3].result, '1 – 0');
});

test('turnaj družstev: přehled a zápasy kola', () => {
  const overview = load('pairings-team-overview.html');
  assert.equal(isTeamTournament(overview), true);
  assert.deepEqual(roundLinks(overview, 3), [1, 2]);
  assert.equal(totalRounds(overview), 11);
  assert.equal(pageTitle(overview), 'Krajský přebor ÚKŠS 2026/2027');

  const r = parseTeamRound(load('pairings-team-round.html'));
  assert.equal(r.round, 2);
  assert.equal(r.date, '2026-11-08');
  assert.equal(r.time, '10:00');
  assert.equal(r.matches.length, 6);
  assert.deepEqual(r.matches[0], {
    board: 1,
    home: { name: 'Duras Ústí nad Labem "A"' },
    away: { name: 'ŠK Louny "A"' },
    result: '5½ : 2½',
    boards: 8,
    played: 8,
  });
  assert.equal(r.matches[2].result, '4 : 4');
});

test('družstva: sloupec navíc za ratingem (např. tnr1508693)', () => {
  const doc = load('pairings-team-round.html');
  const expected = parseTeamRound(doc);
  for (const tr of doc.querySelectorAll('table.CRs1 tr')) {
    const dash = [...tr.children].find((c, i) => i > 2 && c.textContent.trim() === '-');
    if (!dash) continue;
    for (const before of [dash, tr.lastElementChild]) {
      const td = doc.createElement('td');
      td.textContent = 'Z';
      tr.insertBefore(td, before);
    }
  }
  assert.deepEqual(parseTeamRound(doc), expected);
  // písmeno ze sloupce navíc není výsledek partie
  const row = [...doc.querySelectorAll('tr')].find((tr) => tr.firstElementChild?.textContent.trim() === '3.2');
  row.lastElementChild.textContent = '';
  assert.equal(parseTeamRound(doc).matches[2].played, 7);
});

test('turnaje z prvního zadaného zdroje, zdroje se nemíchají', () => {
  const defaults = { vlevo: 1, vpravo: 2 };
  assert.deepEqual(chooseTournaments({ vlevo: 5, vpravo: null }, defaults), { vlevo: 5, vpravo: null });
  assert.deepEqual(chooseTournaments({ vlevo: null, vpravo: 6 }, defaults), { vlevo: null, vpravo: 6 });
  const none = { vlevo: null, vpravo: null };
  assert.deepEqual(chooseTournaments(none, defaults), defaults);
  // v adrese jen levý: pravý zapamatovaný z dřívějška se nepřidá
  assert.deepEqual(chooseTournaments({ vlevo: 5, vpravo: null }, { vlevo: 8, vpravo: 9 }, defaults), { vlevo: 5, vpravo: null });
  assert.deepEqual(chooseTournaments(none, none), none);
});

test('nadpis kola', () => {
  assert.deepEqual(parseRoundHeading('4. Kolo Datum kola 2026/11/14 Hodina 14:20'), { round: 4, date: '2026-11-14', time: '14:20' });
  assert.deepEqual(parseRoundHeading('Round 7 on 2026/11/14 at 9:00')?.round ?? null, null);
  assert.equal(parseRoundHeading('7. Round on 2026/11/14 at 9:00').time, '09:00');
});

test('číslo turnaje z čísla nebo odkazu', () => {
  assert.equal(parseTournamentInput('1516901'), 1516901);
  assert.equal(parseTournamentInput(' https://s3.chess-results.com/tnr1507857.aspx?lan=5&art=2 '), 1507857);
  assert.equal(parseTournamentInput('chess-results.com/tnr1507857.aspx'), 1507857);
  assert.equal(parseTournamentInput('https://example.com/tnr1507857.aspx'), null);
  assert.equal(parseTournamentInput('abc'), null);
});

test('kola dopředu jen s nenasazenými hráči se přeskočí', () => {
  // stránka má kola 9 až 1; 7.–9. kolo je zveřejněné jen s jedním nenasazeným hráčem
  const r = parseIndividualRound(load('pairings-future-rounds.html'));
  assert.equal(r.round, 6);
  assert.equal(r.time, '16:50');
  assert.equal(r.pairings.length, 13);
  assert.equal(r.pairings[0].white.name, 'Černý, Čeněk');
  assert.equal(r.pairings.at(-1).black.bye, true);
});

test('pořadí turnaje jednotlivců', () => {
  const st = parseStandings(load('standings-individual.html'));
  assert.equal(st.after, 6);
  assert.deepEqual(st.columns, ['Body', 'PH 1', 'PH 2', 'PH 3']);
  assert.deepEqual(st.rows[0], { rank: 1, name: 'Šedivý, Jakub', title: null, rating: 1081, values: ['5½', '0', '18', '20'] });
  assert.equal(st.rows[1].rating, null); // Rtg 0
  assert.ok(st.rows.length > 20);
});

test('pořadí: číslo v názvu turnaje není kolo', () => {
  const doc = load('standings-individual.html');
  doc.querySelector('h2').textContent = 'Standard Open 2026';
  assert.equal(parseStandings(doc).after, 6);
});

test('pořadí turnaje družstev', () => {
  const st = parseStandings(load('standings-team.html'));
  assert.deepEqual(st.columns, ['PH 1', 'PH 2', 'PH 3']);
  assert.equal(st.rows.length, 12);
  assert.deepEqual(st.rows[0], { rank: 1, name: 'TJ Sokol Údlice "B"', title: null, rating: null, values: ['6', '11½', '10'] });
});

test('skončený turnaj: jména bez odkazů na hráče', () => {
  // chess-results po skončení turnaje odkazy na hráče skryje, jména se hledají podle záhlaví
  const r = parseIndividualRound(load('pairings-finished.html'));
  assert.equal(r.round, 9);
  assert.equal(r.pairings.length, 18);
  assert.equal(r.pairings[0].white.name, 'Šedivý, Jakub');
  assert.equal(r.pairings[0].white.rating, 1081);
  assert.equal(r.pairings[0].white.points, 7);
  assert.equal(r.pairings[0].black.name, 'Tlustý, Ondřej');
  assert.equal(r.pairings[0].result, '0 – 1');
  assert.equal(r.pairings.at(-1).black.bye, true);
});

test('skončený turnaj: jméno začínající na „volno“ není volný los', () => {
  const html = fs.readFileSync(new URL('./fixtures/pairings-finished.html', import.meta.url), 'utf8');
  const r = parseIndividualRound(parseHTML(html.replaceAll('Tlustý', 'Volnohradský')).document);
  assert.equal(r.pairings[0].black.name, 'Volnohradský, Ondřej');
  assert.equal(r.pairings.at(-1).black.bye, true);
});

test('vítěz partie, zápasu i kontumace', () => {
  assert.equal(winner('1 – 0'), 1);
  assert.equal(winner('0 – 1'), -1);
  assert.equal(winner('½ – ½'), 0);
  assert.equal(winner('5½ : 2½'), 1);
  assert.equal(winner(''), 0);
  // kontumace tak, jak ji zapíše parser z textu stránky
  const html = fs.readFileSync(new URL('./fixtures/pairings-finished.html', import.meta.url), 'utf8');
  const forfeit = (raw) => winner(parseIndividualRound(parseHTML(html.replace('0 - 1', raw)).document).pairings[0].result);
  assert.deepEqual(['+ - -', '- - +', '- - -'].map(forfeit), [1, -1, 0]);
});

test('dohrané kolo: jednotlivci', () => {
  const ind = (f) => ({ kind: 'individual', ...parseIndividualRound(load(f)) });
  assert.equal(roundDone(ind('pairings-individual.html')), false); // 4. kolo se ještě hraje
  assert.equal(roundDone(ind('pairings-finished.html')), true); // volno se nepočítá
  assert.equal(roundDone(ind('pairings-future-rounds.html')), false);
  const bye = { name: 'volno', bye: true };
  assert.equal(roundDone({ kind: 'individual', round: 1, pairings: [{ black: {}, result: '' }, { black: bye, result: '' }] }), false);
  assert.equal(roundDone({ kind: 'individual', round: 1, pairings: [{ black: {}, result: '+ – −' }, { black: bye, result: '' }] }), true);
  assert.equal(roundDone(null), false);
});

test('dohrané kolo: družstva podle šachovnic', () => {
  const doc = load('pairings-team-round.html');
  assert.equal(roundDone({ kind: 'team', ...parseTeamRound(doc) }), true);

  // jedna šachovnice bez výsledku: kolo ještě není dohrané, i když má zápas skóre
  const row = [...doc.querySelectorAll('tr')].find((tr) => tr.firstElementChild?.textContent.trim() === '3.2');
  row.lastElementChild.textContent = '';
  const r = parseTeamRound(doc);
  assert.deepEqual([r.matches[2].boards, r.matches[2].played], [8, 7]);
  assert.equal(roundDone({ kind: 'team', ...r }), false);

  // zápas bez šachovnic (volno) se nepočítá; data bez šachovnic se řídí skóre zápasů
  const m = (boards, played, result = '') => ({ boards, played, result });
  assert.equal(roundDone({ kind: 'team', round: 3, matches: [m(8, 8, '5 : 3'), m(0, 0)] }), true);
  assert.equal(roundDone({ kind: 'team', round: 3, matches: [{ result: '5 : 3' }, { result: '' }] }), false);
  assert.equal(roundDone({ kind: 'team', round: 3, matches: [{ result: '5 : 3' }] }), true);
});

test('odložená partie: pořadí po dřívějším dohraném kole', async () => {
  const round = (result) => {
    const doc = load('pairings-team-round.html');
    const row = [...doc.querySelectorAll('tr')].find((tr) => tr.firstElementChild?.textContent.trim() === '3.2');
    row.lastElementChild.textContent = result;
    return doc;
  };
  const pages = { 1: round('1 - 0'), 2: round('1 - 0'), 3: round(''), 4: round('') };
  const urls = [];
  const getDoc = async (url) => {
    urls.push(url);
    return pages[/&rd=(\d+)/.exec(url)[1]];
  };
  const t = (n) => ({ tnr: 7, kind: 'team', ...parseTeamRound(pages[n]), round: n });
  assert.equal(await completedRound(t(4), getDoc), 2); // ve 3. kole zbývá odložená partie
  assert.deepEqual(urls.map((u) => /art=3&rd=\d/.exec(u)[0]), ['art=3&rd=3', 'art=3&rd=2']);
  urls.length = 0;
  assert.equal(await completedRound(t(2), getDoc), 2); // dohrané aktuální kolo nic nestahuje
  assert.deepEqual(urls, []);

  // jednotlivci
  const ind = async (url) => load(/&rd=2\b/.test(url) ? 'pairings-finished.html' : 'pairings-individual.html');
  assert.equal(await completedRound({ tnr: 7, kind: 'individual', ...parseIndividualRound(await ind('')) }, ind), 2);
  await assert.rejects(completedRound(t(4), async () => { throw new Error('výpadek'); }), /výpadek/);
});

test('adresa pořadí po kole', () => {
  assert.match(standingsUrl(1529674, false, 6), /tnr1529674\.aspx\?lan=5&art=1&rd=6&/);
  assert.match(standingsUrl(1529674, true, 3), /art=46&rd=3&/);
});

test('los a pořadí po posledním dohraném kole', async () => {
  const urls = [];
  const getDoc = async (url) => {
    urls.push(url);
    return load(/art=1\b/.test(url) ? 'standings-individual.html' : 'pairings-individual.html');
  };
  const t = await loadTournament(1, getDoc);
  assert.equal(t.round, 4);
  const st = await loadStandings(1, false, 3, getDoc);
  assert.match(urls.at(-1), /art=1&rd=3&/);
  assert.equal(st.after, 6); // nadpis stránky má přednost

  // 1. kolo bez výsledků: žádné kolo ještě není dohrané
  const doc = load('pairings-individual.html');
  const h3 = [...doc.querySelectorAll('h3')].find((h) => h.textContent.startsWith('4. Kolo'));
  h3.textContent = '1. Kolo Datum kola 2026/11/14 Hodina 9:00';
  for (const tr of h3.nextElementSibling.querySelectorAll('tr')) {
    const res = tr.children[6]; // sloupec Výsledek
    if (res && /\d\s*-\s*\d|½/.test(res.textContent)) res.textContent = '';
  }
  const t2 = await loadTournament(1, async () => doc);
  assert.equal(t2.round, 1);
  assert.equal(await completedRound(t2, async () => assert.fail('před 1. kolem není co stahovat')), 0);
});
