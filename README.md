# Chess-results dashboard

Dashboard na celou obrazovku pro televizi nebo projektor v hracím sále: **vlevo los aktuálního kola
jednoho turnaje, vpravo druhého**, obojí z [chess-results.com](https://chess-results.com).

Adresa: **https://slivam24.github.io/chess-ressults-dashboard/**

## Ovládání

- Po otevření se ukáže okno **Které turnaje zobrazit?** s naposledy zadanými turnaji (pamatuje si je prohlížeč).
  Dokud se turnaje nepotvrdí, nic se nenačítá. **Zobrazit na celou obrazovku** nebo **Zobrazit v okně**;
  klávesa **F** pak celou obrazovku přepíná, **Esc** ji ukončí. `?start=ne` okno přeskočí a rovnou zobrazí
  turnaje (např. záložka na sálovém počítači).
- Písmo se samo zvětší tak, aby se los vešel na výšku. Když má turnaj hodně šachovnic, los se pomalu posouvá.
- Název turnaje je vždy na jednom řádku (dlouhý se zmenší).
- Ovládání a kurzor po pár sekundách zmizí (pohyb myší je vrátí), obrazovka nezhasíná, nahoře jsou hodiny.
- Turnaje jednotlivců: šachovnice, bílý, výsledek, černý, u hráčů rating a body. Turnaje družstev: zápasy
  kola se skóre. Hotové výsledky se doplňují samy, vítěz je zeleně.
- **Los / Pořadí / Los + pořadí:** tlačítka nahoře nebo klávesy **L**, **P** a **O**. *Los + pořadí* ukáže
  u jednoho turnaje (toho vlevo) los vlevo a pořadí vpravo. Pořadí je „Pořadí po N. kole“ z chess-results
  s body a pomocnými hodnoceními (sloupce, které jsou u všech stejné, se vynechají); u družstev tabulka
  družstev. Ukazuje se vždy **po posledním dohraném kole** (všechny partie, u družstev všechny šachovnice,
  mají výsledek; kontumace se počítají, volno ne), průběžné pořadí uprostřed kola ne. Před dohráním
  1. kola pořadí není. Dlouhé pořadí se samo rozdělí do dvou sloupců, když se tak vejde celé nebo větším písmem
  (v ⚙ Turnaje jde nastavit vždy / nikdy, nebo adresou `?sloupce=2` / `?sloupce=1`).
  Volba se pamatuje, jde zadat i adresou `?zobrazeni=poradi` nebo `?zobrazeni=oba`.
- **Velikost písma:** tlačítka **A−**, **A+** a **Auto**, nebo klávesy **−**, **+** a **0**. Zvětšení je násobek
  automatické velikosti; při zvětšení se schová rating a body, dlouhá jména se zalomí a co se nevejde, se pomalu posouvá. Volba se pamatuje.
- Výchozí vzhled je tmavý, světlý je `?tema=svetle`.

## Zadání turnajů

Stačí číslo turnaje, nebo odkaz na kteroukoli jeho stránku na chess-results.com.

- Na dashboardu tlačítko **⚙ Turnaje** (klávesa **S**), nebo adresa `?vlevo=1529674&vpravo=1529675`.
  Prohlížeč si turnaje zapamatuje, příště stačí otevřít stránku bez parametrů.
- Výchozí turnaje pro všechny jsou v `scripts/dashboard.json` (jdou změnit i přes
  **Actions → Dashboard → Run workflow**).

U turnaje jednotlivců se ukazuje nejnovější kolo, které je opravdu vylosované (kola dopředu
zveřejněná jen s nenasazenými hráči se přeskočí), u turnaje družstev nejvyšší zveřejněné kolo.

## Živé načítání každých 30 sekund

chess-results nedovoluje stránce z jiného webu číst svůj obsah (chybí hlavička `Access-Control-Allow-Origin`)
a veřejní prostředníci (CORS proxy) nefungují. Proto je tu vlastní malý prostředník, `cloudflare-worker.js`,
který běží zdarma na Cloudflare. S ním dashboard načítá los **přímo z chess-results každých 30 sekund,
pro jakýkoli turnaj zadaný na stránce**. Prostředník pustí jen stránky turnajů na chess-results.com
a odpovídá jen webům z proměnné `ALLOWED_ORIGINS` ve `wrangler.jsonc` (teď `https://slivam24.github.io`
a `http://localhost:8080` pro vývoj), aby cizí stránky nečerpaly denní limit účtu Cloudflare.
Kdo si dashboard zveřejní na vlastní adrese a prostředníka nasadí přes GitHub, změní ji na svou adresu
(nebo `*` = kdokoli). Prostředník zřízený ručně zkopírováním kódu proměnnou nemá a odpovídá všem.

Zřízení přes GitHub (nejjednodušší, jde i z telefonu):

1. Na **https://dash.cloudflare.com** v menu **Compute → Workers & Pages → Create → Connect GitHub**,
   povolit přístup k repozitáři `chess-ressults-dashboard` a vybrat ho.
2. Název projektu **`chess-proxy`** (musí odpovídat `wrangler.jsonc`), Build command nechat prázdný,
   Deploy command `npx wrangler deploy`, a **Deploy**. Cloudflare pak prostředníka nasadí sám po každé změně v `main`.
3. Adresu Workeru (`https://chess-proxy.<účet>.workers.dev`) vložit podle bodu 5 níže.

Ruční zřízení (zkopírováním kódu):

1. Založ si účet na **https://dash.cloudflare.com/sign-up** (zdarma, stačí e-mail).
2. V levém menu **Compute (Workers) → Workers & Pages → Create → Create Worker** (případně *Start with Hello World*).
   Pojmenuj ho třeba `chess-proxy` a dej **Deploy**.
3. **Edit code**, smaž ukázkový kód, vlož celý obsah souboru `cloudflare-worker.js` z tohoto repozitáře
   a dej **Deploy**.
4. Zkopíruj adresu Workeru, vypadá jako `https://chess-proxy.<tvuj-ucet>.workers.dev`.
5. Adresu vlož buď do `scripts/dashboard.json` jako `"proxy": "https://…workers.dev"` (platí pro všechny
   obrazovky), nebo jen na jednom zařízení do **⚙ Turnaje → Prostředník pro živé načítání**.

Bezplatný tarif Cloudflare má 100 000 požadavků denně za celý účet (všechny jeho Workery dohromady).
Dashboard potřebuje za 30 sekund jeden požadavek na turnaj jednotlivců a dva na turnaj družstev, tedy
se dvěma turnaji 2 až 4, celý den kolem 6 000 až 11 500. Pořadí se k tomu stahuje jen jednou po každém
dohraném kole (a pak jednou za 5 minut kvůli případným opravám výsledků).

## Kdy se co stahuje

- **Jen když je dashboard otevřený a vidět.** Stránka načítá los každých 30 s přes prostředníka.
  Pořadí (když je zobrazené) jen po dohrání kola a pak jednou za 5 minut.
  Záložka na pozadí nebo minimalizované okno nestahuje nic; po návratu se los hned obnoví.
  Když stránku nikdo nemá otevřenou, chess-results ani Cloudflare nic nedostávají.
- **Úloha na GitHubu** (`.github/workflows/dashboard.yml`) je jen záloha pro případ, že prostředník nejde:
  stáhne los turnajů ze `scripts/dashboard.json` do větve `dashboard-data`. Spouští se jen po změně
  `scripts/dashboard.json` nebo ručně (**Actions → Dashboard → Run workflow**), pravidelné spouštění je vypnuté
  (jak ho vrátit, je popsané v souboru úlohy). `"aktivni": false` ji vypne úplně.
- Turnaj, pro který nejsou data, se ukáže jako vložená stránka chess-results (obnovuje se každých 30 s).

## Nasazení (GitHub Pages)

Repozitář → **Settings → Pages → Build and deployment → Source: Deploy from a branch**, větev `main`,
složka `/ (root)`.

## Vývoj

```bash
npm install
npm test                                               # parser losu na uložených stránkách
node scripts/fetch_dashboard.mjs --out dashboard.json  # stáhne los turnajů ze scripts/dashboard.json
npm run serve                                          # http://localhost:8080/?data=dashboard.json
```

Stránka se nesestavuje a v prohlížeči nemá žádné závislosti: čisté HTML, CSS a JavaScript (moduly).
