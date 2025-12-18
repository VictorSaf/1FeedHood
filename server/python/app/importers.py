import asyncio
import csv
import io
import os
from typing import AsyncIterator, Iterable

import httpx
import psycopg

DATABASE_URL = os.getenv("DATABASE_URL")

# ---------- Helpers ----------

async def _upsert_instruments(rows: Iterable[dict]):
    if not rows:
        return 0
    inserted = 0
    async with await psycopg.AsyncConnection.connect(DATABASE_URL) as conn:
        async with conn.cursor() as cur:
            for chunk in _chunks(list(rows), 1000):
                values = []
                placeholders = []
                for r in chunk:
                    values += [
                        r.get('symbol'), r.get('mic'), r.get('name'), r.get('isin'),
                        r.get('asset_class'), r.get('exchange'), r.get('country')
                    ]
                    placeholders.append("(%s,%s,%s,%s,%s,%s,%s)")
                sql = (
                    "INSERT INTO instruments(symbol, mic, name, isin, asset_class, exchange, country)\n"
                    f"VALUES {', '.join(placeholders)}\n"
                    "ON CONFLICT (symbol, mic) DO UPDATE SET\n"
                    "  name=COALESCE(EXCLUDED.name, instruments.name),\n"
                    "  isin=COALESCE(EXCLUDED.isin, instruments.isin),\n"
                    "  asset_class=COALESCE(EXCLUDED.asset_class, instruments.asset_class),\n"
                    "  exchange=COALESCE(EXCLUDED.exchange, instruments.exchange),\n"
                    "  country=COALESCE(EXCLUDED.country, instruments.country)"
                )
                await cur.execute(sql, values)
                inserted += len(chunk)
            await conn.commit()
    return inserted


def _chunks(arr, n):
    for i in range(0, len(arr), n):
        yield arr[i:i+n]


# ---------- Importers ----------

async def _download_text(url: str, timeout: float = 20.0) -> str:
    headers = {
        "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36",
        "Accept": "text/csv,application/csv,application/octet-stream,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.8",
        "Connection": "keep-alive",
    }
    async with httpx.AsyncClient(follow_redirects=True, timeout=timeout, headers=headers) as client:
        r = await client.get(url)
        r.raise_for_status()
        return r.text


def _read_csv_guess(text: str) -> list[dict]:
    # Guess delimiter between comma and semicolon
    delim = ';' if text.count(';') > text.count(',') else ','
    buf = io.StringIO(text)
    rdr = csv.DictReader(buf, delimiter=delim)
    return list(rdr)

NASDAQ_NASDAQLISTED = "http://ftp.nasdaqtrader.com/dynamic/SymDir/nasdaqlisted.txt"
NASDAQ_OTHERLISTED = "http://ftp.nasdaqtrader.com/dynamic/SymDir/otherlisted.txt"

NYSE_LETTER_TO_MIC = {
    'N': 'XNYS',  # NYSE
    'A': 'XASE',  # NYSE American
    'P': 'ARCX',  # NYSE Arca
    'Z': 'BATS',  # Cboe BZX
}

EXCHANGE_NAME_TO_MIC = {
    'NASDAQ': 'XNAS',
}

async def import_nasdaq_us() -> dict:
    """Import US listed equities/ETFs from Nasdaq Trader symbol directories."""
    async with httpx.AsyncClient(follow_redirects=True, timeout=20) as client:
        res1 = await client.get(NASDAQ_NASDAQLISTED)
        res2 = await client.get(NASDAQ_OTHERLISTED)
        t1 = res1.text
        t2 = res2.text

    def parse_pipe(text: str) -> list[dict]:
        out: list[dict] = []
        buf = io.StringIO(text)
        reader = csv.DictReader(buf, delimiter='|')
        for row in reader:
            # skip trailer lines with File Creation Time etc.
            if row.get('Symbol') == 'File Creation Time' or row.get('ACT Symbol') == 'File Creation Time':
                break
            out.append(row)
        return out

    l1 = parse_pipe(t1)
    l2 = parse_pipe(t2)

    norm: list[dict] = []
    # nasdaqlisted
    for r in l1:
        sym = (r.get('Symbol') or '').upper()
        if not sym:
            continue
        is_etf = (r.get('ETF') or '').upper() == 'Y'
        norm.append({
            'symbol': sym,
            'mic': EXCHANGE_NAME_TO_MIC.get('NASDAQ', 'XNAS'),
            'name': r.get('Security Name'),
            'isin': None,
            'asset_class': 'etf' if is_etf else 'equity',
            'exchange': 'NASDAQ',
            'country': 'US',
        })
    # otherlisted
    for r in l2:
        sym = (r.get('ACT Symbol') or '').upper()
        if not sym:
            continue
        ex_code = (r.get('Exchange') or '').upper()
        mic = NYSE_LETTER_TO_MIC.get(ex_code)
        if not mic:
            continue
        is_etf = (r.get('ETF') or '').upper() == 'Y'
        norm.append({
            'symbol': sym,
            'mic': mic,
            'name': r.get('Security Name'),
            'isin': None,
            'asset_class': 'etf' if is_etf else 'equity',
            'exchange': ex_code,
            'country': 'US',
        })

    inserted = await _upsert_instruments(norm)
    return {"ok": True, "count": inserted}

# --- ASX ---
async def import_asx_from_csv(url: str | None = None) -> dict:
    url = url or os.getenv('ASX_CSV_URL')
    if not url:
        return {"ok": False, "error": "ASX_CSV_URL not set", "skipped": True}
    text = await _download_text(url)
    rows = _read_csv_guess(text)
    norm: list[dict] = []
    for r in rows:
        sym = (r.get('ASX code') or r.get('Symbol') or r.get('Code') or '').strip().upper()
        name = (r.get('Company name') or r.get('Name') or r.get('Security Name') or '').strip()
        if not sym:
            continue
        norm.append({
            'symbol': sym,
            'mic': 'XASX',
            'name': name or sym,
            'isin': r.get('ISIN') or None,
            'asset_class': 'equity',
            'exchange': 'ASX',
            'country': 'AU',
        })
    inserted = await _upsert_instruments(norm)
    return {"ok": True, "count": inserted}

async def import_asx_markit() -> dict:
    url = 'https://asx.api.markitdigital.com/asx-research/1.0/companies/directory'
    async with httpx.AsyncClient(follow_redirects=True, timeout=20, headers={
        'Accept':'application/json','User-Agent':'Mozilla/5.0'
    }) as client:
        r = await client.get(url)
        r.raise_for_status()
        data = r.json()
    items = (data or {}).get('data', {}).get('items', [])
    norm: list[dict] = []
    for it in items:
        sym = (it.get('symbol') or '').strip().upper()
        name = (it.get('displayName') or '').strip()
        if not sym:
            continue
        norm.append({
            'symbol': sym,
            'mic': 'XASX',
            'name': name or sym,
            'isin': None,
            'asset_class': 'equity',
            'exchange': 'ASX',
            'country': 'AU',
        })
    inserted = await _upsert_instruments(norm)
    return {"ok": True, "count": inserted}

# --- NSE India ---
async def import_nse_from_csv(url: str | None = None) -> dict:
    url = url or os.getenv('NSE_CSV_URL')
    if not url:
        return {"ok": False, "error": "NSE_CSV_URL not set", "skipped": True}
    text = await _download_text(url)
    rows = _read_csv_guess(text)
    norm: list[dict] = []
    for r in rows:
        sym = (r.get('SYMBOL') or r.get('Symbol') or '').strip().upper()
        name = (r.get('NAME OF COMPANY') or r.get('Company Name') or r.get('Name') or '').strip()
        if not sym:
            continue
        norm.append({
            'symbol': sym,
            'mic': 'XNSE',
            'name': name or sym,
            'isin': r.get('ISIN') or None,
            'asset_class': 'equity',
            'exchange': 'NSE',
            'country': 'IN',
        })
    inserted = await _upsert_instruments(norm)
    return {"ok": True, "count": inserted}

# --- Xetra (Deutsche Börse) ---
async def import_xetra_from_csv(url: str | None = None) -> dict:
    url = url or os.getenv('XETRA_CSV_URL')
    if not url:
        return {"ok": False, "error": "XETRA_CSV_URL not set", "skipped": True}
    text = await _download_text(url)
    rows = _read_csv_guess(text)
    norm: list[dict] = []
    for r in rows:
        sym = (r.get('Mnemonic') or r.get('Symbol') or '').strip().upper()
        name = (r.get('Instrument') or r.get('Name') or '').strip()
        isin = (r.get('ISIN') or '').strip() or None
        if not sym:
            continue
        norm.append({
            'symbol': sym,
            'mic': 'XETR',
            'name': name or sym,
            'isin': isin,
            'asset_class': 'equity',
            'exchange': 'XETRA',
            'country': 'DE',
        })
    inserted = await _upsert_instruments(norm)
    return {"ok": True, "count": inserted}


COINGECKO_MARKETS = "https://api.coingecko.com/api/v3/coins/markets"

async def import_crypto_coingecko(limit: int = 500) -> dict:
    """Import top N crypto assets by market cap from CoinGecko (free)."""
    items: list[dict] = []
    per = 250
    pages = (limit + per - 1) // per
    async with httpx.AsyncClient(timeout=30) as client:
        for page in range(1, pages+1):
            params = {"vs_currency": "usd", "order": "market_cap_desc", "per_page": per, "page": page}
            r = await client.get(COINGECKO_MARKETS, params=params)
            if r.status_code != 200:
                break
            data = r.json()
            if not data:
                break
            items.extend(data)
            if len(items) >= limit:
                break
    norm: list[dict] = []
    for c in items[:limit]:
        sym = (c.get('symbol') or '').upper()
        name = c.get('name')
        if not sym:
            continue
        norm.append({
            'symbol': sym,
            'mic': None,
            'name': name,
            'isin': None,
            'asset_class': 'crypto',
            'exchange': 'CRYPTO',
            'country': None,
        })
    inserted = await _upsert_instruments(norm)
    return {"ok": True, "count": inserted}


BIS_TOP_FX = [
    "EURUSD","USDJPY","GBPUSD","USDCNY","USDCAD","AUDUSD","USDCHF","USDHKD","USDINR","USDKRW",
    "USDSGD","USDTHB","USDTRY","USDTWD","USDZAR","EURJPY","EURGBP","EURCHF","EURCNY","EURCAD",
]

async def import_fx_pairs(pairs: list[str] | None = None) -> dict:
    pairs = pairs or BIS_TOP_FX
    norm: list[dict] = []
    for p in pairs:
        p = p.upper()
        if len(p) not in (6,7):
            continue
        norm.append({
            'symbol': p,
            'mic': None,
            'name': p,
            'isin': None,
            'asset_class': 'fx',
            'exchange': 'FX',
            'country': None,
        })
    inserted = await _upsert_instruments(norm)
    return {"ok": True, "count": inserted}
