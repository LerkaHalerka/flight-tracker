const AIRLINE_COLORS = {
  DAL: '#e11d48', UAL: '#38bdf8', SWA: '#f59e0b', ASA: '#10b981',
  AAL: '#94a3b8', BAW: '#60a5fa', QFA: '#ef4444', JBU: '#0284c7',
  AFR: '#3b82f6', UAE: '#dc2626', DLH: '#eab308', ANA: '#2563eb',
  VIR: '#e11d48', EZY: '#f97316', SIA: '#facc15', QTR: '#be123c',
  JAL: '#ef4444', KLM: '#0ea5e9'
};

function latLonToNm(lat0, lon0, lat1, lon1) {
  const y = (lat1 - lat0) * 60.0;
  const x = (lon1 - lon0) * 60.0 * Math.cos((lat0 * Math.PI) / 180);
  return { x, y };
}

async function lookupRoute(callsign) {
  const clean = (callsign || '').trim().toUpperCase();
  if (!clean) return null;
  try {
    const res = await fetch(`https://api.adsbdb.com/v0/callsign/${encodeURIComponent(clean)}`, {
      headers: { 'User-Agent': 'FlightWallRetro/1.0' },
      signal: AbortSignal.timeout(3500)
    });
    if (!res.ok) return null;
    const json = await res.json();
    const fr = json?.response?.flightroute;
    if (!fr) return null;
    return {
      airline: fr.airline?.name || '',
      flt: fr.callsign_iata || clean,
      orig: fr.origin?.iata_code || fr.origin?.icao_code || '---',
      origCity: [fr.origin?.municipality, fr.origin?.country_iso_name].filter(Boolean).join(', ') || 'UNKNOWN',
      dest: fr.destination?.iata_code || fr.destination?.icao_code || '---',
      destCity: [fr.destination?.municipality, fr.destination?.country_iso_name].filter(Boolean).join(', ') || 'UNKNOWN'
    };
  } catch {
    return null;
  }
}

exports.handler = async (event) => {
  const params = event.queryStringParameters || {};
  const lat = parseFloat(params.lat) || 33.9416;
  const lon = parseFloat(params.lon) || -118.4085;
  const radius = Math.min(100, Math.max(5, parseFloat(params.radius) || 30));

  try {
    let res = await fetch(`https://api.airplanes.live/v2/point/${lat}/${lon}/${radius}`, {
      headers: { 'User-Agent': 'FlightWallRetro/1.0' },
      signal: AbortSignal.timeout(6000)
    }).catch(() => null);

    if (!res || !res.ok) {
      res = await fetch(`https://api.adsb.lol/v2/point/${lat}/${lon}/${radius}`, {
        headers: { 'User-Agent': 'FlightWallRetro/1.0' },
        signal: AbortSignal.timeout(6000)
      });
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();

    const withDist = (data.ac || [])
      .filter(a => typeof a.lat === 'number' && typeof a.lon === 'number')
      .slice(0, 40)
      .map(a => {
        const { x, y } = latLonToNm(lat, lon, a.lat, a.lon);
        return { a, x, y, dist: Math.hypot(x, y) };
      })
      .sort((p, q) => p.dist - q.dist);

    const flights = await Promise.all(
      withDist.map(async ({ a, x, y }, idx) => {
        const call = (a.flight || a.r || a.hex || 'UNKN').trim().toUpperCase();
        const prefix = call.replace(/[0-9]/g, '').slice(0, 3);
        const route = idx < 15 ? await lookupRoute(call) : null;
        return {
          id: a.hex || `${call}-${idx}`,
          call,
          flt: route?.flt || call,
          airline: route?.airline || a.ownOp || 'Live ADS-B',
          color: AIRLINE_COLORS[prefix] || '#f59e0b',
          orig: route?.orig || '---',
          origCity: route?.origCity || 'LIVE ADS-B',
          dest: route?.dest || '---',
          destCity: route?.destCity || 'AIRPLANES.LIVE',
          ac: a.desc || a.t || 'Aircraft',
          icao: (a.t || 'UNKN').toUpperCase(),
          reg: (a.r || a.hex || '---').toUpperCase(),
          x,
          y,
          heading: typeof a.track === 'number' ? Math.round(a.track) : 0,
          speed: typeof a.gs === 'number' ? Math.round(a.gs) : 0,
          alt: typeof a.alt_baro === 'number' ? Math.round(a.alt_baro) : 0,
          vs: typeof a.baro_rate === 'number' ? Math.round(a.baro_rate) : 0,
          squawk: a.squawk || '----',
          hex: (a.hex || '').toUpperCase(),
          category: a.category || '',
          mach: a.mach || null,
          ias: a.ias || null,
          tas: a.tas || null,
          autopilotAlt: a.nav_altitude_mcp || null,
          rssi: typeof a.rssi === 'number' ? a.rssi : null,
          owner: a.ownOp || route?.airline || '',
          progress: 50,
          etaMins: 0
        };
      })
    );

    return {
      statusCode: 200,
      headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' },
      body: JSON.stringify({ ok: true, count: flights.length, flights })
    };
  } catch (err) {
    return {
      statusCode: 502,
      headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' },
      body: JSON.stringify({ ok: false, error: err.message })
    };
  }
};
