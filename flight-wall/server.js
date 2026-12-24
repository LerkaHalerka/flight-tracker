const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = process.env.PORT || 3000;
const INDEX_PATH = path.join(__dirname, 'index.html');

// In-memory cache for callsign -> route lookups (TTL: 30 minutes)
const routeCache = new Map();
const ROUTE_CACHE_TTL_MS = 30 * 60 * 1000;

function toRad(deg) {
  return (deg * Math.PI) / 180;
}

// Convert target lat/lon to local (x, y) in Nautical Miles relative to home (lat0, lon0)
function latLonToNm(lat0, lon0, lat1, lon1) {
  const nmPerDegLat = 60.0;
  const nmPerDegLon = 60.0 * Math.cos(toRad(lat0));
  const y = (lat1 - lat0) * nmPerDegLat; // North (+) / South (-)
  const x = (lon1 - lon0) * nmPerDegLon; // East (+) / West (-)
  return { x, y };
}

async function lookupRoute(callsign) {
  const clean = (callsign || '').trim().toUpperCase();
  if (!clean) return null;

  const cached = routeCache.get(clean);
  if (cached && Date.now() - cached.ts < ROUTE_CACHE_TTL_MS) {
    return cached.data;
  }

  try {
    const res = await fetch(`https://api.adsbdb.com/v0/callsign/${encodeURIComponent(clean)}`, {
      headers: { 'User-Agent': 'FlightWallRetro/1.0' },
      signal: AbortSignal.timeout(4000)
    });
    if (!res.ok) {
      routeCache.set(clean, { ts: Date.now(), data: null });
      return null;
    }
    const json = await res.json();
    const fr = json?.response?.flightroute;
    if (!fr) {
      routeCache.set(clean, { ts: Date.now(), data: null });
      return null;
    }
    const data = {
      airline: fr.airline?.name || '',
      flt: fr.callsign_iata || clean,
      orig: fr.origin?.iata_code || fr.origin?.icao_code || '---',
      origCity: [fr.origin?.municipality, fr.origin?.country_iso_name].filter(Boolean).join(', ') || 'UNKNOWN',
      origLat: typeof fr.origin?.latitude === 'number' ? fr.origin.latitude : null,
      origLon: typeof fr.origin?.longitude === 'number' ? fr.origin.longitude : null,
      dest: fr.destination?.iata_code || fr.destination?.icao_code || '---',
      destCity: [fr.destination?.municipality, fr.destination?.country_iso_name].filter(Boolean).join(', ') || 'UNKNOWN',
      destLat: typeof fr.destination?.latitude === 'number' ? fr.destination.latitude : null,
      destLon: typeof fr.destination?.longitude === 'number' ? fr.destination.longitude : null
    };
    routeCache.set(clean, { ts: Date.now(), data });
    return data;
  } catch {
    return null;
  }
}

const AIRLINE_COLORS = {
  DAL: '#e11d48',
  UAL: '#38bdf8',
  SWA: '#f59e0b',
  ASA: '#10b981',
  AAL: '#94a3b8',
  BAW: '#60a5fa',
  QFA: '#ef4444',
  JBU: '#0284c7',
  AFR: '#3b82f6',
  UAE: '#dc2626',
  DLH: '#eab308',
  ANA: '#2563eb',
  VIR: '#e11d48',
  EZY: '#f97316',
  SIA: '#facc15',
  QTR: '#be123c',
  JAL: '#ef4444',
  KLM: '#0ea5e9'
};

async function fetchLiveFlights(lat, lon, radiusNm) {
  const upstreams = [
    `https://api.airplanes.live/v2/point/${lat}/${lon}/${radiusNm}`,
    `https://api.adsb.lol/v2/point/${lat}/${lon}/${radiusNm}`,
    `https://api.adsb.fi/v2/lat/${lat}/lon/${lon}/dist/${radiusNm}`
  ];
  let res = null;
  let lastStatus = 0;
  for (const url of upstreams) {
    const attempt = await fetch(url, {
      headers: { 'User-Agent': 'FlightWallRetro/1.0' },
      signal: AbortSignal.timeout(5000)
    }).catch(() => null);
    if (attempt && attempt.ok) {
      res = attempt;
      break;
    }
    if (attempt) lastStatus = attempt.status;
  }

  if (!res) {
    throw new Error(lastStatus ? `ADS-B upstream returned HTTP ${lastStatus}` : 'ADS-B upstream timeout');
  }

  const data = await res.json();
  const withDist = (data.ac || [])
    .filter(a => typeof a.lat === 'number' && typeof a.lon === 'number')
    .map(a => {
      const { x, y } = latLonToNm(lat, lon, a.lat, a.lon);
      return { a, x, y, dist: Math.hypot(x, y) };
    })
    .sort((p, q) => p.dist - q.dist)
    .slice(0, 40);

  const enriched = await Promise.all(
    withDist.map(async ({ a, x, y }, idx) => {
      const call = (a.flight || a.r || a.hex || 'UNKN').trim().toUpperCase();
      const prefix = call.replace(/[0-9]/g, '').slice(0, 3);
      const route = idx < 10 ? await lookupRoute(call) : null;

      const onGround = a.alt_baro === 'ground';
      const alt = onGround ? 0 : (typeof a.alt_baro === 'number' ? Math.round(a.alt_baro) : (typeof a.alt_geom === 'number' ? Math.round(a.alt_geom) : 0));
      const speed = typeof a.gs === 'number' ? Math.round(a.gs) : (typeof a.tas === 'number' ? Math.round(a.tas) : (typeof a.ias === 'number' ? Math.round(a.ias) : 0));
      const heading = typeof a.track === 'number' ? Math.round(a.track) : (typeof a.true_heading === 'number' ? Math.round(a.true_heading) : (typeof a.mag_heading === 'number' ? Math.round(a.mag_heading) : 0));
      const vs = typeof a.baro_rate === 'number' ? Math.round(a.baro_rate) : (typeof a.geom_rate === 'number' ? Math.round(a.geom_rate) : 0);

      let progress = 50;
      let etaMins = 0;
      if (
        route &&
        route.origLat !== null && route.origLon !== null &&
        route.destLat !== null && route.destLon !== null
      ) {
        const R = 3440.065;
        const hav = (la1, lo1, la2, lo2) => {
          const dLa = toRad(la2 - la1), dLo = toRad(lo2 - lo1);
          const s = Math.sin(dLa / 2) ** 2 + Math.cos(toRad(la1)) * Math.cos(toRad(la2)) * Math.sin(dLo / 2) ** 2;
          return 2 * R * Math.atan2(Math.sqrt(s), Math.sqrt(1 - s));
        };
        const totalNm = hav(route.origLat, route.origLon, route.destLat, route.destLon);
        const remNm = hav(a.lat, a.lon, route.destLat, route.destLon);
        if (totalNm > 5) {
          progress = Math.max(2, Math.min(99, Math.round(((totalNm - remNm) / totalNm) * 100)));
        }
        if (speed > 60) {
          etaMins = Math.max(1, Math.round((remNm / speed) * 60));
        }
      }

      return {
        id: a.hex || `${call}-${idx}`,
        call,
        flt: route?.flt || call,
        airline: route?.airline || a.ownOp || 'Commercial / Private',
        color: AIRLINE_COLORS[prefix] || '#f59e0b',
        orig: route?.orig || '---',
        origCity: route?.origCity || 'ORIGIN UNKNOWN',
        dest: route?.dest || '---',
        destCity: route?.destCity || 'DEST UNKNOWN',
        ac: a.desc || a.t || 'Aircraft',
        icao: (a.t || 'UNKN').toUpperCase(),
        reg: (a.r || a.hex || '---').toUpperCase(),
        x,
        y,
        heading,
        speed,
        alt,
        vs,
        onGround,
        squawk: a.squawk || '----',
        hex: (a.hex || '').toUpperCase(),
        category: a.category || '',
        mach: a.mach || null,
        ias: a.ias || null,
        tas: a.tas || null,
        autopilotAlt: a.nav_altitude_mcp || null,
        rssi: typeof a.rssi === 'number' ? a.rssi : null,
        owner: a.ownOp || route?.airline || '',
        progress,
        etaMins
      };
    })
  );

  return enriched;
}

const server = http.createServer(async (req, res) => {
  const reqUrl = new URL(req.url, `http://localhost:${PORT}`);

  if (reqUrl.pathname === '/api/flights') {
    const lat = parseFloat(reqUrl.searchParams.get('lat')) || 33.9416;
    const lon = parseFloat(reqUrl.searchParams.get('lon')) || -118.4085;
    const radius = Math.min(100, Math.max(5, parseFloat(reqUrl.searchParams.get('radius')) || 30));

    try {
      const flights = await fetchLiveFlights(lat, lon, radius);
      res.writeHead(200, {
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': '*'
      });
      res.end(JSON.stringify({ ok: true, count: flights.length, flights }));
    } catch (err) {
      res.writeHead(502, {
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': '*'
      });
      res.end(JSON.stringify({ ok: false, error: err.message }));
    }
    return;
  }

  if (reqUrl.pathname === '/' || reqUrl.pathname === '/index.html') {
    fs.readFile(INDEX_PATH, (err, content) => {
      if (err) {
        res.writeHead(500);
        res.end('Error loading index.html');
        return;
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(content);
    });
    return;
  }

  res.writeHead(404);
  res.end('Not found');
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`\n  ✈  Retro Flight Wall & ATC Radar running on port ${PORT}\n`);
});
