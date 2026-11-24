#!/usr/bin/env python3
"""헬스케어 규제 데일리 브리핑 — Gemini 일일 실행 스크립트.

1) Gemini + Google 검색으로 리서치 노트 작성
2) 리서치 노트를 대시보드 JSON 스키마로 변환
3) dashboard/data/ 에 판(edition) 저장, index.json 갱신, dashboard/index.html 내장 데이터 갱신
4) (선택) Google Docs 월별 아카이브에 누적 기록

사용:
  GEMINI_API_KEY=... python3 scripts/run_daily.py --edition am
  GEMINI_API_KEY=... python3 scripts/run_daily.py --edition manual   # 수시판
  python3 scripts/run_daily.py --from-json 결과.json                   # Gemini 앱에서 받은 JSON 반영만

환경 변수:
  GEMINI_API_KEY               (필수, Google AI Studio 키)
  GEMINI_MODEL                 (선택, 기본 gemini-2.5-pro — 사용 가능한 최신 모델 ID로 바꾸세요)
  DASHBOARD_URL                (선택, 아카이브 문서에 넣을 대시보드 주소)
  GOOGLE_SERVICE_ACCOUNT_FILE  (선택, Google Docs 기록용 서비스 계정 JSON 경로)
  GDOC_ARCHIVE_IDS             (선택, 월별 문서 ID 맵 JSON. 예: {"2026-11": "문서ID"})
"""
import argparse, datetime as dt, json, os, re, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DASH = os.path.join(ROOT, "dashboard")
DATA = os.path.join(DASH, "data")
WD = ["월", "화", "수", "목", "금", "토", "일"]
KST = dt.timezone(dt.timedelta(hours=9))
EMBED_LIMIT = 60  # dashboard/index.html 에 내장할 최근 판 수


def now_kst():
    return dt.datetime.now(KST)


def read(path):
    with open(path, encoding="utf-8") as f:
        return f.read()


def load_json(path, default):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except FileNotFoundError:
        return default


def plain(s):
    return re.sub(r"\[\[(.+?)\|(.+?)\]\]", r"\1", str(s or "").replace("**", ""))


def area_counts(items):
    out = {str(a): [0, 0] for a in range(1, 6)}
    for it in items:
        a = str(it.get("area"))
        if a in out:
            out[a][0 if it.get("urg") == "now" else 1] += 1
    return out


def index_entry(b):
    d = b["data"]
    return {"id": b["id"], "date": b["date"], "edition": b["edition"], "label": b["label"],
            "createdAt": b["createdAt"], "headline": plain(d.get("headline"))[:200],
            "count": len(d.get("items", [])), "areaCounts": area_counts(d.get("items", []))}


# ---------------------------------------------------------------- Gemini
def gemini_client():
    from google import genai  # pip install google-genai
    return genai.Client(api_key=os.environ["GEMINI_API_KEY"])


def research(client, model, ctx):
    from google.genai import types
    prompt = read(os.path.join(ROOT, "prompts", "research_prompt.md"))
    for k, v in ctx.items():
        prompt = prompt.replace("{{%s}}" % k, v)
    r = client.models.generate_content(
        model=model, contents=prompt,
        config=types.GenerateContentConfig(tools=[types.Tool(google_search=types.GoogleSearch())], temperature=0.2))
    notes = r.text or ""
    try:  # 검색 근거 URL을 노트 끝에 덧붙여 변환 단계에서 링크로 쓰게 함
        chunks = r.candidates[0].grounding_metadata.grounding_chunks or []
        refs = ["- %s | %s" % (c.web.title, c.web.uri) for c in chunks if getattr(c, "web", None)]
        if refs:
            notes += "\n\n## 검색 근거(Google 검색)\n" + "\n".join(refs)
    except Exception:
        pass
    return notes


def to_json(client, model, notes, fixed):
    from google.genai import types
    schema = load_json(os.path.join(ROOT, "schema", "briefing.schema.json"), {})
    schema.pop("$schema", None)
    prompt = read(os.path.join(ROOT, "prompts", "format_prompt.md"))
    for k, v in fixed.items():
        prompt = prompt.replace("{{%s}}" % k, str(v))
    prompt = prompt.replace("{{NOTES}}", notes)
    try:
        cfg = types.GenerateContentConfig(response_mime_type="application/json", response_json_schema=schema,
                                          temperature=0.2, max_output_tokens=65536)
        r = client.models.generate_content(model=model, contents=prompt, config=cfg)
    except (TypeError, ValueError, Exception) as e:  # 구버전 SDK·스키마 미지원 시 스키마를 프롬프트에 넣어 재시도
        print("[warn] 스키마 지정 호출 실패, 일반 JSON 모드로 재시도:", e, file=sys.stderr)
        cfg = types.GenerateContentConfig(response_mime_type="application/json", temperature=0.2, max_output_tokens=65536)
        r = client.models.generate_content(model=model, contents=prompt + "\n\n# JSON 스키마\n" + json.dumps(schema, ensure_ascii=False), config=cfg)
    text = (r.text or "").strip()
    text = re.sub(r"^```(?:json)?\s*|\s*```$", "", text)
    return json.loads(text)


# ---------------------------------------------------------------- 검증·저장
def validate(b):
    errs = []
    try:
        import jsonschema  # pip install jsonschema (선택)
        schema = load_json(os.path.join(ROOT, "schema", "briefing.schema.json"), {})
        for e in jsonschema.Draft202012Validator(schema).iter_errors(b):
            errs.append("%s: %s" % ("/".join(map(str, e.path)), e.message))
    except ImportError:
        pass
    d = b.get("data", {})
    items = d.get("items", [])
    if len(items) < 20:
        errs.append("items가 20건 미만입니다(%d건)" % len(items))
    if sum(1 for i in items if i.get("tier") == 1) != 5:
        errs.append("Tier 1이 5건이 아닙니다")
    if len(d.get("must", [])) != 5:
        errs.append("must가 5개가 아닙니다")
    return errs


def save(b):
    os.makedirs(os.path.join(DATA, "briefings"), exist_ok=True)
    with open(os.path.join(DATA, "briefings", b["id"] + ".json"), "w", encoding="utf-8") as f:
        json.dump(b, f, ensure_ascii=False, indent=1)
    idx = [x for x in load_json(os.path.join(DATA, "index.json"), []) if x.get("id") != b["id"]]
    idx.append(index_entry(b))
    idx.sort(key=lambda x: x["createdAt"], reverse=True)
    with open(os.path.join(DATA, "index.json"), "w", encoding="utf-8") as f:
        json.dump(idx, f, ensure_ascii=False, indent=1)
    rebuild_embed(idx)
    return idx


def rebuild_embed(idx):
    """dashboard/index.html 안의 내장 데이터를 최근 판으로 다시 채움(파일 하나로도 열리게)."""
    path = os.path.join(DASH, "index.html")
    html = read(path)
    eds = []
    for x in idx[:EMBED_LIMIT]:
        b = load_json(os.path.join(DATA, "briefings", x["id"] + ".json"), None)
        if b:
            eds.append({"index": x, "briefing": b})
    blob = json.dumps({"editions": eds}, ensure_ascii=False).replace("<", "\\u003c")
    new = re.sub(r'(<script type="application/json" id="embedded-data">).*?(</script>)',
                 lambda m: m.group(1) + blob + m.group(2), html, count=1, flags=re.S)
    with open(path, "w", encoding="utf-8") as f:
        f.write(new)


def to_markdown(b):
    d = b["data"]; L = []
    L.append("# %s 보건의료·제약·법조 일일 브리핑 (%s)" % (d.get("date", b["date"]), b["label"]))
    L.append("**핵심 한 줄 요약:** " + d.get("headline", ""))
    L.append("\n## 다가오는 주요 일정\n| 일시 | 내용 | 기한 |\n|---|---|---|")
    for r in d.get("schedule", []):
        L.append("| %s | %s | %s |" % (r[0], r[2], r[1]))
    def md(s): return re.sub(r"\[\[(.+?)\|(.+?)\]\]", r"[\1](\2)", str(s or ""))
    names = {"bg": "정책·시장 배경", "issue": "법적 쟁점", "stake": "이해관계자·리스크", "next": "향후 일정·체크포인트"}
    for tier, title in ((1, "Tier 1 · Top 5"), (2, "Tier 2 · 분야별 주요 동향")):
        L.append("\n## " + title)
        for it in [i for i in d.get("items", []) if i.get("tier") == tier]:
            L.append("\n### %s. [%s] %s" % (it["no"], it["badge"], it["title"]))
            for p in it.get("paras", []): L.append(md(p))
            if it.get("summary"): L.append(md(it["summary"]))
            for k, v in it.get("actions", []): L.append("- **실무 액션(%s):** %s" % (k, md(v)))
            if it.get("impl"): L.append("- **실무 시사점:** " + md(it["impl"]))
            for k in ("bg", "issue", "stake", "next"):
                if it.get("analysis", {}).get(k): L.append("- **상세 분석 · %s:** %s" % (names[k], md(it["analysis"][k])))
            if it.get("sources"): L.append("- 원문: " + " · ".join("[%s](%s)" % (t, u) for t, u in it["sources"]))
    L.append("\n## 오늘 반드시 기억할 핵심 5가지")
    for n, (h, t) in enumerate(d.get("must", []), 1):
        L.append("%d. **%s:** %s" % (n, h, md(t)))
    return "\n".join(L)


# ---------------------------------------------------------------- Google Docs (선택)
TOK = re.compile(r"\*\*(.+?)\*\*|\[\[(.+?)\|(.+?)\]\]")


def u16(s):
    return len(s.encode("utf-16-le")) // 2


def parse_markup(s):
    out, bolds, links, pos = "", [], [], 0
    for m in TOK.finditer(s):
        out += s[pos:m.start()]
        if m.group(1) is not None:
            st = u16(out); out += plain(m.group(1)); bolds.append((st, u16(out)))
        else:
            st = u16(out); out += m.group(2); links.append((st, u16(out), m.group(3)))
        pos = m.end()
    out += s[pos:]
    return out, bolds, links


def doc_paragraphs(b, dash_url):
    d = b["data"]; P = []
    names = [("bg", "상세 분석 ① 정책·시장 배경 및 연계 동향:"), ("issue", "상세 분석 ② 핵심 법적·규제 쟁점·조문·판례:"),
             ("stake", "상세 분석 ③ 이해관계자 입장 및 리스크:"), ("next", "상세 분석 ④ 향후 일정 및 실무 대응 체크포인트:")]
    suffix = "" if b["edition"] in ("am", "pm") else " (수시 업데이트 %s)" % b["label"].split()[-1]
    P.append((d.get("date", b["date"]) + " 보건의료·제약·법조 일일 브리핑" + suffix, "h1"))
    P.append(("**핵심 한 줄 요약:** " + d.get("headline", ""), "p"))
    if dash_url:
        P.append(("[[대시보드 보기|%s]]" % dash_url, "p"))
    P.append(("1. 다가오는 주요 일정", "h1"))
    P.append(("2. Tier 1 · 오늘의 Top 5 핵심 심층 브리핑", "h1"))
    for it in [i for i in d["items"] if i["tier"] == 1]:
        P.append(("%d) [%s] %s" % (it["no"], it["badge"], it["title"]), "h2"))
        for p in it.get("paras", []):
            P.append((p, "p"))
        for k, v in it.get("actions", []):
            P.append(("**실무 액션(%s):** %s" % (k, v), "b"))
        for k, lab in names:
            if it.get("analysis", {}).get(k):
                P.append(("**%s** %s" % (lab, it["analysis"][k]), "b"))
        if it.get("sources"):
            P.append(("**원문 보기:** " + " · ".join("[[%s|%s]]" % (t, u) for t, u in it["sources"]), "b"))
    P.append(("3. Tier 2 · 분야별 주요 동향 (상세 내용 포함)", "h1"))
    for it in [i for i in d["items"] if i["tier"] == 2]:
        P.append(("**%d. [%s] %s:** %s" % (it["no"], it["badge"], it["title"], it.get("summary", "")), "b"))
        if it.get("impl"):
            P.append(("**실무 시사점:** " + it["impl"], "b"))
        a = it.get("analysis", {})
        if any(a.values()):
            P.append(("**상세 분석:** " + " ".join("%s %s" % (l, a[k]) for k, l in (("bg", "①"), ("issue", "②"), ("stake", "③"), ("next", "④")) if a.get(k)), "b"))
        if it.get("sources"):
            P.append(("**원문 보기:** " + " · ".join("[[%s|%s]]" % (t, u) for t, u in it["sources"]), "b"))
    P.append(("4. 오늘 반드시 기억할 핵심 내용 5가지 (Must-Remember)", "h1"))
    for h, t in d.get("must", []):
        P.append(("**%s:** %s" % (h, t), "n"))
    return P


def gdoc_append(b, dash_url):
    from google.oauth2 import service_account  # pip install google-api-python-client google-auth
    from googleapiclient.discovery import build
    ids = json.loads(os.environ.get("GDOC_ARCHIVE_IDS") or "{}")
    doc_id = ids.get(b["date"][:7])
    if not doc_id:
        print("[gdoc] %s 월 문서 ID가 GDOC_ARCHIVE_IDS에 없어 건너뜁니다." % b["date"][:7]); return
    creds = service_account.Credentials.from_service_account_file(
        os.environ["GOOGLE_SERVICE_ACCOUNT_FILE"], scopes=["https://www.googleapis.com/auth/documents"])
    docs = build("docs", "v1", credentials=creds)
    doc = docs.documents().get(documentId=doc_id).execute()
    end = doc["body"]["content"][-1]["endIndex"]
    ins = end - 1
    paras = doc_paragraphs(b, dash_url)
    texts, meta, off = [], [], ins + 1
    for m, kind in paras:
        t, bo, li = parse_markup(m)
        texts.append(t); meta.append((off, t, bo, li, kind)); off += u16(t) + 1
    first, last = meta[0][0], meta[-1][0] + u16(meta[-1][1])
    R = [{"insertText": {"location": {"index": ins}, "text": "\n" + "\n".join(texts)}},
         {"deleteParagraphBullets": {"range": {"startIndex": first, "endIndex": last}}},
         {"updateParagraphStyle": {"range": {"startIndex": first, "endIndex": last},
                                   "paragraphStyle": {"namedStyleType": "NORMAL_TEXT", "indentStart": {"magnitude": 0, "unit": "PT"}, "indentFirstLine": {"magnitude": 0, "unit": "PT"}},
                                   "fields": "namedStyleType,indentStart,indentFirstLine"}},
         {"updateTextStyle": {"range": {"startIndex": first, "endIndex": last}, "textStyle": {}, "fields": "bold,italic,underline,link,foregroundColor"}}]
    sched_heading = None
    for s, t, bo, li, kind in meta:
        if kind in ("h1", "h2"):
            R.append({"updateParagraphStyle": {"range": {"startIndex": s, "endIndex": s + u16(t)},
                                               "paragraphStyle": {"namedStyleType": "HEADING_1" if kind == "h1" else "HEADING_2"}, "fields": "namedStyleType"}})
            if t.startswith("1. 다가오는"):
                sched_heading = (s, t)
    i = 0
    while i < len(meta):  # 연속된 글머리표·번호 목록을 한 번에
        kind = meta[i][4]
        if kind in ("b", "n"):
            j = i
            while j + 1 < len(meta) and meta[j + 1][4] == kind:
                j += 1
            R.append({"createParagraphBullets": {"range": {"startIndex": meta[i][0], "endIndex": meta[j][0] + u16(meta[j][1])},
                                                 "bulletPreset": "NUMBERED_DECIMAL_ALPHA_ROMAN" if kind == "n" else "BULLET_DISC_CIRCLE_SQUARE"}})
            i = j + 1
        else:
            i += 1
    color = {"color": {"rgbColor": {"red": 0.067, "green": 0.333, "blue": 0.8}}}
    for s, t, bo, li, kind in meta:
        if kind in ("h1", "h2"):
            continue
        for a, e in bo:
            R.append({"updateTextStyle": {"range": {"startIndex": s + a, "endIndex": s + e}, "textStyle": {"bold": True}, "fields": "bold"}})
        for a, e, url in li:
            R.append({"updateTextStyle": {"range": {"startIndex": s + a, "endIndex": s + e},
                                          "textStyle": {"link": {"url": url}, "underline": True, "foregroundColor": color},
                                          "fields": "link,underline,foregroundColor"}})
    rev = doc["revisionId"]
    res = docs.documents().batchUpdate(documentId=doc_id, body={"requests": R, "writeControl": {"requiredRevisionId": rev}}).execute()
    # 일정 표: 제목 문단 끝에 삽입(첫 배치로 위치가 확정되어 있음)
    sched = [["일시", "주요 일정 및 규제·입법 내용", "기한"]] + [[r[0], r[2], r[1]] for r in b["data"].get("schedule", [])]
    if sched_heading and len(sched) > 1:
        at = sched_heading[0] + u16(sched_heading[1])
        Rn, C = len(sched), 3
        T = [{"insertTable": {"rows": Rn, "columns": C, "location": {"index": at}}},
             {"updateParagraphStyle": {"range": {"startIndex": at + 3 + Rn * (2 * C + 1), "endIndex": at + 4 + Rn * (2 * C + 1)},
                                       "paragraphStyle": {"namedStyleType": "NORMAL_TEXT"}, "fields": "namedStyleType"}}]
        for r in range(Rn - 1, -1, -1):
            for c in range(C - 1, -1, -1):
                if sched[r][c]:
                    T.append({"insertText": {"location": {"index": at + 4 + r * (2 * C + 1) + 2 * c}, "text": sched[r][c]}})
        rev2 = res.get("writeControl", {}).get("requiredRevisionId")
        body = {"requests": T}
        if rev2:
            body["writeControl"] = {"requiredRevisionId": rev2}
        docs.documents().batchUpdate(documentId=doc_id, body=body).execute()
    print("[gdoc] 아카이브 문서에 기록했습니다:", doc_id)


# ---------------------------------------------------------------- main
def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--edition", default="am", choices=["am", "pm", "manual"])
    ap.add_argument("--from-json", help="Gemini 앱 등에서 받은 판 JSON 파일을 반영만 함")
    ap.add_argument("--notes-file", help="리서치 노트를 파일에서 읽음(리서치 단계 건너뜀)")
    ap.add_argument("--skip-gdoc", action="store_true")
    ap.add_argument("--dry-run", action="store_true", help="저장하지 않고 JSON만 출력")
    args = ap.parse_args()
    t = now_kst()
    hhmm = t.strftime("%H:%M")
    edition = "manual-" + t.strftime("%H%M") if args.edition == "manual" else args.edition
    label = {"am": "오전판 ", "pm": "저녁판 "}.get(args.edition, "수시 ") + hhmm
    date = t.strftime("%Y-%m-%d")
    fixed = {"ID": "%s-%s" % (date, edition), "DATE": date, "EDITION": edition, "LABEL": label,
             "CREATED_AT": t.strftime("%Y-%m-%dT%H:%M:00+09:00"),
             "DATE_LABEL": "%s(%s)" % (date, WD[t.weekday()]), "EDITION_TEXT": "%s · %s KST" % (label.split()[0], hhmm)}

    if args.from_json:
        b = load_json(args.from_json, None)
        if isinstance(b, dict) and "briefing" in b:
            b = b["briefing"]
    else:
        idx = load_json(os.path.join(DATA, "index.json"), [])
        prev = load_json(os.path.join(DATA, "briefings", idx[0]["id"] + ".json"), None) if idx else None
        prev_summary = "\n".join("- [%s] %s" % (i.get("badge", ""), i.get("title", "")) for i in (prev or {}).get("data", {}).get("items", [])) or "(없음)"
        window = ("직전 판(%s) 이후" % idx[0]["createdAt"]) if (args.edition == "manual" and idx) else \
                 "직전 24시간(월요일·연휴 직후에는 직전 주말·연휴 포함)"
        model = os.environ.get("GEMINI_MODEL") or "gemini-2.5-pro"
        client = gemini_client()
        if args.notes_file:
            notes = read(args.notes_file)
        else:
            notes = research(client, model, {"TODAY": fixed["DATE_LABEL"] + " " + hhmm, "EDITION": label, "WINDOW": window, "PREV_SUMMARY": prev_summary})
            os.makedirs(os.path.join(ROOT, "out"), exist_ok=True)
            with open(os.path.join(ROOT, "out", fixed["ID"] + ".notes.md"), "w", encoding="utf-8") as f:
                f.write(notes)
        b = to_json(client, model, notes, fixed)
        for k, v in (("id", fixed["ID"]), ("date", date), ("edition", edition), ("label", label), ("createdAt", fixed["CREATED_AT"])):
            b[k] = v

    errs = validate(b)
    if errs:
        print("[warn] 검증 경고:\n  " + "\n  ".join(errs[:20]), file=sys.stderr)
    if args.dry_run:
        print(json.dumps(b, ensure_ascii=False, indent=1)); return
    save(b)
    os.makedirs(os.path.join(ROOT, "out"), exist_ok=True)
    with open(os.path.join(ROOT, "out", b["id"] + ".md"), "w", encoding="utf-8") as f:
        f.write(to_markdown(b))
    if not args.skip_gdoc and os.environ.get("GOOGLE_SERVICE_ACCOUNT_FILE"):
        try:
            gdoc_append(b, os.environ.get("DASHBOARD_URL", ""))
        except Exception as e:
            print("[gdoc] 기록 실패:", e, file=sys.stderr)
    d = b["data"]
    print("저장 완료:", b["id"], "·", len(d["items"]), "건")
    print("한 줄 요약:", plain(d.get("headline")))
    for h, t2 in d.get("must", []):
        print("-", h + ":", plain(t2))


if __name__ == "__main__":
    main()
