const AIRLINE_COLORS = {
  DAL: '#e11d48', UAL: '#38bdf8', SWA: '#f59e0b', ASA: '#10b981',
  AAL: '#94a3b8', BAW: '#60a5fa', QFA: '#ef4444', JBU: '#0284c7',
  AFR: '#3b82f6', UAE: '#dc2626', DLH: '#eab308', ANA: '#2563eb',
  VIR: '#e11d48', EZY: '#f97316', SIA: '#facc15', QTR: '#be123c',
  JAL: '#ef4444', KLM: '#0ea5e9', ACA: '#ef4444', WJA: '#14b8a6',
  POE: '#38bdf8', TSC: '#3b82f6', JZA: '#ef4444'
};

const AIRLINE_NAMES = {
  ACA: 'Air Canada', ROU: 'Air Canada Rouge', JZA: 'Jazz Aviation',
  WJA: 'WestJet', WEN: 'WestJet Encore', POE: 'Porter Airlines',
  TSC: 'Air Transat', FLE: 'Flair Airlines', PAL: 'PAL Airlines',
  DAL: 'Delta Air Lines', UAL: 'United Airlines', AAL: 'American Airlines',
  SWA: 'Southwest Airlines', ASA: 'Alaska Airlines', JBU: 'JetBlue',
  NKS: 'Spirit Airlines', FFT: 'Frontier Airlines', HAL: 'Hawaiian Airlines',
  SKW: 'SkyWest Airlines', ENY: 'Envoy Air', RPA: 'Republic Airways',
  EDV: 'Endeavor Air', QXE: 'Horizon Air', ASH: 'Mesa Airlines',
  FDX: 'FedEx Express', UPS: 'UPS Airlines', GTI: 'Atlas Air',
  BAW: 'British Airways', VIR: 'Virgin Atlantic', AFR: 'Air France',
  KLM: 'KLM', DLH: 'Lufthansa', SWR: 'SWISS', SAS: 'SAS',
  IBE: 'Iberia', EIN: 'Aer Lingus', EZY: 'easyJet', RYR: 'Ryanair',
  ANA: 'ANA', JAL: 'Japan Airlines', CPA: 'Cathay Pacific',
  SIA: 'Singapore Airlines', KAL: 'Korean Air', AAR: 'Asiana Airlines',
  EVA: 'EVA Air', CAL: 'China Airlines', QFA: 'Qantas', ANZ: 'Air New Zealand',
  UAE: 'Emirates', QTR: 'Qatar Airways', ETD: 'Etihad Airways',
  AMX: 'Aeroméxico', VOI: 'Volaris', VIV: 'VivaAerobus'
};

function latLonToNm(lat0, lon0, lat1, lon1) {
  const y = (lat1 - lat0) * 60.0;
  const x = (lon1 - lon0) * 60.0 * Math.cos((lat0 * Math.PI) / 180);
  return { x, y };
}

function haversineNm(lat1, lon1, lat2, lon2) {
  const R = 3440.065;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function bearingDeg(lat1, lon1, lat2, lon2) {
  const toRad = (d) => (d * Math.PI) / 180;
  const y = Math.sin(toRad(lon2 - lon1)) * Math.cos(toRad(lat2));
  const x =
    Math.cos(toRad(lat1)) * Math.sin(toRad(lat2)) -
    Math.sin(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.cos(toRad(lon2 - lon1));
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

function isRoutePlausible(route, lat, lon, alt, speed, heading, onGround) {
  if (!route || route.orig === '---' || route.dest === '---') return false;
  if (route.origLat == null || route.origLon == null || route.destLat == null || route.destLon == null) return false;
  if (typeof lat !== 'number' || typeof lon !== 'number') return false;

  const R = 3440.065;
  const toRad = (d) => (d * Math.PI) / 180;
  const totalNm = haversineNm(route.origLat, route.origLon, route.destLat, route.destLon);
  const dOrig = haversineNm(route.origLat, route.origLon, lat, lon);
  const dDest = haversineNm(lat, lon, route.destLat, route.destLon);

  if (totalNm < 5) return dOrig < 60;

  const detourNm = dOrig + dDest - totalNm;
  const maxDetour = Math.max(80, Math.min(250, totalNm * 0.25));
  if (detourNm > maxDetour) return false;
  if (dOrig > totalNm + 80 || dDest > totalNm + 80) return false;

  const d13 = dOrig / R;
  const brg13 = toRad(bearingDeg(route.origLat, route.origLon, lat, lon));
  const brg12 = toRad(bearingDeg(route.origLat, route.origLon, route.destLat, route.destLon));
  const xtdNm = Math.abs(Math.asin(Math.sin(d13) * Math.sin(brg13 - brg12)) * R);
  const maxXtd = Math.max(60, Math.min(220, totalNm * 0.15));
  if (xtdNm > maxXtd) return false;

  if ((onGround || alt < 1000) && dOrig > 25 && dDest > 25) return false;
  if (alt > 0 && alt < 12000 && dOrig > 90 && dDest > 90) return false;

  if (!onGround && speed >= 100 && typeof heading === 'number' && dOrig > 35 && dDest > 35) {
    const brgToDest = bearingDeg(lat, lon, route.destLat, route.destLon);
    const diff = Math.abs(((heading - brgToDest + 540) % 360) - 180);
    if (diff > 95) return false;
  }

  return true;
}

const routeCache = new Map();
const ROUTE_CACHE_TTL_MS = 30 * 60 * 1000;

async function lookupRoute(callsign) {
  const clean = (callsign || '').trim().toUpperCase();
  if (!clean) return null;
  const cached = routeCache.get(clean);
  if (cached && Date.now() - cached.ts < ROUTE_CACHE_TTL_MS) return cached.data;
  try {
    const res = await fetch(`https://api.adsbdb.com/v0/callsign/${encodeURIComponent(clean)}`, {
      headers: { 'User-Agent': 'FlightWallRetro/1.0' },
      signal: AbortSignal.timeout(3500)
    });
    if (res.status === 404) {
      routeCache.set(clean, { ts: Date.now(), data: null });
      return null;
    }
    if (!res.ok) return null;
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

const faRouteCache = new Map();
const FA_CACHE_TTL_MS = 45 * 60 * 1000;

async function lookupFlightAwareRoute(callsign, apiKey) {
  const clean = (callsign || '').trim().toUpperCase();
  if (!apiKey || !clean || clean.length < 3 || clean === 'UNKN') return null;

  const cached = faRouteCache.get(clean);
  if (cached && Date.now() - cached.ts < FA_CACHE_TTL_MS) return cached.data;

  try {
    const res = await fetch(`https://aeroapi.flightaware.com/aeroapi/flights/${encodeURIComponent(clean)}?max_pages=1`, {
      headers: {
        'x-apikey': apiKey,
        'Accept': 'application/json',
        'User-Agent': 'FlightWallRetro/1.0'
      },
      signal: AbortSignal.timeout(4000)
    });
    if (res.status === 404) {
      faRouteCache.set(clean, { ts: Date.now(), data: null });
      return null;
    }
    if (!res.ok) return null;
    const json = await res.json();
    const list = Array.isArray(json?.flights) ? json.flights : [];
    if (!list.length) {
      faRouteCache.set(clean, { ts: Date.now(), data: null });
      return null;
    }
    const fl =
      list.find(f => /en\s*route|airborne/i.test(f.status || '')) ||
      list.find(f => f.actual_off && !f.actual_in) ||
      list[0];
    if (!fl || (!fl.origin && !fl.destination)) {
      faRouteCache.set(clean, { ts: Date.now(), data: null });
      return null;
    }
    const data = {
      airline: fl.operator || '',
      flt: fl.ident_iata || clean,
      orig: fl.origin?.code_iata || fl.origin?.code_icao || '---',
      origCity: fl.origin?.city || fl.origin?.name || 'UNKNOWN',
      origLat: null,
      origLon: null,
      dest: fl.destination?.code_iata || fl.destination?.code_icao || '---',
      destCity: fl.destination?.city || fl.destination?.name || 'UNKNOWN',
      destLat: null,
      destLon: null,
      progress: typeof fl.progress_percent === 'number' ? Math.max(2, Math.min(99, Math.round(fl.progress_percent))) : null
    };
    faRouteCache.set(clean, { ts: Date.now(), data });
    return data;
  } catch {
    return null;
  }
}

async function fetchUpstreamJson(url) {
  const res = await fetch(url, {
    headers: { 'User-Agent': 'FlightWallRetro/1.0' },
    signal: AbortSignal.timeout(4000)
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  if (!data || !Array.isArray(data.ac)) throw new Error('Invalid ADS-B payload');
  return data;
}

async function lookupRoutesetBatch(planes) {
  const map = new Map();
  if (!planes.length) return map;
  try {
    const res = await fetch('https://api.adsb.lol/api/0/routeset', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'User-Agent': 'FlightWallRetro/1.0' },
      body: JSON.stringify({ planes: planes.slice(0, 60) }),
      signal: AbortSignal.timeout(3000)
    });
    if (!res.ok) return map;
    const text = await res.text();
    if (!text) return map;
    const rows = JSON.parse(text);
    if (!Array.isArray(rows)) return map;
    for (const r of rows) {
      const cs = (r.callsign || '').trim().toUpperCase();
      const aps = Array.isArray(r._airports) ? r._airports : [];
      if (!cs || aps.length === 0) continue;
      const origAp = aps[0];
      const destAp = aps.length > 1 ? aps[aps.length - 1] : null;
      map.set(cs, {
        airline: r.airline_code || '',
        flt: cs,
        orig: origAp?.iata || origAp?.icao || '---',
        origCity: [origAp?.location, origAp?.countryiso2].filter(Boolean).join(', ') || origAp?.name || 'UNKNOWN',
        origLat: typeof origAp?.lat === 'number' ? origAp.lat : null,
        origLon: typeof origAp?.lon === 'number' ? origAp.lon : null,
        dest: destAp?.iata || destAp?.icao || '---',
        destCity: destAp ? ([destAp.location, destAp.countryiso2].filter(Boolean).join(', ') || destAp.name || 'UNKNOWN') : 'UNKNOWN',
        destLat: typeof destAp?.lat === 'number' ? destAp.lat : null,
        destLon: typeof destAp?.lon === 'number' ? destAp.lon : null
      });
    }
  } catch {}
  return map;
}

const CORS_HEADERS = {
  'Content-Type': 'application/json',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS'
};

export async function onRequest(context) {
  if (context.request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  const url = new URL(context.request.url);
  const lat = parseFloat(url.searchParams.get('lat')) || 33.9416;
  const lon = parseFloat(url.searchParams.get('lon')) || -118.4085;
  const radius = Math.min(100, Math.max(5, parseFloat(url.searchParams.get('radius')) || 30));
  const faApiKey = context.env?.FLIGHTAWARE_API_KEY || '';

  try {
    const data = await Promise.any([
      fetchUpstreamJson(`https://api.adsb.lol/v2/point/${lat}/${lon}/${radius}`),
      fetchUpstreamJson(`https://api.airplanes.live/v2/point/${lat}/${lon}/${radius}`),
      fetchUpstreamJson(`https://api.adsb.fi/v2/lat/${lat}/lon/${lon}/dist/${radius}`)
    ]);

    const withDist = (data.ac || [])
      .filter(a => typeof a.lat === 'number' && typeof a.lon === 'number')
      .map(a => {
        const { x, y } = latLonToNm(lat, lon, a.lat, a.lon);
        return { a, x, y, dist: Math.hypot(x, y) };
      })
      .sort((p, q) => p.dist - q.dist)
      .slice(0, 100);

    const routesetPlanes = withDist
      .map(({ a }) => ({ callsign: (a.flight || '').trim().toUpperCase(), lat: a.lat, lng: a.lon }))
      .filter(p => p.callsign && p.callsign.length >= 3);

    const commercialCalls = Array.from(new Set(
      withDist
        .slice()
        .sort((p, q) => {
          const pAir = p.a.alt_baro !== 'ground' ? 0 : 1;
          const qAir = q.a.alt_baro !== 'ground' ? 0 : 1;
          return pAir - qAir || p.dist - q.dist;
        })
        .map(({ a }) => (a.flight || '').trim().toUpperCase())
        .filter(c => /^[A-Z]{3}\d+/.test(c))
    )).slice(0, 20);

    const [routesetMap, adsbdbEntries] = await Promise.all([
      lookupRoutesetBatch(routesetPlanes),
      Promise.all(commercialCalls.map(async (call) => [call, await lookupRoute(call)]))
    ]);
    const adsbdbMap = new Map(adsbdbEntries);

    const prelimRoutes = withDist.map(({ a }) => {
      const call = (a.flight || a.r || a.hex || 'UNKN').trim().toUpperCase();
      const dbRaw = adsbdbMap.get(call) || null;
      const rsRaw = routesetMap.get(call) || null;
      const onGround = a.alt_baro === 'ground';
      const alt = onGround ? 0 : (typeof a.alt_baro === 'number' ? Math.round(a.alt_baro) : (typeof a.alt_geom === 'number' ? Math.round(a.alt_geom) : 0));
      const speed = typeof a.gs === 'number' ? Math.round(a.gs) : (typeof a.tas === 'number' ? Math.round(a.tas) : (typeof a.ias === 'number' ? Math.round(a.ias) : 0));
      const heading = typeof a.track === 'number' ? Math.round(a.track) : (typeof a.true_heading === 'number' ? Math.round(a.true_heading) : (typeof a.mag_heading === 'number' ? Math.round(a.mag_heading) : 0));
      const rsValid = isRoutePlausible(rsRaw, a.lat, a.lon, alt, speed, heading, onGround) ? rsRaw : null;
      const dbValid = isRoutePlausible(dbRaw, a.lat, a.lon, alt, speed, heading, onGround) ? dbRaw : null;
      return { call, onGround, dbRaw, rsRaw, validRoute: rsValid || dbValid };
    });

    const faResults = new Map();
    if (faApiKey) {
      const needFa = Array.from(new Set(
        prelimRoutes
          .filter(p => !p.validRoute && /^[A-Z]{3}\d+/.test(p.call))
          .sort((a, b) => (a.onGround ? 1 : 0) - (b.onGround ? 1 : 0))
          .map(p => p.call)
      )).slice(0, 12);
      await Promise.all(needFa.map(async (call) => {
        const fa = await lookupFlightAwareRoute(call, faApiKey);
        if (fa) faResults.set(call, fa);
      }));
    }

    const flights = withDist.map(({ a, x, y }, idx) => {
      const { call, dbRaw, rsRaw } = prelimRoutes[idx];
      const prefix = call.replace(/[0-9]/g, '').slice(0, 3);
      const faRoute = faResults.get(call) || null;
      const validRoute = prelimRoutes[idx].validRoute || faRoute;

      const onGround = a.alt_baro === 'ground';
      const alt = onGround ? 0 : (typeof a.alt_baro === 'number' ? Math.round(a.alt_baro) : (typeof a.alt_geom === 'number' ? Math.round(a.alt_geom) : 0));
      const speed = typeof a.gs === 'number' ? Math.round(a.gs) : (typeof a.tas === 'number' ? Math.round(a.tas) : (typeof a.ias === 'number' ? Math.round(a.ias) : 0));
      const heading = typeof a.track === 'number' ? Math.round(a.track) : (typeof a.true_heading === 'number' ? Math.round(a.true_heading) : (typeof a.mag_heading === 'number' ? Math.round(a.mag_heading) : 0));
      const vs = typeof a.baro_rate === 'number' ? Math.round(a.baro_rate) : (typeof a.geom_rate === 'number' ? Math.round(a.geom_rate) : 0);

      const route = {
        airline: (validRoute?.airline && !/^[A-Z]{3}$/.test(validRoute.airline)) ? validRoute.airline : (dbRaw?.airline || rsRaw?.airline || a.ownOp || AIRLINE_NAMES[prefix] || 'Live ADS-B'),
        flt: validRoute?.flt || dbRaw?.flt || rsRaw?.flt || call,
        orig: validRoute?.orig || '---',
        origCity: validRoute?.origCity || 'ROUTE UNKNOWN',
        origLat: validRoute?.origLat ?? null,
        origLon: validRoute?.origLon ?? null,
        dest: validRoute?.dest || '---',
        destCity: validRoute?.destCity || 'LIVE ADS-B',
        destLat: validRoute?.destLat ?? null,
        destLon: validRoute?.destLon ?? null
      };

      let progress = typeof validRoute?.progress === 'number' ? validRoute.progress : 50;
      let etaMins = 0;
      if (
        route.origLat !== null && route.origLon !== null &&
        route.destLat !== null && route.destLon !== null
      ) {
        const totalNm = haversineNm(route.origLat, route.origLon, route.destLat, route.destLon);
        const remNm = haversineNm(a.lat, a.lon, route.destLat, route.destLon);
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
        flt: route.flt,
        airline: route.airline,
        color: AIRLINE_COLORS[prefix] || '#f59e0b',
        orig: route.orig,
        origCity: route.origCity,
        dest: route.dest,
        destCity: route.destCity,
        ac: a.desc || a.t || 'Aircraft',
        icao: (a.t || 'UNKN').toUpperCase(),
        reg: (a.r || a.hex || '---').toUpperCase(),
        lat: a.lat,
        lon: a.lon,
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
        owner: a.ownOp || route.airline || '',
        progress,
        etaMins,
        routeChecked: true
      };
    });

    return new Response(
      JSON.stringify({ ok: true, faEnabled: Boolean(faApiKey), count: flights.length, flights }),
      { status: 200, headers: CORS_HEADERS }
    );
  } catch (err) {
    return new Response(
      JSON.stringify({ ok: false, error: err.message }),
      { status: 502, headers: CORS_HEADERS }
    );
  }
}
