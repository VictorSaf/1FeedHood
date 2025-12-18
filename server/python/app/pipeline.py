import os
import hashlib
from urllib.parse import urlparse, urlunparse

import httpx
from bs4 import BeautifulSoup
import trafilatura
from langdetect import detect
from datetime import datetime
import psycopg

OLLAMA_HOST = os.getenv("OLLAMA_HOST", "http://ollama:11434")
SUM_MODEL = os.getenv("OLLAMA_SUMMARY_MODEL", "mistral")
CLS_MODEL = os.getenv("OLLAMA_CLASSIFY_MODEL", "mistral")
DATABASE_URL = os.getenv("DATABASE_URL")


def normalize_url(u: str) -> str:
    p = urlparse(u)
    # strip tracking params
    qs = "&".join([kv for kv in p.query.split("&") if not kv.lower().startswith("utm_")]) if p.query else ""
    return urlunparse((p.scheme, p.netloc, p.path, p.params, qs, ""))


def content_hash(title: str, canonical_url: str, published: str | None) -> str:
    key = f"{title.strip()}|{canonical_url.strip()}|{(published or '').strip()}".encode()
    return hashlib.sha256(key).hexdigest()


async def fetch_html(url: str) -> tuple[str, str | None]:
    async with httpx.AsyncClient(follow_redirects=True, timeout=20) as client:
        r = await client.get(url)
        r.raise_for_status()
        html = r.text
        # try to get canonical
        soup = BeautifulSoup(html, "lxml")
        link = soup.find("link", rel="canonical")
        canonical = link["href"].strip() if link and link.get("href") else None
        return html, canonical


def extract_text(html: str) -> str:
    tx = trafilatura.extract(html, include_formatting=False, include_links=False) or ""
    if not tx:
        soup = BeautifulSoup(html, "lxml")
        tx = soup.get_text(" ", strip=True)
    return tx


async def ollama_generate(model: str, prompt: str, options: dict | None = None) -> str:
    payload = {"model": model, "prompt": prompt, "stream": False}
    if options:
        payload["options"] = options
    async with httpx.AsyncClient(timeout=120) as client:
        r = await client.post(f"{OLLAMA_HOST}/api/generate", json=payload)
        r.raise_for_status()
        data = r.json()
        return data.get("response", "").strip()


def enforce_15_words(text: str) -> str:
    words = text.split()
    return " ".join(words[:15]) if len(words) >= 15 else (" ".join(words) + " …" if words else "")


async def analyze(text: str) -> tuple[str, str, str, float]:
    # Load task configs / prompts / models if available
    cfg = await load_task_configs()

    # Summary
    sum_t = cfg.get('summary', {})
    sum_model = sum_t.get('model_id') or SUM_MODEL
    sum_prompt_tpl = sum_t.get('template') or "Summarize the news in exactly 15 English words. No lists, no quotes.\nNews: {text}"
    sum_prompt = sum_prompt_tpl.replace('{text}', text[:4000])
    summary = await ollama_generate(sum_model, sum_prompt, sum_t.get('options'))
    summary = enforce_15_words(summary)

    # Explanation
    exp_t = cfg.get('explanation', {})
    exp_model = exp_t.get('model_id') or SUM_MODEL
    exp_prompt_tpl = exp_t.get('template') or "Explain this news simply for a non-financial reader in 120-180 words.\nNews: {text}"
    expl_prompt = exp_prompt_tpl.replace('{text}', text[:4000])
    explanation = await ollama_generate(exp_model, expl_prompt, exp_t.get('options'))

    # Classification
    cls_t = cfg.get('classification', {})
    cls_model = cls_t.get('model_id') or CLS_MODEL
    cls_prompt_tpl = cls_t.get('template') or "Classify as JSON {signal: buy|sell|neutral, confidence: 0..1}.\nNews: {text}"
    cls_prompt = cls_prompt_tpl.replace('{text}', text[:2000])
    raw = await ollama_generate(cls_model, cls_prompt, cls_t.get('options'))
    signal = "neutral"
    conf = 0.5
    try:
        import json
        obj = json.loads(raw)
        s = str(obj.get("signal", "neutral")).lower()
        if s in {"buy", "sell", "neutral"}:
            signal = s
        c = float(obj.get("confidence", 0.5))
        conf = max(0.0, min(1.0, c))
    except Exception:
        pass
    return summary, explanation, signal, conf


async def load_task_configs():
    # Returns dict per task_type with model_id(str), template(str), options(dict)
    out = {}
    try:
        async with await psycopg.AsyncConnection.connect(DATABASE_URL) as conn:
            async with conn.cursor() as cur:
                await cur.execute(
                    """
                    SELECT tc.task_type, mc.model_id, mc.temperature, mc.top_p, mc.top_k, mc.max_tokens, pt.template
                    FROM task_configs tc
                    LEFT JOIN model_configs mc ON mc.id = tc.model_id
                    LEFT JOIN prompt_templates pt ON pt.id = tc.prompt_id
                    WHERE tc.enabled=true
                    """
                )
                rows = await cur.fetchall()
                for (task, model_id, temperature, top_p, top_k, max_tokens, template) in rows:
                    out[task] = {
                        'model_id': model_id,
                        'template': template,
                        'options': {k:v for k,v in {
                            'temperature': temperature,
                            'top_p': top_p,
                            'top_k': top_k,
                            'num_predict': max_tokens,
                        }.items() if v is not None}
                    }
    except Exception:
        pass
    return out


async def process_url_async(url: str, prefer_language: str = "en"):
    from .instruments import extract_candidates

    html, canonical = await fetch_html(url)
    text = extract_text(html)
    if not text:
        return
    try:
        lang = detect(text) or prefer_language
    except Exception:
        lang = prefer_language

    canonical_url = normalize_url(canonical or url)
    title_guess = text.split(". ")[0][:200]
    chash = content_hash(title_guess, canonical_url, None)

    async with await psycopg.AsyncConnection.connect(DATABASE_URL) as conn:
        async with conn.cursor() as cur:
            # try insert article (dedup on content_hash)
            await cur.execute(
                """
                INSERT INTO articles (source_id, url, canonical_url, title, published_at, author, language, category, body_html, body_text, content_hash)
                VALUES (NULL, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                ON CONFLICT (content_hash) DO NOTHING
                RETURNING id
                """,
                (url, canonical_url, title_guess, None, None, lang, None, html, text, chash),
            )
            row = await cur.fetchone()
            if row:
                article_id = row[0]
            else:
                # already exists; fetch id
                await cur.execute("SELECT id FROM articles WHERE content_hash=%s", (chash,))
                r2 = await cur.fetchone()
                if not r2:
                    return
                article_id = r2[0]

            # Instrument extraction → upsert instruments → map to article
            cands = extract_candidates(text)
            for c in cands[:10]:  # limit
                if c.get('type') == 'isin':
                    isin = c['value']
                    await cur.execute(
                        """
                        INSERT INTO instruments (isin)
                        VALUES (%s)
                        ON CONFLICT DO NOTHING
                        RETURNING id
                        """,
                        (isin,),
                    )
                    r = await cur.fetchone()
                    if not r:
                        await cur.execute("SELECT id FROM instruments WHERE isin=%s", (isin,))
                        r = await cur.fetchone()
                    if r:
                        inst_id = r[0]
                        await cur.execute(
                            """
                            INSERT INTO article_instruments (article_id, instrument_id, mic, relevance_score)
                            VALUES (%s, %s, %s, %s)
                            ON CONFLICT DO NOTHING
                            """,
                            (article_id, inst_id, None, c.get('confidence', 0.5)),
                        )
                elif c.get('type') == 'symbol':
                    sym = c['symbol']
                    mic = c.get('mic')
                    await cur.execute(
                        """
                        INSERT INTO instruments (symbol, mic, asset_class)
                        VALUES (%s, %s, %s)
                        ON CONFLICT (symbol, mic) DO UPDATE SET asset_class = COALESCE(instruments.asset_class, EXCLUDED.asset_class)
                        RETURNING id
                        """,
                        (sym, mic, 'equity' if mic else None),
                    )
                    r = await cur.fetchone()
                    if not r:
                        await cur.execute("SELECT id FROM instruments WHERE symbol=%s AND ((mic IS NULL AND %s IS NULL) OR mic=%s)", (sym, mic, mic))
                        r = await cur.fetchone()
                    if r:
                        inst_id = r[0]
                        await cur.execute(
                            """
                            INSERT INTO article_instruments (article_id, instrument_id, mic, relevance_score)
                            VALUES (%s, %s, %s, %s)
                            ON CONFLICT DO NOTHING
                            """,
                            (article_id, inst_id, mic, c.get('confidence', 0.5)),
                        )

            # LLM analysis
            summary, explanation, signal, conf = await analyze(text)
            await cur.execute(
                """
                INSERT INTO analyses (article_id, model_name, summary_15w, explanation_plain, signal, confidence, raw)
                VALUES (%s, %s, %s, %s, %s, %s, %s)
                """,
                (article_id, SUM_MODEL, summary, explanation, signal, conf, None),
            )
            await conn.commit()

    return
