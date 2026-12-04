#!/usr/bin/env python3
"""OpenDART (금융감독원 전자공시시스템) MCP server.

A dependency-free MCP server (Python 3.9+ standard library only) that speaks the
Model Context Protocol over stdio and exposes the OpenDART Open API
(https://opendart.fss.or.kr) as read-only tools: company lookup, disclosure
search, original disclosure documents, periodic-report items, financial
statements and indicators, ownership reports, major-event reports and
securities registration statements.

Environment variables
  DART_API_KEY         OpenDART API key (40 characters). Required.
  DART_MCP_CACHE_DIR   Cache directory (default: ~/.cache/dart-mcp).
  DART_MCP_PREFETCH    "0" disables downloading the corporation code list at
                       start-up (default: enabled).
  DART_MCP_LOG_LEVEL   Python logging level for stderr (default: WARNING).
"""

from __future__ import annotations

import concurrent.futures
import datetime as dt
import html
import io
import json
import logging
import os
import re
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Tuple

SERVER_NAME = "dart"
SERVER_VERSION = "1.0.0"
SUPPORTED_PROTOCOL_VERSIONS = ("2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05")
FALLBACK_PROTOCOL_VERSION = "2025-06-18"

API_BASE = "https://opendart.fss.or.kr/api/"
VIEWER_URL = "https://dart.fss.or.kr/dsaf001/main.do?rcpNo={rcept_no}"
USER_AGENT = f"dart-mcp/{SERVER_VERSION}"

CORP_CACHE_TTL_SECONDS = 24 * 3600
# MCP clients commonly give up on a tool call after about 60 seconds, so slow downloads keep
# running in the background and a call waits for them at most this long.
TOOL_WAIT_SECONDS = 40.0
DOC_CACHE_MAX_FILES = 30
MAX_OUTPUT_CHARS = 30000

logging.basicConfig(
    stream=sys.stderr,
    level=getattr(logging, os.environ.get("DART_MCP_LOG_LEVEL", "WARNING").upper(), logging.WARNING),
    format="[dart-mcp] %(levelname)s %(message)s",
)
log = logging.getLogger("dart-mcp")


# ---------------------------------------------------------------------------
# Errors and small helpers
# ---------------------------------------------------------------------------


class ToolError(Exception):
    """An error that is reported to the model as a tool result with isError."""


DART_STATUS_HINTS = {
    "010": "등록되지 않은 인증키입니다. DART_API_KEY 값을 확인하세요.",
    "011": "사용할 수 없는 인증키입니다(일시 중지 등). OpenDART 마이페이지에서 키 상태를 확인하세요.",
    "012": "접근할 수 없는 IP입니다. OpenDART에 설정된 IP 제한을 확인하세요.",
    "014": "파일이 존재하지 않습니다. 접수번호(rcept_no)가 맞는지 확인하세요.",
    "020": "요청 제한을 초과했습니다(통상 1일 20,000건). 잠시 후 다시 시도하세요.",
    "021": "한 번에 조회할 수 있는 회사 수(최대 100개)를 초과했습니다.",
    "100": "요청 값 중 형식이 맞지 않는 필드가 있습니다. 날짜(YYYYMMDD), 연도(YYYY), 보고서 코드 등을 확인하세요.",
    "101": "부적절한 접근입니다(존재하지 않는 엔드포인트 등).",
    "800": "OpenDART 시스템 점검 중입니다. 잠시 후 다시 시도하세요.",
    "900": "OpenDART에서 정의되지 않은 오류가 발생했습니다.",
    "901": "개인정보 보유기간이 만료되어 인증키를 사용할 수 없습니다. OpenDART에서 계정을 재인증하세요.",
}

NO_DATA_STATUS = "013"

REPRT_CODES = {
    "11011": "사업보고서",
    "11012": "반기보고서",
    "11013": "1분기보고서",
    "11014": "3분기보고서",
}
REPRT_ALIASES = {
    "사업보고서": "11011", "사업": "11011", "연간": "11011", "annual": "11011", "fy": "11011", "4q": "11011",
    "반기보고서": "11012", "반기": "11012", "half": "11012", "2q": "11012", "h1": "11012",
    "1분기보고서": "11013", "1분기": "11013", "1q": "11013", "q1": "11013",
    "3분기보고서": "11014", "3분기": "11014", "3q": "11014", "q3": "11014",
}

CORP_CLS_NAMES = {"Y": "유가증권시장", "K": "코스닥", "N": "코넥스", "E": "기타(비상장 등)"}


def _now_kst() -> dt.datetime:
    return dt.datetime.now(dt.timezone(dt.timedelta(hours=9)))


def norm_date(value: Any, field: str) -> Optional[str]:
    """Accept YYYYMMDD, YYYY-MM-DD or YYYY.MM.DD and return YYYYMMDD."""
    if value is None or value == "":
        return None
    digits = re.sub(r"[^0-9]", "", str(value))
    if len(digits) != 8:
        raise ToolError(f"{field}는 YYYYMMDD 형식이어야 합니다(입력값: {value!r}).")
    try:
        dt.datetime.strptime(digits, "%Y%m%d")
    except ValueError:
        raise ToolError(f"{field}가 올바른 날짜가 아닙니다(입력값: {value!r}).") from None
    return digits


def norm_year(value: Any) -> str:
    text = str(value or "").strip()
    if not re.fullmatch(r"\d{4}", text):
        raise ToolError(f"bsns_year는 4자리 연도여야 합니다(입력값: {value!r}).")
    if int(text) < 2015:
        raise ToolError("OpenDART 정기보고서·재무정보 API는 2015 사업연도 이후 자료만 제공합니다.")
    return text


def norm_reprt_code(value: Any) -> str:
    text = str(value or "").strip()
    if text in REPRT_CODES:
        return text
    alias = REPRT_ALIASES.get(text.lower().replace(" ", ""))
    if alias:
        return alias
    raise ToolError(
        "reprt_code는 11011(사업보고서), 11012(반기보고서), 11013(1분기보고서), 11014(3분기보고서) 중 하나여야 합니다"
        f"(입력값: {value!r})."
    )


def clamp_int(value: Any, field: str, default: int, minimum: int, maximum: int) -> int:
    if value is None or value == "":
        return default
    try:
        number = int(value)
    except (TypeError, ValueError):
        raise ToolError(f"{field}는 정수여야 합니다(입력값: {value!r}).") from None
    return max(minimum, min(maximum, number))


def require(args: Dict[str, Any], name: str) -> Any:
    value = args.get(name)
    if value is None or (isinstance(value, str) and not value.strip()):
        raise ToolError(f"필수 인자 '{name}'가 없습니다.")
    return value.strip() if isinstance(value, str) else value


def pick_choice(value: Any, field: str, choices: Dict[str, str], aliases: Optional[Dict[str, str]] = None) -> str:
    """Return the key in ``choices`` named by ``value`` (key, Korean label or alias)."""
    text = str(value or "").strip()
    if text in choices:
        return text
    lowered = {k.lower(): k for k in choices}
    if text.lower() in lowered:
        return lowered[text.lower()]
    for key, label in choices.items():
        if text == label or text.replace(" ", "") == label.replace(" ", ""):
            return key
    if aliases and text.lower() in aliases:
        return aliases[text.lower()]
    listing = ", ".join(f"{k}({v})" for k, v in choices.items())
    raise ToolError(f"{field} 값이 올바르지 않습니다(입력값: {value!r}). 사용 가능한 값: {listing}")


def compact_rows(rows: List[Dict[str, Any]], drop_values: Tuple[Any, ...] = ("", None)) -> Tuple[Dict[str, Any], List[Dict[str, Any]]]:
    """Hoist fields identical in every row into ``common`` and drop empty values."""
    rows = [{k: v for k, v in row.items() if v not in drop_values} for row in rows if isinstance(row, dict)]
    if len(rows) < 2:
        return {}, rows
    first = rows[0]
    common = {k: v for k, v in first.items() if all(r.get(k) == v for r in rows[1:])}
    trimmed = [{k: v for k, v in r.items() if k not in common} for r in rows]
    return common, trimmed


def paginate(items: List[Any], offset: int, limit: int) -> Tuple[List[Any], Dict[str, Any]]:
    total = len(items)
    page = items[offset : offset + limit]
    meta: Dict[str, Any] = {"total": total, "offset": offset, "returned": len(page)}
    if offset + len(page) < total:
        meta["next_offset"] = offset + len(page)
    return page, meta


def render(obj: Any) -> str:
    """JSON text with one list element per line: readable and compact."""

    def dump(value: Any, indent: str) -> str:
        if isinstance(value, dict) and value and any(isinstance(v, (list, dict)) for v in value.values()):
            inner = indent + "  "
            parts = [f"{inner}{json.dumps(k, ensure_ascii=False)}: {dump(v, inner)}" for k, v in value.items()]
            return "{\n" + ",\n".join(parts) + "\n" + indent + "}"
        if isinstance(value, list) and value:
            inner = indent + "  "
            return "[\n" + ",\n".join(inner + dump(v, inner) for v in value) + "\n" + indent + "]"
        return json.dumps(value, ensure_ascii=False)

    text = dump(obj, "")
    if len(text) > MAX_OUTPUT_CHARS:
        text = (
            text[:MAX_OUTPUT_CHARS]
            + "\n... [출력이 길어 잘렸습니다. offset/limit 또는 필터 인자로 범위를 좁혀 다시 요청하세요.]"
        )
    return text


# ---------------------------------------------------------------------------
# OpenDART HTTP client
# ---------------------------------------------------------------------------


def api_key() -> str:
    key = os.environ.get("DART_API_KEY", "").strip()
    if not key:
        raise ToolError(
            "DART_API_KEY 환경변수가 설정되어 있지 않습니다. OpenDART(https://opendart.fss.or.kr) 마이페이지의 "
            "인증키를 DART_API_KEY 환경변수로 등록한 뒤 세션을 다시 시작하세요."
        )
    return key


def http_get(endpoint: str, params: Dict[str, Any], timeout: float = 20.0, attempts: int = 2) -> bytes:
    query = {k: v for k, v in params.items() if v not in (None, "")}
    query["crtfc_key"] = api_key()
    url = API_BASE + endpoint + "?" + urllib.parse.urlencode(query)
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept": "*/*"})
    last_error: Optional[Exception] = None
    for attempt in range(attempts):
        try:
            with urllib.request.urlopen(request, timeout=timeout) as response:
                return response.read()
        except urllib.error.HTTPError as exc:
            last_error = exc
            if exc.code < 500:
                break
        except (urllib.error.URLError, TimeoutError, ConnectionError, OSError) as exc:
            last_error = exc
        if attempt + 1 < attempts:
            time.sleep(1.5 * (attempt + 1))
    detail = str(last_error).replace(query["crtfc_key"], "***") if last_error else "unknown error"
    raise ToolError(
        f"OpenDART({endpoint}) 요청에 실패했습니다: {detail}. 네트워크에서 opendart.fss.or.kr 접속이 허용되어 있는지 확인하세요."
    )


def raise_for_status(status: str, message: str, endpoint: str) -> None:
    hint = DART_STATUS_HINTS.get(status, "")
    raise ToolError(f"OpenDART 오류 [{status}] {message} ({endpoint}) {hint}".strip())


def dart_json(endpoint: str, params: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    """Call a JSON endpoint. Returns None when DART reports 'no data' (013)."""
    raw = http_get(endpoint, params)
    try:
        data = json.loads(raw.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError):
        raise ToolError(f"OpenDART({endpoint})가 JSON이 아닌 응답을 반환했습니다: {raw[:200]!r}") from None
    status = str(data.get("status", ""))
    if status == NO_DATA_STATUS:
        return None
    if status != "000":
        raise_for_status(status, str(data.get("message", "")), endpoint)
    return data


def dart_zip(endpoint: str, params: Dict[str, Any], timeout: float = 300.0) -> bytes:
    """Call an endpoint that returns a ZIP file and return the raw ZIP bytes."""
    raw = http_get(endpoint, params, timeout=timeout)
    if raw[:2] == b"PK":
        return raw
    text = raw.decode("utf-8", "replace")
    status = re.search(r"<status>\s*(\d+)\s*</status>|\"status\"\s*:\s*\"(\d+)\"", text)
    message = re.search(r"<message>(.*?)</message>|\"message\"\s*:\s*\"(.*?)\"", text, re.S)
    code = (status.group(1) or status.group(2)) if status else "900"
    msg = (message.group(1) or message.group(2)) if message else text[:200]
    if code == NO_DATA_STATUS:
        raise ToolError(f"조회된 데이터가 없습니다 ({endpoint}). 접수번호 등 요청 값이 맞는지 확인하세요.")
    raise_for_status(code, msg, endpoint)
    return b""  # unreachable


def no_data(what: str, **context: Any) -> str:
    detail = ", ".join(f"{k}={v}" for k, v in context.items() if v not in (None, ""))
    return f"조회된 데이터가 없습니다: {what}" + (f" ({detail})" if detail else "") + "."


# ---------------------------------------------------------------------------
# Cache directory
# ---------------------------------------------------------------------------


def cache_dir() -> Path:
    base = os.environ.get("DART_MCP_CACHE_DIR") or os.path.join(
        os.environ.get("XDG_CACHE_HOME") or os.path.join(os.path.expanduser("~"), ".cache"), "dart-mcp"
    )
    path = Path(base)
    path.mkdir(parents=True, exist_ok=True)
    return path


# ---------------------------------------------------------------------------
# Corporation code list (corpCode.xml)
# ---------------------------------------------------------------------------

Corp = Dict[str, str]


def _normalize_name(name: str) -> str:
    name = name.lower()
    name = re.sub(r"\(주\)|㈜|\(유\)|\(사\)|\(재\)|주식회사|유한회사|유한책임회사|co\.?,?\s*ltd\.?|corporation|corp\.?|inc\.?", "", name)
    return re.sub(r"[\s\.,·\-_'\"()&]", "", name)


class CorpDirectory:
    """Downloads, caches and searches the OpenDART corporation code list."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._refresh_lock = threading.Lock()
        self._loaded = threading.Event()
        self._corps: List[Corp] = []
        self._by_stock: Dict[str, Corp] = {}
        self._by_code: Dict[str, Corp] = {}
        self._fetched_at = 0.0
        self._last_error: Optional[str] = None

    @property
    def cache_file(self) -> Path:
        return cache_dir() / "corp_codes.json"

    def _install(self, corps: List[Corp], fetched_at: float) -> None:
        for corp in corps:
            corp["_norm"] = _normalize_name(corp["corp_name"])
            corp["_norm_eng"] = _normalize_name(corp.get("corp_eng_name", ""))
        with self._lock:
            self._corps = corps
            self._by_stock = {c["stock_code"]: c for c in corps if c.get("stock_code")}
            self._by_code = {c["corp_code"]: c for c in corps}
            self._fetched_at = fetched_at
        self._loaded.set()

    def _load_from_disk(self) -> bool:
        try:
            payload = json.loads(self.cache_file.read_text(encoding="utf-8"))
            corps = [dict(zip(payload["fields"], row)) for row in payload["rows"]]
            self._install(corps, float(payload["fetched_at"]))
            return True
        except FileNotFoundError:
            return False
        except Exception as exc:  # corrupt cache: ignore and re-download
            log.warning("ignoring corp cache: %s", exc)
            return False

    def _download(self) -> None:
        raw = dart_zip("corpCode.xml", {}, timeout=420.0)
        with zipfile.ZipFile(io.BytesIO(raw)) as archive:
            xml_bytes = archive.read(archive.namelist()[0])
        root = ET.fromstring(xml_bytes)
        fields = ("corp_code", "corp_name", "corp_eng_name", "stock_code", "modify_date")
        corps = []
        for node in root.iter("list"):
            corp = {f: (node.findtext(f) or "").strip() for f in fields}
            if corp["corp_code"]:
                corps.append(corp)
        fetched_at = time.time()
        tmp = self.cache_file.with_suffix(".tmp")
        tmp.write_text(
            json.dumps({"fetched_at": fetched_at, "fields": fields, "rows": [[c[f] for f in fields] for c in corps]}, ensure_ascii=False),
            encoding="utf-8",
        )
        tmp.replace(self.cache_file)
        self._install(corps, fetched_at)
        log.info("corp code list downloaded: %d entries", len(corps))

    def refresh(self) -> None:
        if not self._refresh_lock.acquire(blocking=False):
            return  # a refresh is already running
        try:
            self._download()
            self._last_error = None
        except Exception as exc:
            self._last_error = str(exc)
            log.warning("corp code download failed: %s", exc)
        finally:
            self._refresh_lock.release()

    @property
    def refreshing(self) -> bool:
        return self._refresh_lock.locked()

    def start_refresh(self) -> None:
        """Download the list in a background thread unless a download is already running."""
        if not self.refreshing:
            threading.Thread(target=self.refresh, name="corp-refresh", daemon=True).start()
            time.sleep(0.05)  # let the thread take the lock so `refreshing` is accurate

    def start_background(self) -> None:
        """Load the disk cache and refresh it in the background when stale."""
        has_cache = self._load_from_disk()
        if not has_cache or time.time() - self._fetched_at > CORP_CACHE_TTL_SECONDS:
            self.start_refresh()

    def ensure(self) -> None:
        """Make the list available, waiting at most TOOL_WAIT_SECONDS for a download."""
        if self._loaded.is_set() or self._load_from_disk():
            if time.time() - self._fetched_at > CORP_CACHE_TTL_SECONDS:
                self.start_refresh()  # serve the stale list meanwhile
            return
        api_key()  # fail fast, with the key message, when no key is configured
        self.start_refresh()
        deadline = time.time() + TOOL_WAIT_SECONDS
        while not self._loaded.is_set() and self.refreshing and time.time() < deadline:
            self._loaded.wait(timeout=1.0)
        if self._loaded.is_set():
            return
        if self.refreshing:
            raise ToolError(
                "회사 고유번호 목록(약 12만 건)을 내려받는 중입니다. 네트워크 상황에 따라 1~4분 걸리니 잠시 후 같은 요청을 다시 보내 주세요. "
                "그동안에도 고유번호(8자리)를 직접 넣는 호출은 바로 처리됩니다."
            )
        raise ToolError(
            "회사 고유번호 목록(corpCode.xml)을 내려받지 못했습니다"
            + (f": {self._last_error}" if self._last_error else "")
            + ". 잠시 후 다시 시도하세요."
        )

    def search(self, query: str, listed_only: bool, limit: int) -> List[Corp]:
        self.ensure()
        q = query.strip()
        with self._lock:
            corps = self._corps
            if re.fullmatch(r"\d{8}", q) and q in self._by_code:
                return [self._by_code[q]]
            if re.fullmatch(r"[0-9A-Za-z]{6}", q) and q.upper() in self._by_stock:
                return [self._by_stock[q.upper()]]
        nq = _normalize_name(q)
        if not nq:
            raise ToolError("검색어가 비어 있습니다.")
        scored = []
        for corp in corps:
            if listed_only and not corp.get("stock_code"):
                continue
            name, eng = corp["_norm"], corp["_norm_eng"]
            if name == nq:
                score = 0
            elif name.startswith(nq):
                score = 1
            elif nq in name:
                score = 2
            elif nq and (eng == nq or eng.startswith(nq)):
                score = 3
            elif len(nq) >= 3 and nq in eng:
                score = 4
            else:
                continue
            scored.append((score, 0 if corp.get("stock_code") else 1, len(name), corp["corp_name"], corp))
        scored.sort(key=lambda item: item[:4])
        return [item[-1] for item in scored[:limit]]

    def resolve(self, value: Any) -> str:
        """Turn a corp_code, stock code or company name into an 8-digit corp_code."""
        text = str(value or "").strip()
        if not text:
            raise ToolError("필수 인자 'corp_code'가 없습니다.")
        if re.fullmatch(r"\d{8}", text):
            return text
        matches = self.search(text, listed_only=False, limit=10)
        if not matches:
            raise ToolError(f"'{text}'에 해당하는 회사를 찾지 못했습니다. dart_search_company로 먼저 고유번호를 확인하세요.")
        if re.fullmatch(r"[0-9A-Za-z]{6}", text) and matches[0].get("stock_code") == text.upper():
            return matches[0]["corp_code"]
        nq = _normalize_name(text)
        exact = [c for c in matches if c["_norm"] == nq]
        exact_listed = [c for c in exact if c.get("stock_code")]
        if len(exact_listed) == 1:
            return exact_listed[0]["corp_code"]
        # An unlisted exact match is used only when no listed company could also be meant
        # (e.g. '삼성' must not silently become an unlisted '주식회사 삼성').
        listed_similar = [c for c in matches if c.get("stock_code") and c["_norm"] != nq]
        if len(exact) == 1 and not listed_similar:
            return exact[0]["corp_code"]
        ordered = exact + [c for c in matches if c not in exact]
        candidates = "; ".join(
            f"{c['corp_name']}(corp_code={c['corp_code']}{', 종목코드 ' + c['stock_code'] if c.get('stock_code') else ', 비상장'})"
            for c in ordered[:8]
        )
        raise ToolError(f"'{text}'로 회사를 하나로 특정할 수 없습니다. 후보: {candidates}. corp_code(8자리)로 다시 요청하세요.")

    def lookup(self, corp_code: str) -> Optional[Corp]:
        with self._lock:
            return self._by_code.get(corp_code)

    @staticmethod
    def public(corp: Corp) -> Dict[str, str]:
        return {k: v for k, v in corp.items() if not k.startswith("_") and v}


CORPS = CorpDirectory()


def resolve_corp_codes(value: Any, maximum: int = 100) -> List[str]:
    if isinstance(value, list):
        items = [str(v).strip() for v in value if str(v).strip()]
    else:
        items = [part.strip() for part in str(value or "").split(",") if part.strip()]
    if not items:
        raise ToolError("필수 인자 'corp_codes'가 없습니다.")
    if len(items) > maximum:
        raise ToolError(f"한 번에 최대 {maximum}개 회사까지 조회할 수 있습니다.")
    return [CORPS.resolve(item) for item in items]


# ---------------------------------------------------------------------------
# Disclosure document text extraction (document.xml)
# ---------------------------------------------------------------------------

_BLOCK_CLOSE = re.compile(
    r"</(P|TITLE|TABLE|TBODY|THEAD|SECTION-\d|LIBRARY|PART|COVER|COVER-TITLE|DOCUMENT-NAME|COMPANY-NAME|FORMULA-VERSION|SUMMARY|CORRECTION|EXTRACTION|IMG-CAPTION|PGBRK|H\d|DIV|LI)\s*>",
    re.I,
)
_CELL_CLOSE = re.compile(r"</(TD|TH|TE|TU)\s*>", re.I)
_ROW_OPEN = re.compile(r"<TR(\s[^>]*)?>", re.I)
_BR = re.compile(r"<BR\s*/?>|<PGBRK[^>]*/?>", re.I)
_TAG = re.compile(r"<[^>]+>")
_DROP_BLOCKS = re.compile(r"<\?xml[^>]*\?>|<!--.*?-->|<IMAGE[^>]*>.*?</IMAGE>|<IMG[^>]*>", re.I | re.S)


def _decode_xml(raw: bytes) -> str:
    head = raw[:200].decode("ascii", "ignore").lower()
    match = re.search(r'encoding="([^"]+)"', head)
    encodings = [match.group(1)] if match else []
    encodings += ["utf-8", "cp949"]
    for enc in encodings:
        try:
            return raw.decode(enc)
        except (LookupError, UnicodeDecodeError):
            continue
    return raw.decode("utf-8", "replace")


def xml_to_text(markup: str) -> str:
    text = _DROP_BLOCKS.sub(" ", markup)
    text = _BR.sub("\n", text)
    text = _ROW_OPEN.sub("\n", text)
    text = _CELL_CLOSE.sub(" | ", text)
    text = re.sub(r"</TR\s*>", "\n", text, flags=re.I)
    text = _BLOCK_CLOSE.sub("\n", text)
    text = _TAG.sub("", text)
    text = html.unescape(text).replace("\xa0", " ").replace("\r", "")
    lines = []
    for line in text.split("\n"):
        line = re.sub(r"[ \t　]+", " ", line).strip()
        line = re.sub(r"(\s*\|\s*)+$", "", line)
        line = re.sub(r"^(\|\s*)+", "", line)
        lines.append(line)
    text = "\n".join(lines)
    return re.sub(r"\n{3,}", "\n\n", text).strip()


def _doc_title(markup: str) -> str:
    match = re.search(r"<DOCUMENT-NAME[^>]*>(.*?)</DOCUMENT-NAME>", markup, re.S | re.I)
    if not match:
        match = re.search(r"<TITLE[^>]*>(.*?)</TITLE>", markup, re.S | re.I)
    return re.sub(r"\s+", " ", _TAG.sub("", html.unescape(match.group(1)))).strip() if match else ""


_doc_lock = threading.Lock()
_doc_memory: Dict[str, List[Dict[str, Any]]] = {}
_doc_jobs: Dict[str, "concurrent.futures.Future[List[Dict[str, Any]]]"] = {}
_doc_pool = concurrent.futures.ThreadPoolExecutor(max_workers=2, thread_name_prefix="doc")


def load_document(rcept_no: str) -> List[Dict[str, Any]]:
    """Return the files in a disclosure as [{name, title, text}], main document first.

    Large filings can take longer to download than a client waits for a tool call, so the
    download runs in the background and a repeated call picks up the finished result.
    """
    with _doc_lock:
        if rcept_no in _doc_memory:
            return _doc_memory[rcept_no]
        job = _doc_jobs.get(rcept_no)
        if job is None or (job.done() and job.exception() is not None):
            api_key()
            job = _doc_pool.submit(_fetch_document, rcept_no)
            _doc_jobs[rcept_no] = job
    try:
        return job.result(timeout=TOOL_WAIT_SECONDS)
    except concurrent.futures.TimeoutError:
        raise ToolError(
            f"공시서류(접수번호 {rcept_no})를 내려받는 중입니다. 용량이 큰 보고서는 1분 이상 걸릴 수 있으니 잠시 후 같은 요청을 다시 보내 주세요."
        ) from None
    finally:
        if job.done():
            with _doc_lock:
                _doc_jobs.pop(rcept_no, None)


def _fetch_document(rcept_no: str) -> List[Dict[str, Any]]:
    doc_dir = cache_dir() / "documents"
    doc_dir.mkdir(exist_ok=True)
    zip_path = doc_dir / f"{rcept_no}.zip"
    if zip_path.exists():
        raw = zip_path.read_bytes()
    else:
        raw = dart_zip("document.xml", {"rcept_no": rcept_no}, timeout=300.0)
        zip_path.write_bytes(raw)
        cached = sorted(doc_dir.glob("*.zip"), key=lambda p: p.stat().st_mtime)
        for old in cached[:-DOC_CACHE_MAX_FILES]:
            old.unlink(missing_ok=True)
    files = []
    with zipfile.ZipFile(io.BytesIO(raw)) as archive:
        for name in archive.namelist():
            if not name.lower().endswith((".xml", ".htm", ".html")):
                continue
            markup = _decode_xml(archive.read(name))
            files.append({"name": name, "title": _doc_title(markup), "text": xml_to_text(markup)})
    files.sort(key=lambda f: (f["name"] != f"{rcept_no}.xml", f["name"]))
    with _doc_lock:
        if len(_doc_memory) >= 5:
            _doc_memory.pop(next(iter(_doc_memory)))
        _doc_memory[rcept_no] = files
    return files


# ---------------------------------------------------------------------------
# Endpoint catalogues
# ---------------------------------------------------------------------------

PERIODIC_ITEMS: Dict[str, str] = {
    "irdsSttus": "증자(감자) 현황",
    "alotMatter": "배당에 관한 사항",
    "tesstkAcqsDspsSttus": "자기주식 취득 및 처분 현황",
    "hyslrSttus": "최대주주 현황",
    "hyslrChgSttus": "최대주주 변동현황",
    "mrhlSttus": "소액주주 현황",
    "exctvSttus": "임원 현황",
    "empSttus": "직원 현황",
    "hmvAuditIndvdlBySttus": "이사·감사의 개인별 보수현황(5억원 이상)",
    "hmvAuditAllSttus": "이사·감사 전체의 보수현황",
    "indvdlByPay": "개인별 보수지급 금액(5억이상 상위5인)",
    "otrCprInvstmntSttus": "타법인 출자현황",
    "stockTotqySttus": "주식의 총수 현황",
    "detScritsIsuAcmslt": "채무증권 발행실적",
    "entrprsBilScritsNrdmpBlce": "기업어음증권 미상환 잔액",
    "srtpdPsndbtNrdmpBlce": "단기사채 미상환 잔액",
    "cprndNrdmpBlce": "회사채 미상환 잔액",
    "newCaplScritsNrdmpBlce": "신종자본증권 미상환 잔액",
    "cndlCaplScritsNrdmpBlce": "조건부 자본증권 미상환 잔액",
    "accnutAdtorNmNdAdtOpinion": "회계감사인의 명칭 및 감사의견",
    "adtServcCnclsSttus": "감사용역 체결현황",
    "accnutAdtorNonAdtServcCnclsSttus": "회계감사인과의 비감사용역 계약체결 현황",
    "outcmpnyDrctrNdChangeSttus": "사외이사 및 그 변동현황",
    "unrstExctvMendngSttus": "미등기임원 보수현황",
    "drctrAdtAllMendngSttusGmtsckConfmAmount": "이사·감사 전체의 보수현황(주주총회 승인금액)",
    "drctrAdtAllMendngSttusMendngPymntamtTyCl": "이사·감사 전체의 보수현황(보수지급금액 - 유형별)",
    "pssrpCptalUseDtls": "공모자금의 사용내역",
    "prvsrpCptalUseDtls": "사모자금의 사용내역",
}

MAJOR_EVENTS: Dict[str, str] = {
    "dfOcr": "부도발생",
    "bsnSp": "영업정지",
    "ctrcvsBgrq": "회생절차 개시신청",
    "dsRsOcr": "해산사유 발생",
    "piicDecsn": "유상증자 결정",
    "fricDecsn": "무상증자 결정",
    "pifricDecsn": "유무상증자 결정",
    "crDecsn": "감자 결정",
    "bnkMngtPcbg": "채권은행 등의 관리절차 개시",
    "bnkMngtPcsp": "채권은행 등의 관리절차 중단",
    "lwstLg": "소송 등의 제기",
    "ovLstDecsn": "해외 증권시장 주권등 상장 결정",
    "ovDlstDecsn": "해외 증권시장 주권등 상장폐지 결정",
    "ovLst": "해외 증권시장 주권등 상장",
    "ovDlst": "해외 증권시장 주권등 상장폐지",
    "cvbdIsDecsn": "전환사채권 발행결정",
    "bdwtIsDecsn": "신주인수권부사채권 발행결정",
    "exbdIsDecsn": "교환사채권 발행결정",
    "wdCocobdIsDecsn": "상각형 조건부자본증권 발행결정",
    "astInhtrfEtcPtbkOpt": "자산양수도(기타), 풋백옵션",
    "tsstkAqDecsn": "자기주식 취득 결정",
    "tsstkDpDecsn": "자기주식 처분 결정",
    "tsstkAqTrctrCnsDecsn": "자기주식취득 신탁계약 체결 결정",
    "tsstkAqTrctrCcDecsn": "자기주식취득 신탁계약 해지 결정",
    "bsnInhDecsn": "영업양수 결정",
    "bsnTrfDecsn": "영업양도 결정",
    "tgastInhDecsn": "유형자산 양수 결정",
    "tgastTrfDecsn": "유형자산 양도 결정",
    "otcprStkInvscrInhDecsn": "타법인 주식 및 출자증권 양수결정",
    "otcprStkInvscrTrfDecsn": "타법인 주식 및 출자증권 양도결정",
    "stkrtbdInhDecsn": "주권 관련 사채권 양수 결정",
    "stkrtbdTrfDecsn": "주권 관련 사채권 양도 결정",
    "cmpMgDecsn": "회사합병 결정",
    "cmpDvDecsn": "회사분할 결정",
    "cmpDvmgDecsn": "회사분할합병 결정",
    "stkExtrDecsn": "주식교환·이전 결정",
}

REGISTRATION_KINDS: Dict[str, str] = {
    "estkRs": "지분증권",
    "bdRs": "채무증권",
    "stkdpRs": "증권예탁증권",
    "mgRs": "합병",
    "extrRs": "주식의포괄적교환·이전",
    "dvRs": "분할",
}

INDICATOR_CLASSES: Dict[str, str] = {
    "M210000": "수익성지표",
    "M220000": "안정성지표",
    "M230000": "성장성지표",
    "M240000": "활동성지표",
}
INDICATOR_ALIASES = {
    "수익성": "M210000", "profitability": "M210000",
    "안정성": "M220000", "stability": "M220000",
    "성장성": "M230000", "growth": "M230000",
    "활동성": "M240000", "activity": "M240000",
}

STATEMENT_DIVS = {"BS": "재무상태표", "IS": "손익계산서", "CIS": "포괄손익계산서", "CF": "현금흐름표", "SCE": "자본변동표"}


def _catalogue(items: Dict[str, str]) -> str:
    return ", ".join(f"{k}={v}" for k, v in items.items())


# ---------------------------------------------------------------------------
# Tool implementations
# ---------------------------------------------------------------------------


def tool_search_company(args: Dict[str, Any]) -> str:
    query = str(require(args, "query"))
    listed_only = bool(args.get("listed_only", False))
    limit = clamp_int(args.get("limit"), "limit", 20, 1, 100)
    note = None
    if args.get("refresh"):
        api_key()
        CORPS.start_refresh()
        note = "회사 목록 갱신을 백그라운드에서 시작했습니다. 1~4분 뒤 다시 검색하면 최신 목록이 반영됩니다."
    matches = CORPS.search(query, listed_only, limit)
    if not matches:
        return f"'{query}'와 일치하는 회사가 없습니다. 띄어쓰기·약칭을 바꾸거나 영문명·종목코드로 다시 검색해 보세요." + (f" ({note})" if note else "")
    rows = []
    for corp in matches:
        row = CORPS.public(corp)
        row["listed"] = bool(corp.get("stock_code"))
        rows.append(row)
    result: Dict[str, Any] = {"query": query, "count": len(rows), "companies": rows}
    if note:
        result["note"] = note
    return render(result)


def tool_company_overview(args: Dict[str, Any]) -> str:
    corp_code = CORPS.resolve(require(args, "corp_code"))
    data = dart_json("company.json", {"corp_code": corp_code})
    if data is None:
        return no_data("기업개황", corp_code=corp_code)
    data = {k: v for k, v in data.items() if k not in ("status", "message") and v not in ("", None)}
    if data.get("corp_cls"):
        data["corp_cls_name"] = CORP_CLS_NAMES.get(data["corp_cls"], data["corp_cls"])
    return render(data)


def tool_search_disclosures(args: Dict[str, Any]) -> str:
    params: Dict[str, Any] = {}
    if args.get("corp_code"):
        params["corp_code"] = CORPS.resolve(args["corp_code"])
    params["bgn_de"] = norm_date(args.get("bgn_de"), "bgn_de")
    params["end_de"] = norm_date(args.get("end_de"), "end_de")
    if params["bgn_de"] is None and params["end_de"] is None:
        end = _now_kst().date()
        params["end_de"] = end.strftime("%Y%m%d")
        params["bgn_de"] = (end - dt.timedelta(days=89 if "corp_code" not in params else 365)).strftime("%Y%m%d")
    for field, pattern in (
        ("last_reprt_at", r"[YN]"),
        ("pblntf_ty", r"[A-J]"),
        ("pblntf_detail_ty", r"[A-J]\d{3}"),
        ("corp_cls", r"[YKNE]"),
        ("sort", r"date|crp|rpt"),
        ("sort_mth", r"asc|desc"),
    ):
        value = args.get(field)
        if value in (None, ""):
            continue
        value = str(value).strip()
        value = value.upper() if field in ("last_reprt_at", "pblntf_ty", "pblntf_detail_ty", "corp_cls") else value.lower()
        if not re.fullmatch(pattern, value):
            raise ToolError(f"{field} 값이 올바르지 않습니다(입력값: {args.get(field)!r}).")
        params[field] = value
    params["page_no"] = clamp_int(args.get("page_no"), "page_no", 1, 1, 100000)
    params["page_count"] = clamp_int(args.get("page_count"), "page_count", 20, 1, 100)
    data = dart_json("list.json", params)
    if data is None:
        return no_data("공시검색", **{k: v for k, v in params.items() if k not in ("page_no", "page_count")})
    items = []
    for row in data.get("list", []):
        row = {k: v for k, v in row.items() if v not in ("", None)}
        if row.get("rcept_no"):
            row["url"] = VIEWER_URL.format(rcept_no=row["rcept_no"])
        items.append(row)
    result = {
        "page_no": data.get("page_no"),
        "page_count": data.get("page_count"),
        "total_count": data.get("total_count"),
        "total_page": data.get("total_page"),
        "period": f"{params.get('bgn_de') or ''}~{params.get('end_de') or ''}",
        "disclosures": items,
    }
    return render(result)


def tool_get_document(args: Dict[str, Any]) -> str:
    rcept_no = re.sub(r"\D", "", str(require(args, "rcept_no")))
    if len(rcept_no) != 14:
        raise ToolError("rcept_no는 14자리 접수번호여야 합니다(예: 20240312000736).")
    files = load_document(rcept_no)
    if not files:
        raise ToolError("공시서류 ZIP에 읽을 수 있는 문서(XML)가 없습니다.")
    file_index = clamp_int(args.get("file_index"), "file_index", 0, 0, len(files) - 1)
    max_chars = clamp_int(args.get("max_chars"), "max_chars", 15000, 1000, MAX_OUTPUT_CHARS - 3000)
    current = files[file_index]
    text = current["text"]
    listing = [
        {"file_index": i, "name": f["name"], "title": f["title"], "chars": len(f["text"])} for i, f in enumerate(files)
    ]
    header = {
        "rcept_no": rcept_no,
        "url": VIEWER_URL.format(rcept_no=rcept_no),
        "files": listing,
        "file_index": file_index,
        "title": current["title"],
        "total_chars": len(text),
    }
    keyword = str(args.get("keyword") or "").strip()
    if keyword:
        context = clamp_int(args.get("context_chars"), "context_chars", 300, 50, 2000)
        targets = range(len(files)) if args.get("file_index") in (None, "") else [file_index]
        hits = []
        occurrences = 0
        lowered_kw = keyword.lower()
        for idx in targets:
            body = files[idx]["text"]
            lowered = body.lower()
            windows: List[List[int]] = []  # [first_match, lo, hi, match_count]; nearby matches share one snippet
            start = 0
            while True:
                pos = lowered.find(lowered_kw, start)
                if pos < 0:
                    break
                occurrences += 1
                lo, hi = max(0, pos - context), min(len(body), pos + len(keyword) + context)
                if windows and lo <= windows[-1][2] and hi - windows[-1][1] <= 4 * context:
                    windows[-1][2] = hi
                    windows[-1][3] += 1
                else:
                    windows.append([pos, lo, hi, 1])
                start = pos + len(keyword)
            for first, lo, hi, count in windows:
                hit: Dict[str, Any] = {"file_index": idx, "offset": first}
                if count > 1:
                    hit["matches_in_snippet"] = count
                hit["snippet"] = body[lo:hi].replace("\n", " ⏎ ")
                hits.append(hit)
        header.pop("title")
        header.pop("total_chars")
        header.pop("file_index")
        header["keyword"] = keyword
        header["match_count"] = occurrences
        header["snippet_count"] = len(hits)
        out_hits, budget = [], max_chars
        for hit in hits:
            budget -= len(hit["snippet"]) + 40
            if budget < 0:
                break
            out_hits.append(hit)
        header["matches"] = out_hits
        if len(out_hits) < len(hits):
            header["note"] = (
                f"문맥 {len(hits)}곳 중 {len(out_hits)}곳만 표시했습니다. 키워드를 구체화하거나 file_index를 지정하세요. "
                "특정 위치 전문은 keyword 없이 file_index·offset으로 읽을 수 있습니다."
            )
        return render(header)
    offset = clamp_int(args.get("offset"), "offset", 0, 0, max(0, len(text)))
    chunk = text[offset : offset + max_chars]
    header["offset"] = offset
    if offset + len(chunk) < len(text):
        header["next_offset"] = offset + len(chunk)
    return render(header) + "\n\n----- 본문 -----\n" + chunk


def _rows_result(data: Dict[str, Any], args: Dict[str, Any], default_limit: int, extra: Dict[str, Any],
                 sort_key: Optional[Callable[[Dict[str, Any]], Any]] = None, reverse: bool = False,
                 drop_values: Tuple[Any, ...] = ("", None)) -> str:
    rows = data.get("list") or []
    if sort_key:
        rows = sorted(rows, key=sort_key, reverse=reverse)
    offset = clamp_int(args.get("offset"), "offset", 0, 0, 10**7)
    limit = clamp_int(args.get("limit"), "limit", default_limit, 1, 1000)
    page, meta = paginate(rows, offset, limit)
    common, trimmed = compact_rows(page, drop_values)
    result = dict(extra)
    result.update(meta)
    if common:
        result["common"] = common
    result["rows"] = trimmed
    return render(result)


def tool_periodic_report_info(args: Dict[str, Any]) -> str:
    corp_code = CORPS.resolve(require(args, "corp_code"))
    year = norm_year(require(args, "bsns_year"))
    reprt_code = norm_reprt_code(require(args, "reprt_code"))
    item = pick_choice(require(args, "item"), "item", PERIODIC_ITEMS)
    data = dart_json(f"{item}.json", {"corp_code": corp_code, "bsns_year": year, "reprt_code": reprt_code})
    label = f"{PERIODIC_ITEMS[item]} / {year} {REPRT_CODES[reprt_code]}"
    if data is None:
        return no_data(label, corp_code=corp_code)
    return _rows_result(data, args, 100, {"item": item, "label": label})


def tool_key_accounts(args: Dict[str, Any]) -> str:
    codes = resolve_corp_codes(require(args, "corp_codes"))
    year = norm_year(require(args, "bsns_year"))
    reprt_code = norm_reprt_code(require(args, "reprt_code"))
    endpoint = "fnlttSinglAcnt.json" if len(codes) == 1 else "fnlttMultiAcnt.json"
    data = dart_json(endpoint, {"corp_code": ",".join(codes), "bsns_year": year, "reprt_code": reprt_code})
    label = f"주요계정 / {year} {REPRT_CODES[reprt_code]}"
    if data is None:
        return no_data(label, corp_codes=",".join(codes))
    fs_div = str(args.get("fs_div") or "").upper()
    if fs_div in ("CFS", "OFS"):
        data["list"] = [r for r in data.get("list", []) if r.get("fs_div") == fs_div]
    return _rows_result(data, args, 200, {"label": label, "fs_div_legend": "CFS=연결, OFS=별도"})


def tool_financial_statements(args: Dict[str, Any]) -> str:
    corp_code = CORPS.resolve(require(args, "corp_code"))
    year = norm_year(require(args, "bsns_year"))
    reprt_code = norm_reprt_code(require(args, "reprt_code"))
    fs_div = str(args.get("fs_div") or "CFS").upper()
    if fs_div not in ("CFS", "OFS"):
        raise ToolError("fs_div는 CFS(연결) 또는 OFS(별도)여야 합니다.")
    data = dart_json(
        "fnlttSinglAcntAll.json", {"corp_code": corp_code, "bsns_year": year, "reprt_code": reprt_code, "fs_div": fs_div}
    )
    label = f"전체 재무제표({'연결' if fs_div == 'CFS' else '별도'}) / {year} {REPRT_CODES[reprt_code]}"
    if data is None:
        hint = " 연결재무제표가 없는 회사라면 fs_div='OFS'로 다시 요청하세요." if fs_div == "CFS" else ""
        return no_data(label, corp_code=corp_code) + hint
    rows = data.get("list", [])
    sj_div = str(args.get("sj_div") or "").upper()
    if sj_div:
        if sj_div not in STATEMENT_DIVS:
            raise ToolError(f"sj_div는 {_catalogue(STATEMENT_DIVS)} 중 하나여야 합니다.")
        rows = [r for r in rows if r.get("sj_div") == sj_div]
    keyword = str(args.get("account_keyword") or "").strip()
    if keyword:
        rows = [r for r in rows if keyword in (r.get("account_nm") or "") or keyword.lower() in (r.get("account_id") or "").lower()]
    data["list"] = rows
    return _rows_result(data, args, 150, {"label": label, "sj_div_legend": _catalogue(STATEMENT_DIVS)},
                        drop_values=("", None, "-"))


def tool_financial_indicators(args: Dict[str, Any]) -> str:
    codes = resolve_corp_codes(require(args, "corp_codes"))
    year = norm_year(require(args, "bsns_year"))
    reprt_code = norm_reprt_code(require(args, "reprt_code"))
    idx = pick_choice(require(args, "idx_cl_code"), "idx_cl_code", INDICATOR_CLASSES, INDICATOR_ALIASES)
    endpoint = "fnlttSinglIndx.json" if len(codes) == 1 else "fnlttCmpnyIndx.json"
    data = dart_json(endpoint, {"corp_code": ",".join(codes), "bsns_year": year, "reprt_code": reprt_code, "idx_cl_code": idx})
    label = f"{INDICATOR_CLASSES[idx]} / {year} {REPRT_CODES[reprt_code]}"
    if data is None:
        return no_data(label, corp_codes=",".join(codes)) + " (주요 재무지표 API는 최근 사업연도 위주로 제공됩니다.)"
    return _rows_result(data, args, 200, {"label": label})


def tool_ownership_reports(args: Dict[str, Any]) -> str:
    corp_code = CORPS.resolve(require(args, "corp_code"))
    kinds = {"major": "majorstock", "executive": "elestock"}
    labels = {"major": "대량보유 상황보고(5% 보고)", "executive": "임원·주요주주 소유보고"}
    report_type = str(args.get("report_type") or "major").strip().lower()
    aliases = {"majorstock": "major", "대량보유": "major", "5%": "major", "elestock": "executive", "임원": "executive", "임원·주요주주": "executive"}
    report_type = aliases.get(report_type, report_type)
    if report_type not in kinds:
        raise ToolError("report_type은 'major'(대량보유 상황보고) 또는 'executive'(임원·주요주주 소유보고)여야 합니다.")
    data = dart_json(f"{kinds[report_type]}.json", {"corp_code": corp_code})
    if data is None:
        return no_data(labels[report_type], corp_code=corp_code)
    for row in data.get("list", []):
        if row.get("rcept_no"):
            row["url"] = VIEWER_URL.format(rcept_no=row["rcept_no"])
    return _rows_result(
        data, args, 50, {"label": labels[report_type], "order": "최근 접수순"},
        sort_key=lambda r: (r.get("rcept_dt") or "", r.get("rcept_no") or ""), reverse=True,
    )


def _date_range(args: Dict[str, Any], default_days: int) -> Tuple[str, str]:
    end = norm_date(args.get("end_de"), "end_de") or _now_kst().strftime("%Y%m%d")
    bgn = norm_date(args.get("bgn_de"), "bgn_de")
    if not bgn:
        bgn = (dt.datetime.strptime(end, "%Y%m%d") - dt.timedelta(days=default_days)).strftime("%Y%m%d")
    if bgn > end:
        raise ToolError("bgn_de가 end_de보다 늦습니다.")
    return bgn, end


def tool_major_event_reports(args: Dict[str, Any]) -> str:
    corp_code = CORPS.resolve(require(args, "corp_code"))
    event = pick_choice(require(args, "event"), "event", MAJOR_EVENTS)
    bgn, end = _date_range(args, 365 * 3)
    data = dart_json(f"{event}.json", {"corp_code": corp_code, "bgn_de": bgn, "end_de": end})
    label = f"주요사항보고서 - {MAJOR_EVENTS[event]}"
    if data is None:
        return no_data(label, corp_code=corp_code, period=f"{bgn}~{end}")
    for row in data.get("list", []):
        if row.get("rcept_no"):
            row["url"] = VIEWER_URL.format(rcept_no=row["rcept_no"])
    return _rows_result(data, args, 50, {"label": label, "period": f"{bgn}~{end}"})


def tool_registration_statements(args: Dict[str, Any]) -> str:
    corp_code = CORPS.resolve(require(args, "corp_code"))
    kind_aliases = {"equity": "estkRs", "debt": "bdRs", "depositary": "stkdpRs", "merger": "mgRs",
                    "exchange": "extrRs", "split": "dvRs", "spin-off": "dvRs"}
    kind = pick_choice(require(args, "kind"), "kind", REGISTRATION_KINDS, kind_aliases)
    bgn, end = _date_range(args, 365 * 3)
    data = dart_json(f"{kind}.json", {"corp_code": corp_code, "bgn_de": bgn, "end_de": end})
    label = f"증권신고서 - {REGISTRATION_KINDS[kind]}"
    if data is None:
        return no_data(label, corp_code=corp_code, period=f"{bgn}~{end}")
    if "group" in data:
        groups = []
        for group in data.get("group", []):
            common, rows = compact_rows(group.get("list", []))
            entry: Dict[str, Any] = {"title": group.get("title")}
            if common:
                entry["common"] = common
            entry["rows"] = rows
            groups.append(entry)
        return render({"label": label, "period": f"{bgn}~{end}", "groups": groups})
    return _rows_result(data, args, 50, {"label": label, "period": f"{bgn}~{end}"})


def tool_raw_request(args: Dict[str, Any]) -> str:
    endpoint = str(require(args, "endpoint")).strip()
    endpoint = re.sub(r"^https?://opendart\.fss\.or\.kr/api/", "", endpoint)
    if not endpoint.endswith(".json"):
        endpoint += ".json"
    if not re.fullmatch(r"[A-Za-z0-9]+\.json", endpoint):
        raise ToolError("endpoint는 OpenDART JSON API 이름이어야 합니다(예: 'alotMatter' 또는 'list.json').")
    params = args.get("params") or {}
    if not isinstance(params, dict):
        raise ToolError("params는 객체여야 합니다(예: {\"corp_code\": \"00126380\"}).")
    params = {str(k): str(v) for k, v in params.items() if str(k) != "crtfc_key"}
    if params.get("corp_code") and not re.fullmatch(r"\d{8}(,\d{8})*", params["corp_code"]):
        params["corp_code"] = ",".join(resolve_corp_codes(params["corp_code"]))
    data = dart_json(endpoint, params)
    if data is None:
        return no_data(endpoint, **params)
    data = {k: v for k, v in data.items() if k not in ("status", "message")}
    if isinstance(data.get("list"), list):
        return _rows_result(data, args, 100, {"endpoint": endpoint, **{k: v for k, v in data.items() if k != "list"}})
    return render(data)


# ---------------------------------------------------------------------------
# Tool registry (names, schemas, descriptions)
# ---------------------------------------------------------------------------

CORP_CODE_PROP = {
    "type": "string",
    "description": "회사 고유번호(8자리, 예: 00126380). 종목코드(6자리, 예: 005930)나 정확한 회사명(예: 삼성전자)도 받으며, 하나로 특정되지 않으면 후보를 돌려줍니다.",
}
CORP_CODES_PROP = {
    "description": "회사 고유번호 목록. 배열 또는 쉼표로 구분한 문자열(최대 100개). 각 값에 종목코드나 회사명도 사용할 수 있습니다. 1개면 단일회사 API, 여러 개면 다중회사 API를 호출합니다.",
    "anyOf": [{"type": "string"}, {"type": "array", "items": {"type": "string"}, "maxItems": 100}],
}
YEAR_PROP = {"type": "string", "description": "사업연도 4자리(2015년 이후). 예: '2024'", "pattern": r"^\d{4}$"}
REPRT_PROP = {
    "type": "string",
    "description": "보고서 코드: 11011=사업보고서, 11012=반기보고서, 11013=1분기보고서, 11014=3분기보고서. '사업보고서', '반기', '1분기', '3분기'도 허용.",
}
OFFSET_PROP = {"type": "integer", "minimum": 0, "description": "결과 행 시작 위치(페이지네이션, 기본 0). 응답의 next_offset 값을 그대로 넣으면 다음 페이지를 받습니다."}


def limit_prop(default: int) -> Dict[str, Any]:
    return {"type": "integer", "minimum": 1, "maximum": 1000, "description": f"반환할 최대 행 수(기본 {default})."}


DATE_RANGE_PROPS = {
    "bgn_de": {"type": "string", "description": "검색 시작일 YYYYMMDD(기본: end_de로부터 3년 전)."},
    "end_de": {"type": "string", "description": "검색 종료일 YYYYMMDD(기본: 오늘)."},
}

READ_ONLY = {"readOnlyHint": True, "destructiveHint": False, "idempotentHint": True, "openWorldHint": True}

TOOLS: List[Dict[str, Any]] = [
    {
        "name": "dart_search_company",
        "title": "DART 회사 검색(고유번호 조회)",
        "description": (
            "회사명(일부)·영문명·종목코드로 OpenDART 회사 고유번호(corp_code, 8자리)를 찾습니다. 다른 DART 도구는 대부분 corp_code가 필요하므로 "
            "회사를 특정할 때 먼저 사용하세요. 상장사가 먼저 정렬됩니다. 처음 호출 시 전체 회사 목록(약 12만 건)을 내려받느라 1분 남짓 걸릴 수 있습니다."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "query": {"type": "string", "description": "회사명 일부(예: '셀트리온', '한미약품'), 영문명, 종목코드 6자리(예: '068270') 또는 고유번호 8자리."},
                "listed_only": {"type": "boolean", "description": "true면 상장회사(종목코드 보유)만 검색합니다. 기본 false."},
                "limit": {"type": "integer", "minimum": 1, "maximum": 100, "description": "최대 결과 수(기본 20)."},
                "refresh": {"type": "boolean", "description": "true면 회사 목록 캐시를 지금 새로 내려받습니다(신규 상장·상호변경 반영용)."},
            },
            "required": ["query"],
        },
        "handler": tool_search_company,
    },
    {
        "name": "dart_get_company_overview",
        "title": "DART 기업개황",
        "description": "기업개황(정식 회사명, 영문명, 종목코드, 대표자, 법인구분, 법인등록번호, 사업자등록번호, 주소, 홈페이지, 업종코드, 설립일, 결산월 등)을 조회합니다.",
        "inputSchema": {"type": "object", "properties": {"corp_code": CORP_CODE_PROP}, "required": ["corp_code"]},
        "handler": tool_company_overview,
    },
    {
        "name": "dart_search_disclosures",
        "title": "DART 공시 검색",
        "description": (
            "공시 목록을 검색합니다(보고서명, 접수번호 rcept_no, 제출인, 접수일, 비고, DART 뷰어 URL). 회사·기간·공시유형으로 거를 수 있습니다. "
            "corp_code 없이 검색하면 기간이 최대 3개월로 제한됩니다. 기간을 비우면 최근 1년(회사 지정 시) 또는 최근 90일(전체)을 검색합니다. "
            "공시유형(pblntf_ty): A=정기공시, B=주요사항보고, C=발행공시, D=지분공시, E=기타공시, F=외부감사관련, G=펀드공시, H=자산유동화, I=거래소공시, J=공정위공시. "
            "비고(rm): 유=유가증권, 코=코스닥, 넥=코넥스, 채=채권상장, 공=공정위 공시, 연=연결, 정=정정, 철=철회. "
            "본문은 rcept_no로 dart_get_disclosure_document를 호출해 읽습니다."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "corp_code": CORP_CODE_PROP,
                "bgn_de": {"type": "string", "description": "검색 시작 접수일 YYYYMMDD."},
                "end_de": {"type": "string", "description": "검색 종료 접수일 YYYYMMDD(기본: 오늘)."},
                "pblntf_ty": {"type": "string", "enum": list("ABCDEFGHIJ"), "description": "공시유형(설명 참고)."},
                "pblntf_detail_ty": {"type": "string", "description": "공시 상세유형 코드. 예: A001=사업보고서, A002=반기보고서, A003=분기보고서, B001=주요사항보고서, C001=증권신고(지분증권), D001=주식등의대량보유상황보고서, D002=임원·주요주주특정증권등소유상황보고서, F001=감사보고서, I001=수시공시."},
                "corp_cls": {"type": "string", "enum": ["Y", "K", "N", "E"], "description": "법인구분: Y=유가증권, K=코스닥, N=코넥스, E=기타."},
                "last_reprt_at": {"type": "string", "enum": ["Y", "N"], "description": "Y면 정정 전 보고서를 제외하고 최종보고서만 검색(기본 N)."},
                "sort": {"type": "string", "enum": ["date", "crp", "rpt"], "description": "정렬 기준: date=접수일자(기본), crp=회사명, rpt=보고서명."},
                "sort_mth": {"type": "string", "enum": ["asc", "desc"], "description": "정렬 방향(기본 desc)."},
                "page_no": {"type": "integer", "minimum": 1, "description": "페이지 번호(기본 1)."},
                "page_count": {"type": "integer", "minimum": 1, "maximum": 100, "description": "페이지당 건수(기본 20, 최대 100)."},
            },
        },
        "handler": tool_search_disclosures,
    },
    {
        "name": "dart_get_disclosure_document",
        "title": "DART 공시서류 원문 읽기",
        "description": (
            "접수번호(rcept_no)로 공시서류 원본(사업보고서, 주요사항보고서, 감사보고서 등)을 내려받아 텍스트로 반환합니다. 본문이 길면 offset/max_chars로 나눠 읽고, "
            "keyword를 주면 해당 단어가 나오는 위치와 앞뒤 문맥만 돌려줍니다(예: '소송', '특수관계자', '임상'). 첨부서류는 files 목록의 file_index로 지정합니다."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "rcept_no": {"type": "string", "description": "14자리 접수번호(예: 20240312000736). dart_search_disclosures 결과의 rcept_no."},
                "keyword": {"type": "string", "description": "본문 검색어. 지정하면 일치 위치(offset)와 문맥 스니펫만 반환합니다. file_index를 생략하면 모든 파일에서 찾습니다."},
                "context_chars": {"type": "integer", "minimum": 50, "maximum": 2000, "description": "keyword 검색 시 앞뒤로 보여줄 글자 수(기본 300)."},
                "file_index": {"type": "integer", "minimum": 0, "description": "읽을 파일 번호(기본 0 = 본문). 응답의 files 목록 참고."},
                "offset": {"type": "integer", "minimum": 0, "description": "본문 읽기 시작 위치(글자 단위, 기본 0). next_offset을 넣으면 이어서 읽습니다."},
                "max_chars": {"type": "integer", "minimum": 1000, "maximum": 27000, "description": "한 번에 반환할 최대 글자 수(기본 15000)."},
            },
            "required": ["rcept_no"],
        },
        "handler": tool_get_document,
    },
    {
        "name": "dart_get_periodic_report_info",
        "title": "DART 정기보고서 주요정보",
        "description": (
            "사업·반기·분기보고서의 정형화된 항목을 조회합니다. item 값: " + _catalogue(PERIODIC_ITEMS) + "."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "corp_code": CORP_CODE_PROP,
                "bsns_year": YEAR_PROP,
                "reprt_code": REPRT_PROP,
                "item": {"type": "string", "enum": list(PERIODIC_ITEMS), "description": "조회 항목(설명의 목록 참고)."},
                "offset": OFFSET_PROP,
                "limit": limit_prop(100),
            },
            "required": ["corp_code", "bsns_year", "reprt_code", "item"],
        },
        "handler": tool_periodic_report_info,
    },
    {
        "name": "dart_get_key_financial_accounts",
        "title": "DART 주요 재무계정",
        "description": (
            "한 회사 또는 여러 회사의 주요 재무계정(자산총계, 부채총계, 자본총계, 매출액, 영업이익, 당기순이익 등 당기·전기·전전기 금액)을 조회합니다. "
            "여러 회사를 비교할 때 유용합니다. 전체 계정과목이 필요하면 dart_get_financial_statements를 사용하세요."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "corp_codes": CORP_CODES_PROP,
                "bsns_year": YEAR_PROP,
                "reprt_code": REPRT_PROP,
                "fs_div": {"type": "string", "enum": ["CFS", "OFS"], "description": "CFS=연결, OFS=별도만 남깁니다(생략 시 둘 다)."},
                "offset": OFFSET_PROP,
                "limit": limit_prop(200),
            },
            "required": ["corp_codes", "bsns_year", "reprt_code"],
        },
        "handler": tool_key_accounts,
    },
    {
        "name": "dart_get_financial_statements",
        "title": "DART 전체 재무제표",
        "description": (
            "단일회사의 전체 재무제표(XBRL 기반 모든 계정과목)를 조회합니다. sj_div로 재무상태표(BS)·손익계산서(IS)·포괄손익계산서(CIS)·현금흐름표(CF)·자본변동표(SCE)를 고르고, "
            "account_keyword로 계정명을 거를 수 있습니다(예: '연구개발', '매출'). 금액 단위는 원(currency 참고)."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "corp_code": CORP_CODE_PROP,
                "bsns_year": YEAR_PROP,
                "reprt_code": REPRT_PROP,
                "fs_div": {"type": "string", "enum": ["CFS", "OFS"], "description": "CFS=연결재무제표(기본), OFS=별도(개별)재무제표."},
                "sj_div": {"type": "string", "enum": list(STATEMENT_DIVS), "description": "재무제표 구분 필터(생략 시 전체)."},
                "account_keyword": {"type": "string", "description": "계정명(account_nm) 또는 계정ID에 포함된 단어로 필터."},
                "offset": OFFSET_PROP,
                "limit": limit_prop(150),
            },
            "required": ["corp_code", "bsns_year", "reprt_code"],
        },
        "handler": tool_financial_statements,
    },
    {
        "name": "dart_get_financial_indicators",
        "title": "DART 주요 재무지표",
        "description": (
            "한 회사 또는 여러 회사의 주요 재무지표를 조회합니다. idx_cl_code: M210000=수익성(영업이익률·ROE 등), M220000=안정성(부채비율·유동비율 등), "
            "M230000=성장성(매출액증가율 등), M240000=활동성(총자산회전율 등). 최근 사업연도 위주로 제공됩니다(대략 2023년 이후)."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "corp_codes": CORP_CODES_PROP,
                "bsns_year": YEAR_PROP,
                "reprt_code": REPRT_PROP,
                "idx_cl_code": {"type": "string", "enum": list(INDICATOR_CLASSES), "description": "지표 분류 코드(설명 참고)."},
                "offset": OFFSET_PROP,
                "limit": limit_prop(200),
            },
            "required": ["corp_codes", "bsns_year", "reprt_code", "idx_cl_code"],
        },
        "handler": tool_financial_indicators,
    },
    {
        "name": "dart_get_ownership_reports",
        "title": "DART 지분공시(대량보유·임원 소유)",
        "description": (
            "지분공시 종합정보를 조회합니다. report_type='major'는 주식등의 대량보유상황보고(5% 보고: 보고자, 보유주식수·비율, 증감, 보고사유), "
            "'executive'는 임원·주요주주 특정증권등 소유상황보고(임원명, 직위, 소유주식수·비율과 증감)입니다. 최근 접수순으로 정렬합니다."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "corp_code": CORP_CODE_PROP,
                "report_type": {"type": "string", "enum": ["major", "executive"], "description": "major=대량보유 상황보고(기본), executive=임원·주요주주 소유보고."},
                "offset": OFFSET_PROP,
                "limit": limit_prop(50),
            },
            "required": ["corp_code"],
        },
        "handler": tool_ownership_reports,
    },
    {
        "name": "dart_get_major_event_reports",
        "title": "DART 주요사항보고서",
        "description": "주요사항보고서의 정형화된 내용을 기간별로 조회합니다. event 값: " + _catalogue(MAJOR_EVENTS) + ".",
        "inputSchema": {
            "type": "object",
            "properties": {
                "corp_code": CORP_CODE_PROP,
                "event": {"type": "string", "enum": list(MAJOR_EVENTS), "description": "주요사항 유형(설명의 목록 참고)."},
                **DATE_RANGE_PROPS,
                "offset": OFFSET_PROP,
                "limit": limit_prop(50),
            },
            "required": ["corp_code", "event"],
        },
        "handler": tool_major_event_reports,
    },
    {
        "name": "dart_get_registration_statements",
        "title": "DART 증권신고서 주요정보",
        "description": "증권신고서의 주요 내용(일반사항, 증권의 종류, 인수인정보, 자금의 사용목적 등)을 기간별로 조회합니다. kind 값: " + _catalogue(REGISTRATION_KINDS) + ".",
        "inputSchema": {
            "type": "object",
            "properties": {
                "corp_code": CORP_CODE_PROP,
                "kind": {"type": "string", "enum": list(REGISTRATION_KINDS), "description": "증권신고서 종류(설명의 목록 참고)."},
                **DATE_RANGE_PROPS,
                "offset": OFFSET_PROP,
                "limit": limit_prop(50),
            },
            "required": ["corp_code", "kind"],
        },
        "handler": tool_registration_statements,
    },
    {
        "name": "dart_api_request",
        "title": "DART API 직접 호출",
        "description": (
            "다른 도구로 다루지 않는 OpenDART JSON API를 이름으로 직접 호출합니다(인증키는 자동으로 붙습니다). 예: endpoint='xbrlTaxonomy', params={'sj_div': 'BS1'}. "
            "가능하면 전용 도구를 먼저 사용하세요."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "endpoint": {"type": "string", "description": "API 이름(예: 'alotMatter' 또는 'alotMatter.json')."},
                "params": {"type": "object", "additionalProperties": {"type": ["string", "number"]}, "description": "요청 파라미터(crtfc_key 제외)."},
                "offset": OFFSET_PROP,
                "limit": limit_prop(100),
            },
            "required": ["endpoint"],
        },
        "handler": tool_raw_request,
    },
]

TOOL_INDEX = {tool["name"]: tool for tool in TOOLS}


def tool_listing() -> List[Dict[str, Any]]:
    listing = []
    for tool in TOOLS:
        listing.append(
            {
                "name": tool["name"],
                "title": tool["title"],
                "description": tool["description"],
                "inputSchema": tool["inputSchema"],
                "annotations": {"title": tool["title"], **READ_ONLY},
            }
        )
    return listing


# ---------------------------------------------------------------------------
# JSON-RPC / MCP stdio transport
# ---------------------------------------------------------------------------

INSTRUCTIONS = (
    "금융감독원 전자공시시스템(DART)의 OpenDART API 도구입니다. 회사를 특정할 때는 dart_search_company로 corp_code를 먼저 확인하세요. "
    "공시 목록은 dart_search_disclosures, 원문은 dart_get_disclosure_document(rcept_no)로 읽습니다. 정형 데이터는 정기보고서 항목, 재무제표, "
    "재무지표, 지분공시, 주요사항보고서, 증권신고서 도구를 사용합니다. 모든 도구는 읽기 전용입니다. 답변에는 근거 공시의 보고서명·접수일·URL을 함께 제시하세요."
)


class StdioServer:
    def __init__(self) -> None:
        self._out = sys.stdout.buffer
        self._write_lock = threading.Lock()
        self._pool = concurrent.futures.ThreadPoolExecutor(max_workers=4, thread_name_prefix="tool")
        sys.stdout = sys.stderr  # nothing but protocol messages may reach the real stdout

    def send(self, message: Dict[str, Any]) -> None:
        data = (json.dumps(message, ensure_ascii=False) + "\n").encode("utf-8")
        with self._write_lock:
            self._out.write(data)
            self._out.flush()

    def reply(self, msg_id: Any, result: Dict[str, Any]) -> None:
        self.send({"jsonrpc": "2.0", "id": msg_id, "result": result})

    def error(self, msg_id: Any, code: int, message: str) -> None:
        self.send({"jsonrpc": "2.0", "id": msg_id, "error": {"code": code, "message": message}})

    def run_tool(self, msg_id: Any, name: str, arguments: Dict[str, Any]) -> None:
        tool = TOOL_INDEX[name]
        try:
            text = tool["handler"](arguments)
            is_error = False
        except ToolError as exc:
            text, is_error = str(exc), True
        except Exception as exc:  # unexpected bug: report it instead of crashing the server
            log.exception("tool %s failed", name)
            text, is_error = f"내부 오류: {type(exc).__name__}: {exc}", True
        self.reply(msg_id, {"content": [{"type": "text", "text": text}], "isError": is_error})

    def handle(self, message: Any) -> None:
        if not isinstance(message, dict) or message.get("jsonrpc") != "2.0":
            self.error(None, -32600, "Invalid Request")
            return
        method = message.get("method")
        msg_id = message.get("id")
        params = message.get("params") or {}
        if method is None:
            return  # a response to a request we never send
        if msg_id is None:
            return  # notifications (initialized, cancelled, ...) need no reply
        if method == "initialize":
            requested = str(params.get("protocolVersion", ""))
            version = requested if requested in SUPPORTED_PROTOCOL_VERSIONS else SUPPORTED_PROTOCOL_VERSIONS[0]
            self.reply(
                msg_id,
                {
                    "protocolVersion": version,
                    "capabilities": {"tools": {"listChanged": False}},
                    "serverInfo": {"name": SERVER_NAME, "title": "OpenDART (금융감독원 전자공시)", "version": SERVER_VERSION},
                    "instructions": INSTRUCTIONS,
                },
            )
        elif method == "ping":
            self.reply(msg_id, {})
        elif method == "tools/list":
            self.reply(msg_id, {"tools": tool_listing()})
        elif method == "tools/call":
            name = params.get("name")
            arguments = params.get("arguments") or {}
            if name not in TOOL_INDEX:
                self.error(msg_id, -32602, f"Unknown tool: {name}")
            elif not isinstance(arguments, dict):
                self.error(msg_id, -32602, "arguments must be an object")
            else:
                self._pool.submit(self.run_tool, msg_id, name, arguments)
        elif method in ("resources/list", "prompts/list"):
            self.reply(msg_id, {method.split("/")[0]: []})
        elif method == "resources/templates/list":
            self.reply(msg_id, {"resourceTemplates": []})
        else:
            self.error(msg_id, -32601, f"Method not found: {method}")

    def serve(self) -> None:
        stdin = sys.stdin.buffer
        while True:
            line = stdin.readline()
            if not line:
                break
            line = line.strip()
            if not line:
                continue
            try:
                message = json.loads(line.decode("utf-8"))
            except (UnicodeDecodeError, json.JSONDecodeError):
                self.error(None, -32700, "Parse error")
                continue
            for item in message if isinstance(message, list) else [message]:
                try:
                    self.handle(item)
                except Exception as exc:
                    log.exception("failed to handle message")
                    if isinstance(item, dict) and item.get("id") is not None:
                        self.error(item.get("id"), -32603, f"Internal error: {exc}")
        self._pool.shutdown(wait=True)


def main() -> None:
    if os.environ.get("DART_API_KEY", "").strip() and os.environ.get("DART_MCP_PREFETCH", "1") != "0":
        try:
            CORPS.start_background()
        except Exception as exc:
            log.warning("corp list prefetch skipped: %s", exc)
    else:
        try:
            CORPS._load_from_disk()
        except Exception:
            pass
    StdioServer().serve()


if __name__ == "__main__":
    main()
