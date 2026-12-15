// /api/mcp — read-only MCP server (streamable HTTP, stateless JSON) for claude.ai.
//
//   Connector URL:  https://<host>/api/mcp
//
// Exposes the Postgres activity data the dashboard already serves publicly:
// activity list, per-activity summary/splits/HR zones, and per-sample streams
// (HR, pace, cadence, power, ...). No GPS (that stays behind /api/locations), and
// nothing here writes. Hand-rolled JSON-RPC: initialize, tools/list, tools/call.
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

const HANDLERS = { list_activities: listActivities, get_activity: getActivity, get_activity_streams: getActivityStreams };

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
