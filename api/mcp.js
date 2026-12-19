// /api/mcp — read-only MCP server (streamable HTTP, stateless JSON) for claude.ai.
//
//   Connector URL:  https://<host>/api/mcp
//
// Exposes the Postgres data the dashboard already serves publicly: activities,
// per-activity detail/streams, Performance/Wellness metrics, Running Economy,
// best efforts and the latest AI report. Never GPS (/api/locations), body
// weight/blood pressure (/api/body) or journal/todos: those need auth and this
// endpoint has none. Nothing here writes. Hand-rolled JSON-RPC: initialize, tools/list, tools/call.
import { query } from './_lib/db.js';
import { readBody } from './_lib/http.js';

const SERVER_INFO = { name: 'git-sports-guntar', version: '1.0.0' };
const DEFAULT_PROTOCOL = '2025-03-26';
const DEFAULT_STREAM_METRICS = ['hr', 'pace', 'cadence', 'power', 'elev'];
const MAX_ROWS = 1500; // sync_activity_streams.py never stores more samples than this

const TOOLS = [
  {
    name: 'list_activities',
    description:
      'List Garmin activities, newest first. Filter by type (e.g. Run, TrailRun, Walk, Hike, Ride, WeightTraining) and date range. Returns id, date, type, name, distance, time, pace, HR, cadence, training effect.',
    inputSchema: {
      type: 'object',
      properties: {
        type: { type: 'string', description: 'Activity type, case-insensitive exact match. Omit for all.' },
        from: { type: 'string', description: 'Start date YYYY-MM-DD (inclusive).' },
        to: { type: 'string', description: 'End date YYYY-MM-DD (inclusive).' },
        limit: { type: 'integer', description: 'Max rows, 1-100. Default 20.' },
      },
    },
  },
  {
    name: 'get_activity',
    description:
      'Full detail for one activity: summary metrics, per-km splits, HR zone times, and the extra Garmin summary (power, respiration, temperature, training effect, stamina...). Also reports how many stream samples exist for get_activity_streams.',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string', description: 'Activity id from list_activities.' } },
      required: ['id'],
    },
  },
  {
    name: 'get_activity_streams',
    description:
      'Per-sample time series for one activity as CSV (t_s, dist_m, then one column per metric). Metrics: hr, pace (s/km, derived from speed), speed (m/s), gap (grade-adjusted speed), cadence, power, elev, stride, vosc, gct, vratio, resp, temp, plus any other stream the activity has. Use step_s or max_points to thin the output, and from_s/to_s to zoom into a time window.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Activity id from list_activities.' },
        metrics: {
          type: 'array',
          items: { type: 'string' },
          description: `Metrics to include. Default: ${DEFAULT_STREAM_METRICS.join(', ')}.`,
        },
        from_s: { type: 'number', description: 'Window start, seconds from activity start.' },
        to_s: { type: 'number', description: 'Window end, seconds from activity start.' },
        step_s: { type: 'number', description: 'Keep roughly one sample per this many seconds (e.g. 10).' },
        max_points: { type: 'integer', description: `Cap on rows, evenly thinned. Default 400, max ${MAX_ROWS}.` },
      },
      required: ['id'],
    },
  },
  {
    name: 'list_performance_metrics',
    description:
      'Catalog of the Garmin health/performance series on the Performance and Wellness pages (vo2max, endurance_score, hill_score, hrv, resting_hr, sleep_hours, body_battery_charged, training_readiness, acute_load, acwr, training_status, race_predictions, recovery_balance, steps, stress_weekly, ...): name, number of days, first/last date and latest value. Call this first to learn the metric names for get_performance_metrics.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'get_performance_metrics',
    description:
      'Daily time series for one or more performance metrics (names from list_performance_metrics), oldest first. Optionally restrict by date range; limit keeps the newest N days per metric. Set include_extra=true to also return the per-day JSON detail (e.g. race_predictions, personal_records, training_status_phrase, zone_efficiency, VO2max/endurance classification).',
    inputSchema: {
      type: 'object',
      properties: {
        metrics: { type: 'array', items: { type: 'string' }, description: 'Metric names, 1-12.' },
        from: { type: 'string', description: 'Start date YYYY-MM-DD (inclusive).' },
        to: { type: 'string', description: 'End date YYYY-MM-DD (inclusive).' },
        limit: { type: 'integer', description: 'Newest N days per metric, 1-400. Default 90.' },
        include_extra: { type: 'boolean', description: 'Include the per-day extra JSON. Default false.' },
      },
      required: ['metrics'],
    },
  },
  {
    name: 'get_performance_summary',
    description:
      'Snapshot like the Performance page header: latest value (and date) of every performance metric, plus the richer latest detail for race predictions, training status, lactate threshold, zone efficiency, and the latest Running Economy / aerobic decoupling.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'get_running_economy',
    description:
      'Per-run Running Economy rows (RE ml/kg/km, rolling RE, score, rating, efficiency index, cardiac cost, vertical ratio, cadence, ground contact, window HR/pace) joined with aerobic decoupling % and TRIMP, newest first. Only runs that pass the RE quality filters appear.',
    inputSchema: {
      type: 'object',
      properties: {
        from: { type: 'string', description: 'Start date YYYY-MM-DD (inclusive).' },
        to: { type: 'string', description: 'End date YYYY-MM-DD (inclusive).' },
        limit: { type: 'integer', description: 'Max rows, 1-200. Default 30.' },
      },
    },
  },
  {
    name: 'get_best_efforts',
    description:
      'Records page data: fastest time per distance (400m, half_mile, 1k, 1mile, 5k, 10k, 15k, 20k, half, 30k, marathon). Default returns the top-N leaderboard per distance; history=true returns every run\'s best per distance (oldest first) for progress charts.',
    inputSchema: {
      type: 'object',
      properties: {
        distance: { type: 'string', description: 'Only this distance key, e.g. 5k. Omit for all.' },
        top: { type: 'integer', description: 'Leaderboard size per distance, 1-25. Default 5.' },
        history: { type: 'boolean', description: 'Every run\'s best instead of a leaderboard. Default false.' },
      },
    },
  },
  {
    name: 'get_ai_insights',
    description:
      'Latest stored AI Coach / analysis report (the one shown on Analytics): generation time, model, kind, period and the structured insights.',
    inputSchema: {
      type: 'object',
      properties: {
        kind: { type: 'string', description: 'Report kind (e.g. coach). Omit for the newest of any kind.' },
      },
    },
  },
];

const ID_RE = /^\d{1,20}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function fmtPace(secPerKm) {
  if (!Number.isFinite(secPerKm)) return null;
  return `${Math.floor(secPerKm / 60)}:${String(Math.round(secPerKm % 60)).padStart(2, '0')}`;
}

function text(obj) {
  return { content: [{ type: 'text', text: typeof obj === 'string' ? obj : JSON.stringify(obj) }] };
}
function toolError(msg) {
  return { isError: true, content: [{ type: 'text', text: msg }] };
}

async function listActivities(args) {
  const where = [];
  const params = [];
  if (args.type) { params.push(String(args.type).toLowerCase()); where.push(`lower(type) = $${params.length}`); }
  if (args.from) {
    if (!DATE_RE.test(args.from)) return toolError('from must be YYYY-MM-DD');
    params.push(args.from); where.push(`date >= $${params.length}`);
  }
  if (args.to) {
    if (!DATE_RE.test(args.to)) return toolError('to must be YYYY-MM-DD');
    params.push(args.to); where.push(`date <= $${params.length}`);
  }
  const limit = Math.min(Math.max(parseInt(args.limit, 10) || 20, 1), 100);
  params.push(limit);
  const r = await query(
    `SELECT id, to_char(start_date_local, 'YYYY-MM-DD"T"HH24:MI:SS') AS start, type, name,
            round((distance_m/1000)::numeric, 2) AS km, round(moving_time_s) AS time_s,
            COALESCE(avg_pace_secs_per_km, CASE WHEN distance_m > 0 THEN round(moving_time_s / (distance_m/1000)) END) AS avg_pace_secs_per_km, avg_hr, max_hr, avg_cadence, elevation_gain_m,
            aerobic_te, anaerobic_te, vo2_max
       FROM activities
       ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
      ORDER BY start_date_local DESC
      LIMIT $${params.length}`,
    params
  );
  return text(
    r.rows.map((a) => ({ ...a, avg_pace: fmtPace(a.avg_pace_secs_per_km) }))
  );
}

async function getActivity(args) {
  if (!ID_RE.test(String(args.id || ''))) return toolError('id must be numeric');
  const id = String(args.id);
  const [act, splits, zones, st] = await Promise.all([
    query(`SELECT * FROM activities WHERE id = $1`, [id]),
    query(
      `SELECT split_num, distance_m, duration_s, pace_secs_per_km, avg_hr, max_hr, elevation_gain_m
         FROM activity_splits WHERE activity_id = $1 ORDER BY split_num`,
      [id]
    ),
    query(
      `SELECT zone, seconds, low_bpm, high_bpm FROM activity_hr_zones WHERE activity_id = $1 ORDER BY zone`,
      [id]
    ),
    query(
      `SELECT points, summary, power_zones, streams->'m' AS m FROM activity_streams WHERE activity_id = $1`,
      [id]
    ),
  ]);
  if (!act.rows.length) return toolError(`activity ${id} not found`);
  const s = st.rows[0];
  return text({
    activity: act.rows[0],
    splits: splits.rows.map((x) => ({ ...x, pace: fmtPace(x.pace_secs_per_km) })),
    hr_zones: zones.rows,
    garmin_summary: s ? s.summary : null,
    power_zones: s ? s.power_zones : null,
    streams: s ? { samples: s.points, metrics: Object.keys(s.m || {}) } : { samples: 0, metrics: [] },
  });
}

async function getActivityStreams(args) {
  if (!ID_RE.test(String(args.id || ''))) return toolError('id must be numeric');
  const r = await query(
    `SELECT type, date, points, streams FROM activity_streams WHERE activity_id = $1`,
    [String(args.id)]
  );
  if (!r.rows.length || !r.rows[0].points) return toolError('no stream samples stored for this activity');
  const { streams } = r.rows[0];
  const t = streams.t || [];
  const d = streams.d || [];
  const m = streams.m || {};

  const wanted = Array.isArray(args.metrics) && args.metrics.length ? args.metrics : DEFAULT_STREAM_METRICS;
  const cols = [];
  for (const name of wanted) {
    if (name === 'pace') {
      if (m.speed) cols.push({ name: 'pace_s_per_km', get: (i) => (m.speed[i] > 0.3 ? Math.round(1000 / m.speed[i]) : null) });
    } else if (m[name]) {
      cols.push({ name, get: (i) => m[name][i] });
    }
  }
  if (!cols.length) return toolError(`none of the requested metrics exist. Available: pace, ${Object.keys(m).join(', ')}`);

  const from = Number.isFinite(args.from_s) ? args.from_s : -Infinity;
  const to = Number.isFinite(args.to_s) ? args.to_s : Infinity;
  let idx = [];
  for (let i = 0; i < t.length; i++) if (t[i] >= from && t[i] <= to) idx.push(i);

  if (args.step_s > 0) {
    const kept = [];
    let next = -Infinity;
    for (const i of idx) if (t[i] >= next) { kept.push(i); next = t[i] + args.step_s; }
    idx = kept;
  }
  const cap = Math.min(Math.max(parseInt(args.max_points, 10) || 400, 1), MAX_ROWS);
  if (idx.length > cap) {
    const stride = idx.length / cap;
    idx = Array.from({ length: cap }, (_, k) => idx[Math.floor(k * stride)]);
  }

  const cell = (v) => (v == null ? '' : v);
  const lines = ['t_s,dist_m,' + cols.map((c) => c.name).join(',')];
  for (const i of idx) lines.push([cell(t[i]), cell(d[i]), ...cols.map((c) => cell(c.get(i)))].join(','));
  return text(`activity ${args.id} (${r.rows[0].type}), ${idx.length} of ${t.length} samples\n` + lines.join('\n'));
}

// ── Performance / wellness / records ─────────────────────────────────────────
// weight_kg is personal and only ever served to an authenticated caller on the
// dashboard; this endpoint has no auth, so it is never returned here.
const PRIVATE_METRICS = ['weight_kg'];
const RICH_LATEST = ['race_predictions', 'training_status_phrase', 'training_status', 'lactate_threshold_hr', 'zone_efficiency', 'acwr', 'chronic_load'];
const DIST_KEYS = ['400m', 'half_mile', '1k', '1mile', '5k', '10k', '15k', '20k', 'half', '30k', 'marathon'];

const iso = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : d);
const num = (v) => (v === null || v === undefined ? null : Number(v));

async function listPerformanceMetrics() {
  const r = await query(
    `SELECT metric, COUNT(*)::int AS days, MIN(date) AS first_date, MAX(date) AS last_date,
            (array_agg(value ORDER BY date DESC))[1] AS latest
       FROM performance_metrics WHERE metric <> ALL($1) GROUP BY metric ORDER BY metric`,
    [PRIVATE_METRICS]
  );
  return text(r.rows.map((x) => ({ metric: x.metric, days: x.days, first: iso(x.first_date), last: iso(x.last_date), latest: num(x.latest) })));
}

async function getPerformanceMetrics(args) {
  const names = Array.isArray(args.metrics) ? args.metrics.map(String).slice(0, 12) : [];
  if (!names.length) return toolError('metrics must be a non-empty array of metric names (see list_performance_metrics)');
  if (names.some((n) => PRIVATE_METRICS.includes(n))) return toolError('that metric is private and not available here');
  const params = [names, Math.min(Math.max(parseInt(args.limit, 10) || 90, 1), 400)];
  const where = [];
  if (args.from) { if (!DATE_RE.test(args.from)) return toolError('from must be YYYY-MM-DD'); params.push(args.from); where.push(`date >= $${params.length}`); }
  if (args.to) { if (!DATE_RE.test(args.to)) return toolError('to must be YYYY-MM-DD'); params.push(args.to); where.push(`date <= $${params.length}`); }
  const r = await query(
    `SELECT metric, date, value, extra FROM (
       SELECT metric, date, value, extra,
              ROW_NUMBER() OVER (PARTITION BY metric ORDER BY date DESC) AS rn
         FROM performance_metrics WHERE metric = ANY($1) ${where.length ? 'AND ' + where.join(' AND ') : ''}
     ) t WHERE rn <= $2 ORDER BY metric, date`,
    params
  );
  const out = {};
  for (const n of names) out[n] = [];
  for (const x of r.rows) {
    const row = { date: iso(x.date), value: num(x.value) };
    if (args.include_extra && x.extra) row.extra = x.extra;
    out[x.metric].push(row);
  }
  const missing = names.filter((n) => !out[n].length);
  return text(missing.length ? { series: out, no_data_for: missing } : { series: out });
}

async function getPerformanceSummary() {
  const [latest, re, der] = await Promise.all([
    query(
      `SELECT DISTINCT ON (metric) metric, date, value, extra FROM performance_metrics
        WHERE metric <> ALL($1) ORDER BY metric, date DESC`,
      [PRIVATE_METRICS]
    ),
    query(`SELECT * FROM running_economy ORDER BY date DESC, computed_at DESC LIMIT 1`),
    query(`SELECT date, decoupling_pct, trimp FROM activity_derived WHERE decoupling_pct IS NOT NULL ORDER BY date DESC LIMIT 1`),
  ]);
  const latest_values = {};
  const detail = {};
  for (const x of latest.rows) {
    latest_values[x.metric] = { date: iso(x.date), value: num(x.value) };
    if (RICH_LATEST.includes(x.metric) && x.extra) detail[x.metric] = { date: iso(x.date), value: num(x.value), extra: x.extra };
  }
  const r = re.rows[0];
  return text({
    latest_values,
    detail,
    running_economy_latest: r
      ? { date: iso(r.date), re_ml_kg_km: num(r.re_ml_kg_km), re_rolling: num(r.re_rolling), rating: r.rating, score: r.score, efficiency_index: num(r.efficiency_index), cardiac_cost: num(r.cardiac_cost), vertical_ratio: num(r.vertical_ratio) }
      : null,
    aerobic_decoupling_latest: der.rows[0] ? { date: iso(der.rows[0].date), decoupling_pct: num(der.rows[0].decoupling_pct), trimp: num(der.rows[0].trimp) } : null,
    note: 'Use get_performance_metrics for history; metric definitions: docs/performance-metrics.md in the repo.',
  });
}

async function getRunningEconomy(args) {
  const params = [];
  const where = [];
  if (args.from) { if (!DATE_RE.test(args.from)) return toolError('from must be YYYY-MM-DD'); params.push(args.from); where.push(`re.date >= $${params.length}`); }
  if (args.to) { if (!DATE_RE.test(args.to)) return toolError('to must be YYYY-MM-DD'); params.push(args.to); where.push(`re.date <= $${params.length}`); }
  params.push(Math.min(Math.max(parseInt(args.limit, 10) || 30, 1), 200));
  const r = await query(
    `SELECT re.*, d.decoupling_pct, d.trimp
       FROM running_economy re LEFT JOIN activity_derived d ON d.activity_id = re.activity_id
       ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
      ORDER BY re.date DESC, re.computed_at DESC LIMIT $${params.length}`,
    params
  );
  return text(r.rows.map((x) => ({
    activity_id: x.activity_id, date: iso(x.date),
    re_ml_kg_km: num(x.re_ml_kg_km), re_rolling: num(x.re_rolling), score: x.score, rating: x.rating,
    efficiency_index: num(x.efficiency_index), cardiac_cost: num(x.cardiac_cost), vertical_ratio: num(x.vertical_ratio),
    avg_cadence: x.avg_cadence, avg_ground_contact: x.avg_ground_contact,
    window_hr: num(x.window_hr), window_pace: fmtPace(num(x.window_pace_secs_per_km)),
    total_distance_m: num(x.total_distance_m), decoupling_pct: num(x.decoupling_pct), trimp: num(x.trimp),
  })));
}

async function getBestEfforts(args) {
  if (args.distance && !DIST_KEYS.includes(args.distance)) return toolError(`distance must be one of: ${DIST_KEYS.join(', ')}`);
  const dist = args.distance || null;
  const shape = (x) => ({
    distance: x.distance_key, activity_id: x.activity_id, date: iso(x.date), name: x.activity_name, type: x.activity_type,
    time_s: num(x.duration_s), pace: fmtPace(num(x.pace_secs_per_km)),
    ...(x.rank ? { rank: Number(x.rank) } : {}),
  });
  if (args.history) {
    const r = await query(
      `SELECT * FROM best_efforts WHERE ($1::text IS NULL OR distance_key = $1) ORDER BY distance_key, date, activity_id`,
      [dist]
    );
    return text(r.rows.map(shape));
  }
  const top = Math.min(Math.max(parseInt(args.top, 10) || 5, 1), 25);
  const r = await query(
    `SELECT * FROM (
       SELECT *, ROW_NUMBER() OVER (PARTITION BY distance_key ORDER BY duration_s ASC) AS rank
         FROM best_efforts WHERE ($2::text IS NULL OR distance_key = $2)
     ) t WHERE rank <= $1 ORDER BY distance_key, rank`,
    [top, dist]
  );
  return text(r.rows.map(shape));
}

async function getAiInsights(args) {
  const r = await query(
    `SELECT generated_at, model, kind, period_start, period_end, data_summary, insights
       FROM ai_insights WHERE ($1::text IS NULL OR kind = $1) ORDER BY generated_at DESC LIMIT 1`,
    [args.kind ? String(args.kind) : null]
  );
  if (!r.rows.length) return toolError('no AI report stored yet (they are generated on demand from the Analytics page)');
  const x = r.rows[0];
  return text({ generated_at: x.generated_at, model: x.model, kind: x.kind, period_start: iso(x.period_start), period_end: iso(x.period_end), data_summary: x.data_summary, insights: x.insights });
}

const HANDLERS = {
  list_activities: listActivities, get_activity: getActivity, get_activity_streams: getActivityStreams,
  list_performance_metrics: listPerformanceMetrics, get_performance_metrics: getPerformanceMetrics,
  get_performance_summary: getPerformanceSummary, get_running_economy: getRunningEconomy,
  get_best_efforts: getBestEfforts, get_ai_insights: getAiInsights,
};

async function handleRpc(msg) {
  const { id, method, params } = msg || {};
  const isNotification = id === undefined || id === null;
  try {
    switch (method) {
      case 'initialize':
        return {
          jsonrpc: '2.0', id,
          result: {
            protocolVersion: (params && params.protocolVersion) || DEFAULT_PROTOCOL,
            capabilities: { tools: {} },
            serverInfo: SERVER_INFO,
          },
        };
      case 'ping':
        return { jsonrpc: '2.0', id, result: {} };
      case 'tools/list':
        return { jsonrpc: '2.0', id, result: { tools: TOOLS } };
      case 'tools/call': {
        const fn = HANDLERS[params && params.name];
        if (!fn) return { jsonrpc: '2.0', id, error: { code: -32602, message: 'unknown tool' } };
        try {
          return { jsonrpc: '2.0', id, result: await fn((params && params.arguments) || {}) };
        } catch (err) {
          return { jsonrpc: '2.0', id, result: toolError(`server error: ${(err && err.message) || err}`) };
        }
      }
      default:
        if (isNotification) return null; // e.g. notifications/initialized
        return { jsonrpc: '2.0', id, error: { code: -32601, message: `method not found: ${method}` } };
    }
  } catch (err) {
    return isNotification ? null : { jsonrpc: '2.0', id, error: { code: -32603, message: String((err && err.message) || err) } };
  }
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, Mcp-Session-Id, MCP-Protocol-Version');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  if (req.method === 'OPTIONS') { res.status(204).end(); return; }
  // Stateless server: no SSE stream to offer, so GET is not allowed.
  if (req.method !== 'POST') { res.status(405).setHeader('Allow', 'POST'); res.end(); return; }

  const body = await readBody(req);
  const batch = Array.isArray(body);
  const out = (await Promise.all((batch ? body : [body]).map(handleRpc))).filter(Boolean);

  if (!out.length) { res.status(202).end(); return; }
  res.status(200).setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(batch ? out : out[0]));
}
