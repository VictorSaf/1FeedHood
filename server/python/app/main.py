import os
from fastapi import FastAPI, HTTPException
from fastapi import BackgroundTasks
import logging
import feedparser
import psycopg
from pydantic import BaseModel, AnyHttpUrl
import asyncio

from .pipeline import process_url_async, fetch_html, extract_text
from .importers import import_nasdaq_us, import_crypto_coingecko, import_fx_pairs, import_asx_from_csv, import_nse_from_csv, import_xetra_from_csv
from datetime import datetime, timedelta, timezone

APP_DEFAULT_LANGUAGE = os.getenv("APP_DEFAULT_LANGUAGE", "en")
SUPPORTED_LANGUAGES = set((os.getenv("SUPPORTED_LANGUAGES", "en,ro").split(",")))

app = FastAPI(title="FeedHood Ingestion Service")
logger = logging.getLogger("feedhood.scheduler")


class IngestURL(BaseModel):
    url: AnyHttpUrl
    prefer_language: str | None = None


@app.get("/health")
async def health():
    return {"status": "ok"}


@app.post("/ingest/url")
async def ingest_url(payload: IngestURL):
    lang = (payload.prefer_language or APP_DEFAULT_LANGUAGE).lower()
    if lang not in SUPPORTED_LANGUAGES:
        raise HTTPException(status_code=400, detail=f"Unsupported language: {lang}")
    task = asyncio.create_task(process_url_async(str(payload.url), lang))
    # fire-and-forget; in prod you might queue via RQ/Celery
    return {"status": "queued", "url": str(payload.url)}


@app.get("/scrape/capabilities")
async def scrape_capabilities():
    def has(module: str) -> bool:
        try:
            __import__(module)
            return True
        except Exception:
            return False
    return {
        "trafilatura": has("trafilatura"),
        "newspaper3k": has("newspaper"),
        "playwright": has("playwright.async_api"),
        "feedparser": has("feedparser"),
    }


import time

@app.get("/probe_feed")
async def probe_feed(rss_url: str, extractor: str = "trafilatura", js_enabled: bool = False):
    import feedparser as fp  # local import
    feed = fp.parse(rss_url)
    entry = None
    for e in feed.entries or []:
        link = e.get('link') or e.get('id')
        if link:
            entry = e
            url = link
            break
    if not entry:
        return {"error":"no_entries"}
    data = await probe(url, extractor, js_enabled)  # reuse logic
    data.update({
        "feed_title": feed.feed.get('title') if getattr(feed,'feed',None) else None,
        "entry_title": entry.get('title'),
        "entry_link": url,
    })
    return data

@app.get("/probe_many")
async def probe_many(url: str, extractors: str = "trafilatura,newspaper3k,playwright", js_enabled: bool = False):
    out = []
    for ex in [x.strip() for x in extractors.split(',') if x.strip()]:
        t0 = time.perf_counter()
        try:
            data = await probe(url, ex, js_enabled)
            ok = True
        except Exception as e:
            data = {"error": str(e)}
            ok = False
        ms = int((time.perf_counter() - t0) * 1000)
        data.update({"extractor": ex, "latency_ms": ms, "ok": ok})
        out.append(data)
    return out

@app.get("/probe")
async def probe(url: str, extractor: str = "trafilatura", js_enabled: bool = False):
    # Lightweight fetch+parse without persisting
    html, _ = await fetch_html(url)
    text = ""
    used = extractor
    if extractor == "trafilatura":
        text = extract_text(html)
    elif extractor == "newspaper3k":
        try:
            from newspaper import Article  # type: ignore
            art = Article(url)
            art.download(input_html=html)
            art.parse()
            text = art.text or ""
        except Exception:
            used = "trafilatura"
            text = extract_text(html)
    elif extractor == "playwright":
        # Not implemented without playwright; fallback
        used = "trafilatura"
        text = extract_text(html)
    else:
        used = "trafilatura"
        text = extract_text(html)

    try:
        lang = detect(text) if text else None
    except Exception:
        lang = None

    snippet = text[:400]
    return {
        "extractor_used": used,
        "language": lang,
        "text_len": len(text),
        "snippet": snippet,
    }


async def process_source(source_id: int):
    # fetch source config
    async with await psycopg.AsyncConnection.connect(os.getenv("DATABASE_URL")) as conn:
        async with conn.cursor() as cur:
            await cur.execute("SELECT id, rss_url, COALESCE(mode,'rss') as mode, domain, COALESCE(keywords,'') FROM sources WHERE id=%s AND enabled=true", (source_id,))
            row = await cur.fetchone()
            if not row:
                return
            _, rss_url, mode, domain, keywords = row
    mode = mode or 'rss'

    tasks = []
    if mode == 'custom':
        # keyword site search on domain; ingest top results
        site = domain or ''
        try:
            results = await _ddg_search(keywords or '', site=site, max_results=20)
        except Exception:
            results = []
        for r in results[:20]:
            url = r.get('url')
            if url:
                tasks.append(process_url_async(url, APP_DEFAULT_LANGUAGE))
    else:
        if not rss_url:
            return
        feed = feedparser.parse(rss_url)
        for e in feed.entries[:50]:
            link = e.get('link') or e.get('id')
            if link:
                tasks.append(process_url_async(link, APP_DEFAULT_LANGUAGE))
    for coro in tasks:
        link = e.get('link') or e.get('id')
        if link:
            tasks.append(process_url_async(link, APP_DEFAULT_LANGUAGE))
    for coro in tasks:
        try:
            await coro
        except Exception:
            logger.exception("ingest link failed")


@app.post("/ingest/source/{source_id}")
async def ingest_source(source_id: int, bt: BackgroundTasks):
    bt.add_task(process_source, source_id)
    return {"status":"queued", "source_id": source_id}


async def _ddg_search(q: str, site: str | None = None, max_results: int = 20):
    import urllib.parse as up
    import httpx
    from bs4 import BeautifulSoup

    query = q.strip()
    if site:
        s = site.strip()
        presets = { 'yahoo': 'site:finance.yahoo.com', 'google_finance': 'site:google.com/finance' }
        s2 = presets.get(s.lower(), s)
        query = f"{s2} {query}".strip()

    headers = {"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/120 Safari/537.36"}
    items: list[dict] = []
    async with httpx.AsyncClient(follow_redirects=True, timeout=12.0, headers=headers) as client:
        for base in ("https://duckduckgo.com/html/?kl=us-en&df=y&q=", "https://html.duckduckgo.com/html/?kl=us-en&df=y&q="):
            try:
                r = await client.get(base + up.quote(query))
                html = r.text
            except Exception:
                continue
            soup = BeautifulSoup(html, "html.parser")
            for res in soup.select("div.result, div.results_links div.result__body"):
                a = res.select_one("a.result__a, a.result__url, a[href]")
                if not a or not a.get('href'):
                    continue
                href = a.get('href')
                if '/l/?' in href and 'uddg=' in href:
                    try:
                        from urllib.parse import parse_qs, urlparse, unquote
                        qd = parse_qs(urlparse(href).query)
                        real = qd.get('uddg', [None])[0]
                        if real:
                            href = unquote(real)
                    except Exception:
                        pass
                title = (a.get_text(" ") or '').strip()
                sn = res.select_one('.result__snippet, .result__desc, .snippet')
                snippet = (sn.get_text(" ") if sn else '')[:280].strip()
                try:
                    domain = up.urlsplit(href).netloc
                except Exception:
                    domain = None
                if href and title:
                    items.append({"title": title, "url": href, "domain": domain, "snippet": snippet})
                if len(items) >= max_results:
                    break
            if items:
                break
    return items[:max_results]

@app.get("/web/search")
async def web_search(q: str, site: str | None = None, max_results: int = 20):
    results = await _ddg_search(q, site, max_results)
    return {"results": results}


@app.get("/discover")
async def discover(q: str):
    """Discover RSS/Atom feeds for a given site URL or domain without external APIs.
    - Fetch the homepage and parse <link rel="alternate" type="application/rss+xml|atom+xml"> tags
    - Probe a set of common feed paths
    - Validate candidates with feedparser and return basic stats
    """
    import re
    import urllib.parse as up
    import httpx
    from bs4 import BeautifulSoup

    def looks_like_url(s: str) -> bool:
        return s.startswith("http://") or s.startswith("https://")

    def looks_like_domain(s: str) -> bool:
        return bool(re.match(r"^[A-Za-z0-9.-]+\.[A-Za-z]{2,}$", s))

    bases: list[str] = []
    if looks_like_url(q):
        bases = [q]
    elif looks_like_domain(q):
        bases = [f"https://{q}", f"http://{q}"]
    else:
        maybe = q.strip().replace(" ", "")
        if looks_like_domain(maybe):
            bases = [f"https://{maybe}"]
        else:
            raise HTTPException(status_code=400, detail="Provide a site URL or domain (e.g. reuters.com)")

    seen: set[str] = set()
    results: list[dict] = []

    common_paths = [
        "/rss", "/rss.xml", "/feed", "/feeds", "/atom.xml", "/index.xml",
        "/news/rss", "/category/news/feed",
    ]
    headers = {"User-Agent": "FeedHoodBot/1.0 (+https://example.invalid)"}

    async with httpx.AsyncClient(follow_redirects=True, timeout=10.0, headers=headers) as client:
        for base in bases:
            try:
                r = await client.get(base)
                html = r.text
            except Exception:
                html = ""
            # Parse link alternates
            if html:
                try:
                    soup = BeautifulSoup(html, "html.parser")
                    for link in soup.find_all("link", attrs={"rel": True, "type": True, "href": True}):
                        rel = " ".join(link.get("rel") if isinstance(link.get("rel"), list) else [link.get("rel")])
                        typ = (link.get("type") or "").lower()
                        if ("alternate" in rel) and ("rss" in typ or "atom" in typ or "xml" in typ):
                            url = up.urljoin(r.url if html else base, link.get("href"))
                            seen.add(url)
                except Exception:
                    pass
            # Add common paths
            for p in common_paths:
                try:
                    url = up.urljoin(base, p)
                except Exception:
                    continue
                seen.add(url)

    # Validate candidates with feedparser
    for url in list(seen)[:40]:
        ok = False; entry_count = 0; feed_title = None; site_url = None
        try:
            fp = feedparser.parse(url)
            entry_count = len(fp.entries or [])
            ok = entry_count > 0
            feed_title = getattr(fp.feed, 'title', None) if getattr(fp, 'feed', None) else None
            site_url = getattr(fp.feed, 'link', None) if getattr(fp, 'feed', None) else None
        except Exception:
            ok = False
        if ok or entry_count >= 0:  # include candidates even if empty to let UI test
            results.append({
                "url": url,
                "ok": ok,
                "entry_count": entry_count,
                "feed_title": feed_title,
                "site_url": site_url or url,
            })

    # Sort by ok desc and entry count
    results.sort(key=lambda x: (0 if x.get("ok") else 1, -(x.get("entry_count") or 0)))
    # Deduplicate by URL preserving order
    dedup: list[dict] = []
    seen2: set[str] = set()
    for r in results:
        if r["url"] not in seen2:
            seen2.add(r["url"])
            dedup.append(r)
    return {"candidates": dedup[:20]}


@app.get("/import/instruments/nasdaq")
async def import_instruments_nasdaq():
    return await import_nasdaq_us()

@app.get("/import/instruments/crypto")
async def import_instruments_crypto(limit: int = 500):
    return await import_crypto_coingecko(limit=limit)

@app.get("/import/instruments/fx")
async def import_instruments_fx():
    return await import_fx_pairs()

@app.get("/import/instruments/asx")
async def import_instruments_asx(url: str | None = None):
    # If URL provided or env set, try CSV; otherwise use MarkitDigital JSON directory
    if url or os.getenv('ASX_CSV_URL'):
        try:
            return await import_asx_from_csv(url)
        except Exception:
            pass
    return await import_asx_markit()

@app.get("/import/instruments/nse")
async def import_instruments_nse(url: str | None = None):
    return await import_nse_from_csv(url)

@app.get("/import/instruments/xetra")
async def import_instruments_xetra(url: str | None = None):
    return await import_xetra_from_csv(url)

async def _refresh_instruments_batch():
    """Run a refresh batch: FX (static), Crypto (top N), Nasdaq US listings."""
    out: dict[str, dict] = {}
    try:
        fx = await import_fx_pairs()
        out['fx'] = fx
    except Exception as e:  # noqa: BLE001
        out['fx'] = { 'ok': False, 'error': str(e) }
    try:
        limit = int(os.getenv('INSTRUMENTS_CRYPTO_LIMIT', '500'))
        cr = await import_crypto_coingecko(limit=limit)
        out['crypto'] = cr
    except Exception as e:  # noqa: BLE001
        out['crypto'] = { 'ok': False, 'error': str(e) }
    try:
        nz = await import_nasdaq_us()
        out['nasdaq'] = nz
    except Exception as e:  # noqa: BLE001
        out['nasdaq'] = { 'ok': False, 'error': str(e) }
    # Optional extra exchanges via env URLs
    try:
        # Prefer CSV if configured; otherwise use Markit JSON
        if os.getenv('ASX_CSV_URL'):
            try:
                ax = await import_asx_from_csv()
            except Exception:
                ax = await import_asx_markit()
        else:
            ax = await import_asx_markit()
        out['asx'] = ax
    except Exception as e:
        out['asx'] = { 'ok': False, 'error': str(e) }
    try:
        if os.getenv('NSE_CSV_URL'):
            ns = await import_nse_from_csv()
            out['nse'] = ns
        else:
            out['nse'] = { 'ok': False, 'skipped': True }
    except Exception as e:
        out['nse'] = { 'ok': False, 'error': str(e) }
    try:
        if os.getenv('XETRA_CSV_URL'):
            xt = await import_xetra_from_csv()
            out['xetra'] = xt
        else:
            out['xetra'] = { 'ok': False, 'skipped': True }
    except Exception as e:
        out['xetra'] = { 'ok': False, 'error': str(e) }
    # persist last result
    try:
        async with await psycopg.AsyncConnection.connect(os.getenv("DATABASE_URL")) as conn:
            async with conn.cursor() as cur:
                await cur.execute(
                    """
                    INSERT INTO app_settings(key, value) VALUES($1,$2)
                    ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value, updated_at=NOW()
                    """,
                    ('instruments_refresh_last', out)
                )
                await conn.commit()
    except Exception:
        pass
    return out

@app.post("/import/instruments/refresh-now")
async def import_instruments_refresh_now():
    return await _refresh_instruments_batch()

@app.on_event("startup")
async def scheduler_start():
    async def loop():
        while True:
            try:
                async with await psycopg.AsyncConnection.connect(os.getenv("DATABASE_URL")) as conn:
                    async with conn.cursor() as cur:
                        await cur.execute(
                            """
                            SELECT id, fetch_interval_minutes, next_run_at
                            FROM sources
                            WHERE enabled=true AND (next_run_at IS NULL OR next_run_at <= NOW())
                            ORDER BY COALESCE(next_run_at, NOW()) ASC
                            LIMIT 10
                            """
                        )
                        due = await cur.fetchall()
                        for (sid, interval, _) in due:
                            try:
                                await process_source(sid)
                            except Exception:
                                logger.exception("process_source failed")
                            # schedule next run
                            await cur.execute("UPDATE sources SET last_crawled_at=NOW(), next_run_at=NOW() + make_interval(mins => COALESCE(%s,60)) WHERE id=%s", (interval, sid))
                        await conn.commit()
            except Exception:
                logger.exception("scheduler loop error")
            finally:
                await asyncio.sleep(60)
    asyncio.create_task(loop())

    async def instruments_loop():
        def next_run_utc(target_hhmm: str) -> datetime:
            hh, mm = target_hhmm.split(':') if ':' in target_hhmm else (target_hhmm[:2], target_hhmm[2:])
            hh_i, mm_i = int(hh), int(mm)
            now = datetime.now(timezone.utc)
            today_run = now.replace(hour=hh_i, minute=mm_i, second=0, microsecond=0)
            return today_run if today_run > now else (today_run + timedelta(days=1))
        target = os.getenv('INSTRUMENTS_REFRESH_UTC', '03:20')
        while True:
            try:
                nr = next_run_utc(target)
                sleep_s = max(5.0, (nr - datetime.now(timezone.utc)).total_seconds())
                await asyncio.sleep(sleep_s)
                await _refresh_instruments_batch()
            except asyncio.CancelledError:
                break
            except Exception:
                logger.exception("instruments nightly refresh failed")
                await asyncio.sleep(60)
    asyncio.create_task(instruments_loop())
