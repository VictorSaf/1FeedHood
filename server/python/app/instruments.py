import re
from typing import List, Dict, Tuple

# Optional spaCy NER (graceful fallback)
try:
    import spacy  # type: ignore
    _NLP = spacy.load('en_core_web_sm')  # may fail if model not installed
except Exception:
    _NLP = None

ISIN_RE = re.compile(r"\b[A-Z]{2}[A-Z0-9]{9}[0-9]\b")
TICKER_DOT_RE = re.compile(r"\b([A-Z]{1,5})\.([A-Z]{1,4})\b")  # TSLA.O, VOD.L
TICKER_DOLLAR_RE = re.compile(r"\$([A-Z]{1,5})\b")               # $TSLA
# Bare tickers are noisy; keep optional but low confidence
TICKER_BARE_RE = re.compile(r"\b([A-Z]{2,5})\b")

# Minimal suffix->MIC hints (extend later)
SUFFIX_MIC = {
    'O': 'XNAS',  # .O often used for NASDAQ
    'N': 'XNYS',  # .N NYSE
    'L': 'XLON',  # London
    'DE': 'XETR', # Xetra (Germany)
    'PA': 'XPAR', # Paris
    'MI': 'XMIL', # Milan
    'HK': 'XHKG', # Hong Kong
}

ASSET_CLASS_HINTS = {
    'XNAS': 'equity', 'XNYS': 'equity', 'XLON': 'equity', 'XETR': 'equity', 'XPAR': 'equity', 'XMIL': 'equity', 'XHKG': 'equity'
}


def extract_candidates(text: str) -> List[Dict]:
    cands: List[Dict] = []

    # spaCy NER for ORG entities (optional)
    try:
        if _NLP is not None and len(text) < 20000:
            doc = _NLP(text[:5000])
            for ent in doc.ents:
                if ent.label_ in ('ORG','PRODUCT') and 2 <= len(ent.text) <= 40:
                    cands.append({'type': 'org', 'value': ent.text, 'confidence': 0.5})
    except Exception:
        pass

    # ISINs
    for m in ISIN_RE.finditer(text):
        cands.append({'type': 'isin', 'value': m.group(0), 'confidence': 0.95})

    # $TICKER
    for m in TICKER_DOLLAR_RE.finditer(text):
        sym = m.group(1)
        cands.append({'type': 'symbol', 'symbol': sym, 'mic': None, 'confidence': 0.85})

    # TICKER.SUFFIX
    for m in TICKER_DOT_RE.finditer(text):
        sym, suf = m.group(1), m.group(2)
        mic = SUFFIX_MIC.get(suf, None)
        cands.append({'type': 'symbol', 'symbol': sym, 'mic': mic, 'confidence': 0.9 if mic else 0.7})

    # Bare tickers (very noisy) — gate by adjacency to finance words
    FIN_WORDS = re.compile(r"\b(earnings|results|guidance|dividend|acquisition|merger|IPO|shares|stock|listing)\b", re.I)
    if FIN_WORDS.search(text):
        for m in TICKER_BARE_RE.finditer(text[:2000]):  # only early text to limit false positives
            sym = m.group(1)
            if len(sym) >= 3:  # reduce false positives
                cands.append({'type': 'symbol', 'symbol': sym, 'mic': None, 'confidence': 0.4})

    # Deduplicate by (type,value/symbol,mic)
    seen = set()
    uniq: List[Dict] = []
    for c in cands:
        key = (c.get('type'), c.get('value') or c.get('symbol'), c.get('mic'))
        if key in seen:
            continue
        seen.add(key)
        uniq.append(c)

    return uniq
