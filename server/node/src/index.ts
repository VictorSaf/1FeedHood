import Fastify from 'fastify';
import cors from '@fastify/cors';
import pg from 'pg';
const { Pool } = pg;
import { registerAdminRoutes } from './admin.js';
import multipart from '@fastify/multipart';

const PORT = Number(process.env.NODE_PORT || 3000);
const DATABASE_URL = process.env.DATABASE_URL || 'postgresql://fh:fhpassword@postgres:5432/feedhood';

const pool = new Pool({ connectionString: DATABASE_URL, max: 10 });
const app = Fastify({ logger: true });
app.register(cors, { origin: true });
app.register(multipart, { limits: { fileSize: 50 * 1024 * 1024 } });

app.get('/health', async () => ({ status: 'ok' }));
await registerAdminRoutes(app, pool);

app.get('/feed', async (req, reply) => {
  const { signal, market, category, q, cursor } = req.query as Record<string, string | undefined>;
  const limit = 50;
  const afterId = cursor ? Number(cursor) : 0;

  const where: string[] = [];
  const params: any[] = [];

  if (signal) {
    params.push(signal);
    // filter on latest analysis row
    where.push(`la.signal = $${params.length}`);
  }
  if (market) {
    params.push(market);
    // filter by existence of instrument with given MIC
    where.push(`EXISTS (SELECT 1 FROM article_instruments ai WHERE ai.article_id = a.id AND ai.mic = $${params.length})`);
  }
  if (category) {
    params.push(category);
    where.push(`a.category = $${params.length}`);
  }
  if (q) {
    params.push(q);
    where.push(`a.tsv @@ plainto_tsquery('simple', $${params.length})`);
  }
  if (afterId) {
    params.push(afterId);
    where.push(`a.id < $${params.length}`);
  }

  const whereSQL = where.length ? 'WHERE ' + where.join(' AND ') : '';

  const sql = `
WITH latest_an AS (
  SELECT DISTINCT ON (article_id) article_id, signal, confidence, summary_15w, explanation_plain
  FROM analyses
  ORDER BY article_id, id DESC
), ins AS (
  SELECT ai.article_id,
COALESCE(json_agg(DISTINCT jsonb_build_object('symbol', i.symbol, 'mic', ai.mic, 'category', i.asset_class)) FILTER (WHERE i.id IS NOT NULL), '[]') AS instruments
  FROM article_instruments ai
  JOIN instruments i ON i.id = ai.instrument_id
  GROUP BY ai.article_id
)
SELECT a.id, a.title, a.published_at, a.language, a.category, a.canonical_url, s.domain AS source,
       COALESCE(ins.instruments, '[]') AS instruments,
       la.signal, la.confidence, la.summary_15w, la.explanation_plain
FROM articles a
LEFT JOIN sources s ON a.source_id = s.id
LEFT JOIN latest_an la ON la.article_id = a.id
LEFT JOIN ins ON ins.article_id = a.id
${whereSQL}
ORDER BY a.id DESC
LIMIT ${limit};
  `;

  const { rows } = await pool.query(sql, params);
  const nextCursor = rows.length ? rows[rows.length - 1].id : null;
  reply.send({ items: rows, nextCursor });
});

app.get('/articles/:id', async (req, reply) => {
  const { id } = req.params as any;
  const sql = `
    WITH latest_an AS (
      SELECT DISTINCT ON (article_id) article_id, summary_15w, explanation_plain, signal, confidence
      FROM analyses
      ORDER BY article_id, id DESC
    ), ins AS (
      SELECT ai.article_id,
COALESCE(json_agg(DISTINCT jsonb_build_object('symbol', i.symbol, 'mic', ai.mic, 'category', i.asset_class)) FILTER (WHERE i.id IS NOT NULL), '[]') AS instruments
      FROM article_instruments ai
      JOIN instruments i ON i.id = ai.instrument_id
      WHERE ai.article_id = $1
      GROUP BY ai.article_id
    )
    SELECT a.*, s.name AS source_name, s.domain AS source_domain,
           la.summary_15w, la.explanation_plain, la.signal, la.confidence,
           COALESCE(ins.instruments, '[]') AS instruments
    FROM articles a
    LEFT JOIN sources s ON a.source_id = s.id
    LEFT JOIN latest_an la ON la.article_id = a.id
    LEFT JOIN ins ON ins.article_id = a.id
    WHERE a.id = $1
  `;
  const { rows } = await pool.query(sql, [id]);
  if (!rows.length) return reply.status(404).send({ error: 'Not found' });
  reply.send(rows[0]);
});

app.listen({ port: PORT, host: '0.0.0.0' }).catch((err) => {
  app.log.error(err);
  process.exit(1);
});
