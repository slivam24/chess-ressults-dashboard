// Prostředník (CORS proxy) pro dashboard, běží zdarma jako Cloudflare Worker.
//
// chess-results.com nedovoluje stránce z jiného webu číst svůj obsah. Tenhle Worker stránku
// turnaje stáhne a pošle ji dál s hlavičkou Access-Control-Allow-Origin, takže ji dashboard
// může načítat přímo, každých 30 sekund a pro jakýkoli turnaj.
//
// Pustí jen stránky turnajů na chess-results.com (tnrČÍSLO.aspx), nic jiného.
// Odpovídá jen webům z proměnné ALLOWED_ORIGINS (wrangler.jsonc), aby jiné stránky
// nečerpaly denní limit účtu Cloudflare; bez proměnné odpovídá všem.
// Použití: https://<tvůj-worker>.workers.dev/?url=https%3A%2F%2Fchess-results.com%2Ftnr1529674.aspx%3Flan%3D5%26art%3D2
//
// Nasazení: viz README, oddíl „Živé načítání každých 30 sekund“.

/** Seznam povolených webů (schéma + doména, bez cesty); '*' = kdokoli. */
export function allowedOrigins(env) {
  return String(env?.ALLOWED_ORIGINS || '*')
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean);
}

/** Smí web s touto hlavičkou Origin prostředníka použít? Bez Origin (ne z prohlížeče) jen při '*'. */
export function originAllowed(origin, env) {
  const list = allowedOrigins(env);
  if (list.includes('*')) return true;
  return !!origin && list.includes(origin);
}

function corsHeaders(origin, env) {
  const any = allowedOrigins(env).includes('*');
  return {
    'Access-Control-Allow-Origin': any ? '*' : origin || 'null',
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Max-Age': '86400',
    ...(any ? {} : { Vary: 'Origin' }),
  };
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin') || '';
    const cors = originAllowed(origin, env) ? corsHeaders(origin, env) : {};
    const reply = (body, status, extra = {}) =>
      new Response(body, { status, headers: { ...cors, 'Content-Type': 'text/plain; charset=utf-8', ...extra } });

    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (request.method !== 'GET') return reply('Jen GET.', 405);

    const raw = new URL(request.url).searchParams.get('url');
    if (!raw) return reply('Prostředník pro dashboard běží. Chybí parametr ?url=', 200);
    if (!originAllowed(origin, env)) return reply('Tento web nemá k prostředníkovi přístup (ALLOWED_ORIGINS).', 403);

    let target;
    try {
      target = new URL(raw);
    } catch {
      return reply('Neplatná adresa.', 400);
    }
    const okHost = /^(?:[a-z0-9-]+\.)?chess-results\.com$/i.test(target.hostname);
    const okPath = /^\/tnr\d{1,9}\.aspx$/i.test(target.pathname);
    if (target.protocol !== 'https:' || !okHost || !okPath) {
      return reply('Povolené jsou jen stránky turnajů na chess-results.com.', 403);
    }

    try {
      const res = await fetch(target.toString(), {
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; chess-ressults-dashboard)',
          'Accept-Language': 'cs,en;q=0.7',
        },
        redirect: 'follow',
        // krátká mezipaměť: víc obrazovek se stejným turnajem nezatěžuje chess-results
        cf: { cacheTtl: 15, cacheEverything: true },
      });
      return new Response(await res.text(), {
        status: res.status,
        headers: { ...cors, 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=10' },
      });
    } catch (e) {
      return reply(`chess-results neodpověděl: ${e.message}`, 502);
    }
  },
};
