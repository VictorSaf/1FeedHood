import { FastifyInstance } from 'fastify';
import { Pool } from 'pg';
import type { ClientBase } from 'pg';

export async function registerAdminRoutes(app: FastifyInstance, pool: Pool) {
  // --- Real-time status support (SSE + LISTEN/NOTIFY) ---
  type SourceStatus = {
    id: number; name: string; domain: string | null;
    last_tested_at: string | null; last_ok_at: string | null; last_error: string | null;
    last_latency_ms: number | null; last_text_len: number | null; last_created_at: string | null;
    fail_streak: number;
    status: 'ok'|'stale'|'failing'|'untested';
  };

  async function computeStatuses(client?: ClientBase): Promise<SourceStatus[]> {
    const c = client || pool;
    const sql = `
      WITH lt AS (
        SELECT DISTINCT ON (source_id)
          source_id,
          ok AS last_ok,
          text_len AS last_text_len,
          latency_ms AS last_latency_ms,
          error AS last_error,
          created_at AS last_created_at
        FROM source_tests
        ORDER BY source_id, created_at DESC
      ),
      last_ok AS (
        SELECT source_id, MAX(created_at) AS last_ok_at
        FROM source_tests WHERE ok = true GROUP BY source_id
      ),
      fail_counts AS (
        SELECT st.source_id, COUNT(*) AS fail_since_last_ok
        FROM source_tests st
        LEFT JOIN last_ok lo ON lo.source_id = st.source_id
        WHERE (lo.last_ok_at IS NULL OR st.created_at > lo.last_ok_at)
          AND (st.ok = false OR COALESCE(st.text_len,0) = 0)
        GROUP BY st.source_id
      )
      SELECT s.id, s.name, s.domain,
             s.last_tested_at,
             lt.last_text_len, lt.last_latency_ms, lt.last_error, lt.last_created_at,
             lo.last_ok_at,
             COALESCE(fc.fail_since_last_ok, 0) AS fail_streak,
             (CASE WHEN lt.last_created_at IS NULL THEN NULL ELSE (lt.last_created_at <= NOW() - INTERVAL '24 hours') END) AS older_than_24h,
             (CASE WHEN lo.last_ok_at IS NULL THEN NULL ELSE (lo.last_ok_at <= NOW() - INTERVAL '7 days') END) AS ok_older_than_7d,
             (CASE WHEN lt.last_ok IS NULL THEN NULL ELSE lt.last_ok END) AS last_ok
      FROM sources s
      LEFT JOIN lt ON lt.source_id = s.id
      LEFT JOIN last_ok lo ON lo.source_id = s.id
      LEFT JOIN fail_counts fc ON fc.source_id = s.id
      ORDER BY s.id DESC`;
    const { rows } = await (c as any).query(sql);
    const out: SourceStatus[] = rows.map((r: any) => {
      const lastCreated = r.last_created_at ? new Date(r.last_created_at).getTime() : null;
      const lastOkAt = r.last_ok_at ? new Date(r.last_ok_at).getTime() : null;
      // derive status
      let status: SourceStatus['status'] = 'untested';
      if (!lastCreated && !lastOkAt) status = 'untested';
      else if (r.last_ok && r.last_text_len > 0 && r.older_than_24h === false) status = 'ok';
      else if (lastOkAt && r.ok_older_than_7d === true) status = 'stale';
      else if (!lastOkAt || r.fail_streak >= 3 || (r.last_text_len ?? 0) === 0 || r.last_ok === false) status = 'failing';
      else status = 'stale';
      return {
        id: r.id, name: r.name, domain: r.domain,
        last_tested_at: r.last_tested_at, last_ok_at: r.last_ok_at,
        last_error: r.last_error, last_latency_ms: r.last_latency_ms,
        last_text_len: r.last_text_len, last_created_at: r.last_created_at,
        fail_streak: Number(r.fail_streak)||0,
        status
      } as SourceStatus;
    });
    return out;
  }

  async function computeStatusFor(id: number): Promise<SourceStatus | null> {
    const list = await computeStatuses();
    return list.find(s => s.id === id) || null;
  }

  const ADMIN_TOKEN = process.env.ADMIN_TOKEN || '';
  const FASTAPI_URL = process.env.FASTAPI_URL || 'http://fastapi:8000';
  const sseClients = new Set<import('http').ServerResponse>();
  let listenClient: import('pg').PoolClient | null = null;
  let heartbeat: NodeJS.Timeout | null = null;

  async function ensurePgListen() {
    if (listenClient) return;
    try {
      const c = await pool.connect();
      await c.query("LISTEN source_tests_new");
      c.on('notification', async (msg: any) => {
        try {
          const payload = msg.payload ? JSON.parse(msg.payload) : null;
          const sid = payload?.source_id as number | undefined;
          if (!sid) return;
          const status = await computeStatusFor(sid);
          if (!status) return;
          const data = `event: source_status\ndata: ${JSON.stringify(status)}\n\n`;
          for (const res of sseClients) {
            res.write(data);
          }
        } catch {}
      });
      listenClient = c;
    } catch (e) {
      app.log.error({ err: e }, 'LISTEN setup failed; SSE will still serve snapshot-only');
    }
  }
  const { parse } = await import('csv-parse/sync');
  // Simple token auth for all /admin routes
  app.addHook('onRequest', async (req, reply) => {
    if (req.url.startsWith('/admin')) {
      const token = (req.headers['x-admin-token'] as string) || (req.headers['authorization'] as string)?.replace(/^Bearer\s+/i,'');
      if (!ADMIN_TOKEN || !token || token !== ADMIN_TOKEN) {
        reply.code(401).send({ error: 'Unauthorized' });
      }
    }
  });
  // Sources CRUD
  app.get('/admin/sources', async () => {
    const { rows } = await pool.query('SELECT * FROM sources ORDER BY id DESC');
    return rows;
  });
  app.post('/admin/sources', async (req, reply) => {
    const b: any = req.body;
    const { rows } = await pool.query(
      `INSERT INTO sources(name, domain, rss_url, enabled, fetch_interval_minutes, extractor, js_enabled, language_pref, category_pref, notes, mode, keywords)
       VALUES($1,$2,$3,COALESCE($4,true),COALESCE($5,60),COALESCE($6,'trafilatura'),COALESCE($7,false),$8,$9,$10,COALESCE($11,'rss'),$12) RETURNING *`,
      [b.name, b.domain, b.rss_url, b.enabled, b.fetch_interval_minutes, b.extractor, b.js_enabled, b.language_pref, b.category_pref, b.notes, b.mode, b.keywords]
    );
    reply.code(201).send(rows[0]);
  });
  app.put('/admin/sources/:id', async (req, reply) => {
    const { id } = req.params as any; const b: any = req.body;
    const { rows } = await pool.query(
      `UPDATE sources SET name=$2, domain=$3, rss_url=$4, enabled=$5, fetch_interval_minutes=$6, extractor=$7, js_enabled=$8, language_pref=$9, category_pref=$10, notes=$11, mode=COALESCE($12,'rss'), keywords=$13 WHERE id=$1 RETURNING *` ,
      [id, b.name, b.domain, b.rss_url, b.enabled, b.fetch_interval_minutes, b.extractor, b.js_enabled, b.language_pref, b.category_pref, b.notes, b.mode, b.keywords]
    );
    if (!rows.length) return reply.code(404).send({error:'Not found'});
    reply.send(rows[0]);
  });
  app.delete('/admin/sources/:id', async (req, reply) => {
    const { id } = req.params as any;
    await pool.query('DELETE FROM sources WHERE id=$1', [id]);
    reply.code(204).send();
  });

  // Status snapshot for all sources
  app.get('/admin/sources/status', async (_req, reply) => {
    const rows = await computeStatuses();
    reply.send(rows);
  });

  // SSE stream for live source status
  app.get('/admin/sources/events', async (req, reply) => {
    const q = req.query as any;
    const token = (q?.token as string) || (req.headers['x-admin-token'] as string) || (req.headers['authorization'] as string)?.replace(/^Bearer\s+/i,'');
    if (!ADMIN_TOKEN || !token || token !== ADMIN_TOKEN) {
      return reply.code(401).send({ error: 'Unauthorized' });
    }
    reply.raw.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no'
    });
    sseClients.add(reply.raw);
    // initial snapshot
    try {
      const snapshot = await computeStatuses();
      reply.raw.write(`event: snapshot\n` + `data: ${JSON.stringify(snapshot)}\n\n`);
    } catch (e) {
      // ignore
    }
    // heartbeat
    if (!heartbeat) {
      heartbeat = setInterval(() => {
        for (const res of sseClients) {
          res.write(`: ping\n\n`);
        }
      }, 30000);
    }
    // ensure LISTEN is active
    ensurePgListen();

    req.raw.on('close', () => {
      sseClients.delete(reply.raw);
      if (!sseClients.size && heartbeat) { clearInterval(heartbeat); heartbeat = null; }
    });
  });

  // Batch test all enabled sources (low concurrency)
  app.post('/admin/sources/test-all', async (req, reply) => {
    const q = await pool.query("SELECT id FROM sources WHERE enabled=true ORDER BY id DESC");
    const ids: number[] = q.rows.map((r:any)=> r.id);
    const concurrency = 3;
    let i = 0; let completed = 0; const results: any[] = [];
    async function worker() {
      while (i < ids.length) {
        const id = ids[i++];
        try {
          const res = await app.inject({ method: 'POST', url: `/admin/sources/${id}/test`, headers: { 'X-Admin-Token': ADMIN_TOKEN } });
          results.push({ id, ok: res.statusCode < 500 });
        } catch (e:any) {
          results.push({ id, ok: false, error: e?.message });
        } finally { completed++; }
      }
    }
    const workers = Array.from({ length: Math.min(concurrency, ids.length) }, ()=> worker());
    await Promise.all(workers);
    reply.send({ count: ids.length, completed, results });
  });

  // Run source now (delegates to FastAPI)
  app.post('/admin/sources/:id/run', async (req, reply) => {
    const { id } = req.params as any;
    const res = await fetch(`${FASTAPI_URL}/ingest/source/${id}`, { method: 'POST' });
    if (!res.ok) return reply.code(502).send({ error: 'FastAPI error' });
    reply.send({ status: 'queued' });
  });

  // Ollama health and models
  app.get('/admin/ollama/health', async (req, reply) => {
    const host = process.env.OLLAMA_HOST || 'http://host.docker.internal:11434';
    try {
      const res = await fetch(`${host}/api/tags`);
      if (!res.ok) throw new Error('bad status');
      const data: any = await res.json();
      reply.send({ ok: true, count: Array.isArray(data?.models) ? data.models.length : 0 });
    } catch (e: any) {
      reply.send({ ok: false, error: e?.message || 'unreachable' });
    }
  });
  app.get('/admin/ollama/models', async (req, reply) => {
    const host = process.env.OLLAMA_HOST || 'http://host.docker.internal:11434';
    try {
      const res = await fetch(`${host}/api/tags`);
      if (!res.ok) throw new Error('bad status');
      const data: any = await res.json();
      const list = Array.isArray(data?.models) ? data.models.map((m: any)=> ({
        name: m.name,
        size: m.size || m.size_bytes || null,
        modified: m.modified_at || null,
      })).filter((m:any)=> !!m.name) : [];
      reply.send(list);
    } catch (e: any) {
      reply.send([]);
    }
  });

  // Scraping assistant: recommended libraries and RSS feeds
  app.get('/admin/scraping/libs', async (req, reply) => {
    // Ask FastAPI about capabilities
    const FASTAPI_URL = process.env.FASTAPI_URL || 'http://fastapi:8000';
    let caps: any = {};
    try{ const r = await fetch(`${FASTAPI_URL}/scrape/capabilities`); caps = await r.json(); } catch {}
    const libs = [
      { key:'feedparser', name:'feedparser', purpose:'RSS/Atom parsing', pros:'Robust feed parsing', cons:'Feeds only', installed: !!caps.feedparser },
      { key:'trafilatura', name:'trafilatura', purpose:'Article text extraction', pros:'High-quality boilerplate removal', cons:'Best on static pages', installed: !!caps.trafilatura },
      { key:'newspaper3k', name:'newspaper3k', purpose:'Article extraction', pros:'Good fallback extractor', cons:'Heavier; sometimes outdated', installed: !!caps.newspaper3k },
      { key:'playwright', name:'playwright', purpose:'Headless browser for JS sites', pros:'Works for dynamic pages', cons:'Heavy; slower', installed: !!caps.playwright },
    ];
    reply.send(libs);
  });

  app.get('/admin/scraping/rss', async (req, reply) => {
    // Curated examples (you can expand/edit in the UI)
    const feeds = [
      { name:'Reuters Business', url:'https://feeds.reuters.com/reuters/businessNews', domain:'reuters.com', category:'macro' },
      { name:'Reuters Markets', url:'https://feeds.reuters.com/reuters/marketsNews', domain:'reuters.com', category:'markets' },
      { name:'CNBC Top News', url:'https://www.cnbc.com/id/100003114/device/rss/rss.html', domain:'cnbc.com', category:'markets' },
      { name:'Investing.com News', url:'https://www.investing.com/rss/news_25.rss', domain:'investing.com', category:'markets' },
      { name:'Financial Times (Companies)', url:'https://www.ft.com/companies?format=rss', domain:'ft.com', category:'companies' },
      { name:'The Guardian Business', url:'https://www.theguardian.com/uk/business/rss', domain:'theguardian.com', category:'macro' },
    ];
    reply.send(feeds);
  });

  // Keyword web search (proxy to FastAPI)
  app.get('/admin/web/search', async (req, reply) => {
    const q = (req.query as any)?.q as string;
    const site = (req.query as any)?.site as string | undefined;
    if (!q) return reply.code(400).send({ error: 'missing q' });
    const FASTAPI_URL = process.env.FASTAPI_URL || 'http://fastapi:8000';
    const u = new URL(`${FASTAPI_URL}/web/search`);
    u.searchParams.set('q', q);
    if (site) u.searchParams.set('site', site);
    const r = await fetch(u.toString());
    const data = await r.json();
    reply.send(data);
  });

  // Manual nightly refresh-now proxy
  app.post('/admin/instruments/refresh-now', async (_req, reply) => {
    const FASTAPI_URL = process.env.FASTAPI_URL || 'http://fastapi:8000';
    const r = await fetch(`${FASTAPI_URL}/import/instruments/refresh-now`, { method:'POST' });
    const data = await r.json().catch(()=>({ ok:false }));
    reply.send(data);
  });

  // Discover feeds by domain/URL (proxy to FastAPI)
  app.get('/admin/sources/discover', async (req, reply) => {
    const q = (req.query as any)?.q as string;
    if (!q) return reply.code(400).send({ error: 'missing q' });
    const FASTAPI_URL = process.env.FASTAPI_URL || 'http://fastapi:8000';
    const u = new URL(`${FASTAPI_URL}/discover`);
    u.searchParams.set('q', q);
    const r = await fetch(u.toString());
    const data = await r.json();
    reply.send(data);
  });

  // Test a source quickly
  app.post('/admin/sources/test', async (req, reply) => {
    const FASTAPI_URL = process.env.FASTAPI_URL || 'http://fastapi:8000';
    const b: any = req.body;
    const u = new URL(`${FASTAPI_URL}/probe`);
    u.searchParams.set('url', b.url);
    if (b.extractor) u.searchParams.set('extractor', b.extractor);
    if (b.js_enabled) u.searchParams.set('js_enabled', 'true');
    const res = await fetch(u.toString());
    const data = await res.json();
    reply.send(data);
  });

  // Per-source test
  app.post('/admin/sources/:id/test', async (req, reply) => {
    const FASTAPI_URL = process.env.FASTAPI_URL || 'http://fastapi:8000';
    const { id } = req.params as any; const b: any = req.body;
    const sel = await pool.query('SELECT rss_url, extractor, js_enabled, COALESCE(mode,\'rss\') as mode, domain, COALESCE(keywords,\'\') as keywords FROM sources WHERE id=$1', [id]);
    if (!sel.rowCount) return reply.code(404).send({ error:'not found' });
    const row = sel.rows[0];

    let data: any = null;
    if (row.mode === 'custom') {
      // search first, then probe the first hit
      const s = new URL(`${FASTAPI_URL}/web/search`);
      s.searchParams.set('q', row.keywords || '');
      if (row.domain) s.searchParams.set('site', row.domain);
      const sr = await fetch(s.toString());
      const sd: any = await sr.json().catch(()=>({results:[]}));
      const first = (sd?.results||[])[0];
      if (!first?.url) return reply.send({ error:'no_results' });
      const u = new URL(`${FASTAPI_URL}/probe`);
      u.searchParams.set('url', first.url);
      u.searchParams.set('extractor', b?.extractor || row.extractor || 'trafilatura');
      if (b?.js_enabled ?? row.js_enabled) u.searchParams.set('js_enabled', 'true');
      const res = await fetch(u.toString());
      data = await res.json();
      data.entry_link = first.url;
    } else {
      const u = new URL(`${FASTAPI_URL}/probe_feed`);
      u.searchParams.set('rss_url', row.rss_url);
      u.searchParams.set('extractor', b?.extractor || row.extractor || 'trafilatura');
      if (b?.js_enabled ?? row.js_enabled) u.searchParams.set('js_enabled', 'true');
      const res = await fetch(u.toString());
      data = await res.json();
    }

    if (data && !data.error) {
      await pool.query(
        `UPDATE sources SET last_tested_at=NOW(), last_test_extractor=$2, last_test_language=$3, last_test_text_len=$4, last_test_snippet=$5 WHERE id=$1`,
        [id, data.extractor_used || null, data.language || null, data.text_len || null, data.snippet || null]
      );
      await pool.query(
        `INSERT INTO source_tests(source_id, url, extractor, ok, language, text_len, latency_ms, error)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [id, data.entry_link || null, data.extractor_used || null, true, data.language || null, data.text_len || null, data.latency_ms || null, null]
      );
    } else {
      await pool.query(
        `INSERT INTO source_tests(source_id, url, extractor, ok, language, text_len, latency_ms, error)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [id, null, null, false, null, null, null, (data && data.error) || 'unknown']
      );
    }
    reply.send(data);
  });

  // List recent tests for a source
  app.get('/admin/sources/:id/tests', async (req, reply) => {
    const { id } = req.params as any; const q = req.query as any; const limit = Math.min(Number(q.limit||50), 200);
    const { rows } = await pool.query('SELECT * FROM source_tests WHERE source_id=$1 ORDER BY created_at DESC LIMIT $2', [id, limit]);
    reply.send(rows);
  });

  // Stats for a source (7-day window)
  app.get('/admin/sources/:id/stats', async (req, reply) => {
    const { id } = req.params as any;
    const { rows } = await pool.query(
      `WITH w AS (
         SELECT * FROM source_tests WHERE source_id=$1 AND created_at >= NOW() - INTERVAL '7 days'
       )
       SELECT
         COUNT(*) AS total,
         SUM(CASE WHEN ok THEN 1 ELSE 0 END) AS ok_count,
         AVG(latency_ms) AS avg_latency_ms,
         AVG(text_len) AS avg_text_len,
         MIN(created_at) AS first_dt,
         MAX(created_at) AS last_dt
       FROM w`, [id]
    );
    reply.send(rows[0] || {});
  });

  // Compare extractors on a specific URL
  app.post('/admin/sources/:id/tests/compare', async (req, reply) => {
    const { id } = req.params as any; const b: any = req.body;
    const FASTAPI_URL = process.env.FASTAPI_URL || 'http://fastapi:8000';
    const u = new URL(`${FASTAPI_URL}/probe_many`);
    u.searchParams.set('url', b.url);
    u.searchParams.set('extractors', b.extractors || 'trafilatura,newspaper3k,playwright');
    const res = await fetch(u.toString());
    const data = await res.json();
    reply.send(data);
  });

  // Quick-add a recommended source
  app.post('/admin/sources/quick-add', async (req, reply) => {
    const b: any = req.body;
    const { rows } = await pool.query(
      `INSERT INTO sources(name, domain, rss_url, enabled, extractor, js_enabled, fetch_interval_minutes)
       VALUES($1,$2,$3,TRUE,COALESCE($4,'trafilatura'),COALESCE($5,false),COALESCE($6,60)) RETURNING *`,
      [b.name, b.domain, b.rss_url, b.extractor, !!b.js_enabled, b.fetch_interval_minutes]
    );
    reply.send(rows[0]);
  });

  // Recommended models per task
  app.get('/admin/ollama/recommendations', async (req, reply) => {
    const RECS: Record<string, { name: string; reason: string }[]> = {
      summary: [
        { name: 'llama3:8b', reason: 'Strong general summarization and instruction following' },
        { name: 'mistral:7b', reason: 'Concise summaries with low latency' },
        { name: 'qwen2.5:7b', reason: 'Balanced quality and speed for summarization' },
      ],
      explanation: [
        { name: 'llama3:8b', reason: 'Clear, plain‑English explanations' },
        { name: 'mistral:7b', reason: 'Good for simple, jargon‑free text' },
        { name: 'qwen2.5:14b', reason: 'Higher quality when available' },
      ],
      classification: [
        { name: 'llama3:8b', reason: 'Reliable zero‑shot classification' },
        { name: 'mistral:7b', reason: 'Lightweight zero‑shot option' },
        { name: 'qwen2.5:7b', reason: 'Good general zero‑shot performance' },
      ],
    };
    const host = process.env.OLLAMA_HOST || 'http://host.docker.internal:11434';
    let installed: string[] = [];
    try {
      const res = await fetch(`${host}/api/tags`);
      const data: any = await res.json();
      installed = Array.isArray(data?.models) ? data.models.map((m: any)=> m.name) : [];
    } catch {}
    const tagged: Record<string, { name: string; reason: string; installed: boolean }[]> = {};
    for (const [task, arr] of Object.entries(RECS)) {
      tagged[task] = arr.map(r => ({ ...r, installed: installed.includes(r.name) }));
    }
    reply.send(tagged);
  });

  // Seed default prompts (idempotent)
  app.post('/admin/prompts/seed-defaults', async (req, reply) => {
    const defaults = [
      { name: 'Default Summary', task_type: 'summary', language: 'en', template: 'Summarize the news in exactly 15 English words. No lists, no quotes, no extra punctuation.\nNews: {text}' },
      { name: 'Default Explanation', task_type: 'explanation', language: 'en', template: 'Explain this news simply for a non-financial reader in 120-180 words. Avoid jargon.\nNews: {text}' },
      { name: 'Default Classification', task_type: 'classification', language: 'en', template: 'Classify the news for the primary instrument. Respond JSON: {"signal": "buy|sell|neutral", "confidence": 0..1}.\nNews: {text}' },
    ];
    const created: any[] = [];
    for (const d of defaults) {
      const sel = await pool.query('SELECT id FROM prompt_templates WHERE name=$1 AND task_type=$2', [d.name, d.task_type]);
      if (!sel.rowCount) {
        const ins = await pool.query('INSERT INTO prompt_templates(name, task_type, language, template) VALUES($1,$2,$3,$4) RETURNING *', [d.name, d.task_type, d.language, d.template]);
        created.push(ins.rows[0]);
      }
    }
    reply.send({ ok: true, created });
  });

  // Agents (built-in)
  app.get('/admin/agents', async () => {
    return [
      { task_type: 'summary', name: 'Summarizer', description: 'Produces a 15‑word summary of the article.' },
      { task_type: 'explanation', name: 'Explainer', description: 'Generates a plain‑English explanation for non‑experts.' },
      { task_type: 'classification', name: 'Signal Classifier', description: 'Predicts buy/sell/neutral with confidence.' },
    ];
  });
  app.get('/admin/agents/config', async () => {
    const sql = `SELECT tc.*, mc.name AS model_name, mc.model_id AS model_key, pt.name AS prompt_name
                 FROM task_configs tc
                 LEFT JOIN model_configs mc ON mc.id = tc.model_id
                 LEFT JOIN prompt_templates pt ON pt.id = tc.prompt_id`;
    const { rows } = await pool.query(sql);
    const map: any = {};
    for (const r of rows) map[r.task_type] = r;
    return map;
  });
  app.put('/admin/agents/:task_type', async (req, reply) => {
    const { task_type } = req.params as any; const b: any = req.body;
    // upsert into task_configs by task_type
    const { rows } = await pool.query(
      `INSERT INTO task_configs(task_type, model_id, prompt_id, temperature, max_tokens, enabled)
       VALUES($1,$2,$3,$4,$5,COALESCE($6, true))
       ON CONFLICT (id) DO NOTHING
       RETURNING *`,
      [task_type, b.model_id || null, b.prompt_id || null, b.temperature ?? null, b.max_tokens ?? null, b.enabled]
    );
    if (!rows.length) {
      // if an entry exists, update it
      const upd = await pool.query(
        `UPDATE task_configs SET model_id=$2, prompt_id=$3, temperature=$4, max_tokens=$5, enabled=COALESCE($6,true)
         WHERE task_type=$1 RETURNING *`,
        [task_type, b.model_id || null, b.prompt_id || null, b.temperature ?? null, b.max_tokens ?? null, b.enabled]
      );
      return reply.send(upd.rows[0]);
    }
    reply.send(rows[0]);
  });

  // Use recommended model + default prompt for agent
  app.post('/admin/agents/:task_type/use-recommended', async (req, reply) => {
    const { task_type } = req.params as any;
    // fetch recommendations
    const recRes = await fetch(`${req.protocol ?? 'http'}://${(req.headers.host||'')}/admin/ollama/recommendations`, {
      headers: { 'X-Admin-Token': (req.headers['x-admin-token'] as string) || '' }
    }).catch(()=>null);
    let chosen: string | null = null;
    if (recRes && recRes.ok) {
      const data: any = await recRes.json();
      const arr = data?.[task_type] || [];
      const installed = arr.find((r: any)=> r.installed);
      chosen = (installed||arr[0])?.name || null;
    }
    // ensure default prompt exists
    await pool.query("" +
      "INSERT INTO prompt_templates(name, task_type, language, template) " +
      "SELECT 'Default '||initcap($1), $1, 'en', CASE WHEN $1='summary' THEN 'Summarize the news in exactly 15 English words. No lists, no quotes, no extra punctuation.\\nNews: {text}' " +
      "WHEN $1='explanation' THEN 'Explain this news simply for a non-financial reader in 120-180 words. Avoid jargon.\\nNews: {text}' " +
      "ELSE 'Classify the news for the primary instrument. Respond JSON: {\"signal\": \"buy|sell|neutral\", \"confidence\": 0..1}.\\nNews: {text}' END " +
      "WHERE NOT EXISTS (SELECT 1 FROM prompt_templates WHERE name='Default '||initcap($1) AND task_type=$1)",
      [task_type]
    );
    const pr = await pool.query('SELECT id FROM prompt_templates WHERE name=$1 AND task_type=$2', [
      `Default ${task_type.charAt(0).toUpperCase()+task_type.slice(1)}`, task_type
    ]);
    const promptId = pr.rows[0]?.id || null;

    // ensure model_config exists for chosen, else skip model
    let modelId: number | null = null;
    if (chosen) {
      const mSel = await pool.query('SELECT id FROM model_configs WHERE model_id=$1', [chosen]);
      if (mSel.rowCount) modelId = mSel.rows[0].id; else {
        const ins = await pool.query('INSERT INTO model_configs(name, provider, model_id) VALUES($1,$2,$3) RETURNING id', [chosen, 'ollama', chosen]);
        modelId = ins.rows[0].id;
      }
    }

    // upsert into task_configs
    const upd = await pool.query(
      `INSERT INTO task_configs(task_type, model_id, prompt_id, enabled)
       VALUES($1,$2,$3,true)
       ON CONFLICT (id) DO NOTHING`,
      [task_type, modelId, promptId]
    );
    if (!upd.rowCount) {
      await pool.query('UPDATE task_configs SET model_id=$2, prompt_id=$3, enabled=true WHERE task_type=$1', [task_type, modelId, promptId]);
    }

    const out = await pool.query(
      `SELECT tc.*, mc.name AS model_name, mc.model_id AS model_key, pt.name AS prompt_name
       FROM task_configs tc
       LEFT JOIN model_configs mc ON mc.id = tc.model_id
       LEFT JOIN prompt_templates pt ON pt.id = tc.prompt_id
       WHERE tc.task_type=$1`,
      [task_type]
    );
    reply.send(out.rows[0] || {});
  });

  // Cleanup failing sources on demand
  app.post('/admin/sources/cleanup-failing', async (req, reply) => {
    const body = (req.body as any) || {};
    const minFail = Number(body.min_fail_streak ?? 3);
    const maxAgeH = Number(body.min_hours_since_last ?? 0);
    const neverOkOnly = !!body.never_ok_only;
    const now = Date.now();
    const list = await computeStatuses();
    const toDelete = list.filter(s => s.status==='failing' && s.fail_streak >= minFail && (!neverOkOnly || !s.last_ok_at) && (!maxAgeH || (s.last_created_at && (now - new Date(s.last_created_at).getTime())/3600000 >= maxAgeH))).map(s=> s.id);
    for (const id of toDelete) {
      await pool.query('DELETE FROM sources WHERE id=$1', [id]);
    }
    reply.send({ deleted: toDelete });
  });

  // Auto-delete scheduler (configurable via /admin/settings/auto_delete_failing)
  (function startAutoCleanup(){
    const PERIOD_MS = 15*60*1000; // 15 minutes
    setInterval(async ()=>{
      try{
        const r = await pool.query('SELECT value FROM app_settings WHERE key=$1', ['auto_delete_failing']);
        const cfg = (r.rowCount && r.rows[0].value) ? r.rows[0].value : { enabled:false };
        if (!cfg?.enabled) return;
        const minFail = Number(cfg.min_fail_streak ?? 5);
        const minHours = Number(cfg.min_hours_since_last ?? 24);
        const neverOkOnly = !!cfg.never_ok_only;
        const list = await computeStatuses();
        const now = Date.now();
        const toDelete = list.filter(s => s.status==='failing' && s.fail_streak >= minFail && (!neverOkOnly || !s.last_ok_at) && (s.last_created_at && (now - new Date(s.last_created_at).getTime())/3600000 >= minHours)).map(s=> s.id);
        if (toDelete.length){
          const client = await pool.connect();
          try {
            await client.query('BEGIN');
            for (const id of toDelete) await client.query('DELETE FROM sources WHERE id=$1', [id]);
            await client.query('COMMIT');
            app.log.info({ toDelete }, 'auto-delete failing sources');
          } catch(e){ await client.query('ROLLBACK'); throw e; } finally { client.release(); }
        }
      }catch(e){ app.log.error({err:e}, 'auto cleanup error'); }
    }, PERIOD_MS);
  })();

  // Models CRUD
  app.get('/admin/models', async () => {
    const { rows } = await pool.query('SELECT * FROM model_configs ORDER BY id DESC');
    return rows;
  });
  app.post('/admin/models', async (req, reply) => {
    const b: any = req.body;
    const { rows } = await pool.query(
      `INSERT INTO model_configs(name, provider, model_id, temperature, top_p, top_k, max_tokens, stop)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [b.name, b.provider, b.model_id, b.temperature, b.top_p, b.top_k, b.max_tokens, b.stop]
    );
    reply.code(201).send(rows[0]);
  });
  app.put('/admin/models/:id', async (req, reply) => {
    const { id } = req.params as any; const b: any = req.body;
    const { rows } = await pool.query(
      `UPDATE model_configs SET name=$2, provider=$3, model_id=$4, temperature=$5, top_p=$6, top_k=$7, max_tokens=$8, stop=$9 WHERE id=$1 RETURNING *`,
      [id, b.name, b.provider, b.model_id, b.temperature, b.top_p, b.top_k, b.max_tokens, b.stop]
    );
    if (!rows.length) return reply.code(404).send({error:'Not found'});
    reply.send(rows[0]);
  });
  app.delete('/admin/models/:id', async (req, reply) => {
    const { id } = req.params as any;
    await pool.query('DELETE FROM model_configs WHERE id=$1', [id]);
    reply.code(204).send();
  });

  // Prompts CRUD
  app.get('/admin/prompts', async () => {
    const { rows } = await pool.query('SELECT * FROM prompt_templates ORDER BY id DESC');
    return rows;
  });
  app.post('/admin/prompts', async (req, reply) => {
    const b: any = req.body;
    const { rows } = await pool.query(
      `INSERT INTO prompt_templates(name, task_type, language, template) VALUES($1,$2,$3,$4) RETURNING *`,
      [b.name, b.task_type, b.language, b.template]
    );
    reply.code(201).send(rows[0]);
  });
  app.put('/admin/prompts/:id', async (req, reply) => {
    const { id } = req.params as any; const b: any = req.body;
    const { rows } = await pool.query(
      `UPDATE prompt_templates SET name=$2, task_type=$3, language=$4, template=$5 WHERE id=$1 RETURNING *`,
      [id, b.name, b.task_type, b.language, b.template]
    );
    if (!rows.length) return reply.code(404).send({error:'Not found'});
    reply.send(rows[0]);
  });
  app.delete('/admin/prompts/:id', async (req, reply) => {
    const { id } = req.params as any;
    await pool.query('DELETE FROM prompt_templates WHERE id=$1', [id]);
    reply.code(204).send();
  });

  // Instruments upload/list
  app.get('/admin/instruments', async (req) => {
    const q = req.query as any; const limit = Number(q.limit||50); const offset = Number(q.offset||0);
    const { rows } = await pool.query('SELECT * FROM instruments ORDER BY id DESC LIMIT $1 OFFSET $2', [limit, offset]);
    return rows;
  });
  app.post('/admin/instruments/upload', async (req, reply) => {
    // expects multipart with field 'file' containing CSV headers: symbol,name,mic,isin,asset_class,exchange,country
    const mp = await (req as any).file({ limits: { fileSize: 50 * 1024 * 1024 } });
    if (!mp) return reply.code(400).send({ error: 'file missing' });
    const chunks: Buffer[] = [];
    for await (const part of mp.file) { chunks.push(part as Buffer); }
    const buf = Buffer.concat(chunks);
    const text = buf.toString('utf8');
    const records = parse(text, { columns: true, skip_empty_lines: true, trim: true });

    const client = await pool.connect();
    let inserted = 0;
    try {
      await client.query('BEGIN');
      const chunkSize = 500;
      for (let i=0; i<records.length; i+=chunkSize) {
        const slice = records.slice(i, i+chunkSize);
        const values: any[] = [];
        const rowsSQL: string[] = [];
        slice.forEach((r: any) => {
          values.push(r.symbol||null, r.mic||null, r.name||null, r.isin||null, r.asset_class||null, r.exchange||null, r.country||null);
          const base = values.length - 7;
          rowsSQL.push(`($${base+1}, $${base+2}, $${base+3}, $${base+4}, $${base+5}, $${base+6}, $${base+7})`);
        });
        const sql = `INSERT INTO instruments(symbol, mic, name, isin, asset_class, exchange, country)
                     VALUES ${rowsSQL.join(',')}
                     ON CONFLICT (symbol, mic) DO UPDATE SET
                       name=COALESCE(EXCLUDED.name, instruments.name),
                       isin=COALESCE(EXCLUDED.isin, instruments.isin),
                       asset_class=COALESCE(EXCLUDED.asset_class, instruments.asset_class),
                       exchange=COALESCE(EXCLUDED.exchange, instruments.exchange),
                       country=COALESCE(EXCLUDED.country, instruments.country)`;
        await client.query(sql, values);
        inserted += slice.length;
      }
      await client.query('COMMIT');
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally { client.release(); }

reply.send({ ok: true, count: inserted });
  });

  // Trigger built-in importers (FastAPI)
  app.post('/admin/instruments/import/:source', async (req, reply) => {
    const { source } = req.params as any;
    const FASTAPI_URL = process.env.FASTAPI_URL || 'http://fastapi:8000';
    let path = '';
    if (source === 'nasdaq') path = '/import/instruments/nasdaq';
    else if (source === 'crypto') path = '/import/instruments/crypto';
    else if (source === 'fx') path = '/import/instruments/fx';
    else if (source === 'asx') path = '/import/instruments/asx';
    else if (source === 'nse') path = '/import/instruments/nse';
    else if (source === 'xetra') path = '/import/instruments/xetra';
    else return reply.code(400).send({ error: 'unknown source' });
    const u = new URL(FASTAPI_URL + path);
    if (source === 'crypto' && (req.query as any)?.limit) u.searchParams.set('limit', String((req.query as any).limit));
    const r = await fetch(u.toString());
    const data = await r.json().catch(()=>({ ok:false }));
    reply.send(data);
  });

  // Task configs CRUD
  app.get('/admin/tasks', async () => {
    const { rows } = await pool.query(
      `SELECT tc.*, mc.name as model_name, pt.name as prompt_name
       FROM task_configs tc
       LEFT JOIN model_configs mc ON mc.id = tc.model_id
       LEFT JOIN prompt_templates pt ON pt.id = tc.prompt_id
       ORDER BY tc.id DESC`
    );
    return rows;
  });
  app.post('/admin/tasks', async (req, reply) => {
    const b: any = req.body;
    const { rows } = await pool.query(
      `INSERT INTO task_configs(task_type, model_id, prompt_id, temperature, max_tokens, enabled)
       VALUES($1,$2,$3,$4,$5,$6) RETURNING *`,
      [b.task_type, b.model_id, b.prompt_id, b.temperature, b.max_tokens, b.enabled]
    );
    reply.code(201).send(rows[0]);
  });
  app.put('/admin/tasks/:id', async (req, reply) => {
    const { id } = req.params as any; const b: any = req.body;
    const { rows } = await pool.query(
      `UPDATE task_configs SET task_type=$2, model_id=$3, prompt_id=$4, temperature=$5, max_tokens=$6, enabled=$7 WHERE id=$1 RETURNING *`,
      [id, b.task_type, b.model_id, b.prompt_id, b.temperature, b.max_tokens, b.enabled]
    );
    if (!rows.length) return reply.code(404).send({error:'Not found'});
    reply.send(rows[0]);
  });
  app.delete('/admin/tasks/:id', async (req, reply) => {
    const { id } = req.params as any;
    await pool.query('DELETE FROM task_configs WHERE id=$1', [id]);
    reply.code(204).send();
  });

  // Settings (JSON key/value)
  app.get('/admin/settings/:key', async (req, reply) => {
    const { key } = req.params as any;
    const { rows } = await pool.query('SELECT value FROM app_settings WHERE key=$1', [key]);
    if (!rows.length) return reply.send({});
    reply.send(rows[0].value || {});
  });
  // Settings meta (non-breaking): returns { value, updated_at }
  app.get('/admin/settings/:key/meta', async (req, reply) => {
    const { key } = req.params as any;
    const { rows } = await pool.query('SELECT value, updated_at FROM app_settings WHERE key=$1', [key]);
    if (!rows.length) return reply.send({ value:{}, updated_at:null });
    reply.send({ value: rows[0].value || {}, updated_at: rows[0].updated_at });
  });
  app.put('/admin/settings/:key', async (req, reply) => {
    const { key } = req.params as any; const b: any = req.body;
    const { rows } = await pool.query(
      `INSERT INTO app_settings(key, value) VALUES($1, $2)
       ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value, updated_at=NOW()
       RETURNING value`,
      [key, b]
    );
    reply.send(rows[0].value || {});
  });

  // Test task with selected model/prompt
  app.post('/admin/test', async (req, reply) => {
    const b: any = req.body;
    const taskType = b.task_type as string;
    const text = b.text as string;
    const modelId = b.model_id as number | undefined;
    const promptId = b.prompt_id as number | undefined;
    const modelNameOverride = b.model_name as string | undefined;
    const promptTextOverride = b.prompt_text as string | undefined;
    const tempOverride = b.temperature as number | undefined;
    const maxTokensOverride = b.max_tokens as number | undefined;

    // Load model and prompt
    let model: any = null, prompt: any = null;
    if (modelId) {
      const r = await pool.query('SELECT * FROM model_configs WHERE id=$1', [modelId]);
      model = r.rows[0];
    }
    if (promptId) {
      const r = await pool.query('SELECT * FROM prompt_templates WHERE id=$1', [promptId]);
      prompt = r.rows[0];
    }
    if (!prompt && !promptTextOverride) {
      const r = await pool.query('SELECT * FROM prompt_templates WHERE task_type=$1 ORDER BY id DESC LIMIT 1', [taskType]);
      prompt = r.rows[0] || { template: taskType==='classification' ? 'Classify as JSON {"signal":"buy|sell|neutral","confidence":0..1}.\nNews: {text}' : taskType==='explanation' ? 'Explain this news simply for a non-financial reader in 120-180 words.\nNews: {text}' : 'Summarize the news in exactly 15 English words.\nNews: {text}' };
    }
    if (!model && !modelNameOverride) {
      const r = await pool.query('SELECT * FROM model_configs ORDER BY id DESC LIMIT 1');
      model = r.rows[0] || { provider:'ollama', model_id:'mistral', temperature:0.2 };
    }

    const rendered = (promptTextOverride ?? (prompt?.template ?? '{text}')).replace('{text}', text);

    // Call Ollama
    const body: any = { model: modelNameOverride ?? model.model_id, prompt: rendered, stream: false, options: {} };
    const opts = body.options;
    if (typeof tempOverride === 'number') opts.temperature = tempOverride; else if (model?.temperature!=null) opts.temperature = model.temperature;
    if (typeof maxTokensOverride === 'number') opts.num_predict = maxTokensOverride; else if (model?.max_tokens!=null) opts.num_predict = model.max_tokens;
    if (model?.top_p!=null) opts.top_p = model.top_p;
    if (model?.top_k!=null) opts.top_k = model.top_k;

    const ollamaHost = process.env.OLLAMA_HOST || 'http://ollama:11434';
    const res = await fetch(`${ollamaHost}/api/generate`, { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify(body)});
    if (!res.ok) return reply.code(502).send({ error: 'Ollama error' });
    const data = await res.json();
    reply.send({ response: data.response, model: body.model });
  });
}
