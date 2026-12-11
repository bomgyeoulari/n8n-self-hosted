#!/usr/bin/env node
/*
 * 내 포트폴리오 — 웹 서버 (의존성 없음, Node 18+)
 * 정적 화면 + 데이터 API + 시세·잔고 새로고침 + ChatGPT(OpenAI Responses API) 중계.
 * 비밀 값(OpenAI·한국투자증권 키)은 서버에만 두고 브라우저로 보내지 않는다. 환경 변수는 .env.example 참고.
 */
"use strict";
const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

loadDotEnv(path.join(__dirname, ".env"));   // lib가 환경 변수를 읽기 전에 불러온다

const store = require("./lib/store");
const market = require("./lib/market");
const ai = require("./lib/ai");
const { refresh, saveHoldings, isRunning } = require("./lib/refresh");

const PORT = +process.env.PORT || 8080;
const PASSWORD = process.env.APP_PASSWORD || "";
const HOST = process.env.HOST || (PASSWORD ? "0.0.0.0" : "127.0.0.1");   // 비밀번호 없이 외부에 열리지 않게
const AUTO = process.env.AUTO_REFRESH === undefined ? "16:10" : process.env.AUTO_REFRESH;  // 평일 KST, 빈 값이면 끔
const PUB = path.join(__dirname, "public");
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon", ".webmanifest": "application/manifest+json" };

function loadDotEnv(file) {
  try {
    for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
      if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
    }
  } catch (e) { /* .env 없음 */ }
}

/* ---------- HTTP 공통 ---------- */
function readBody(req, max) {
  return new Promise((ok, no) => {
    let n = 0; const parts = [];
    req.on("data", c => { n += c.length; if (n > max) { no(Object.assign(new Error("요청이 너무 큽니다"), { status: 413 })); req.destroy(); } else parts.push(c); });
    req.on("end", () => ok(Buffer.concat(parts).toString("utf8")));
    req.on("error", no);
  });
}
async function readJSONBody(req, max = 2e6) {
  const raw = await readBody(req, max);
  try { return JSON.parse(raw || "{}"); } catch (e) { throw Object.assign(new Error("JSON 형식이 아닙니다"), { status: 400 }); }
}
function json(res, code, o) { res.writeHead(code, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }); res.end(JSON.stringify(o)); }

const hits = new Map();
function limited(key, max) {  // 1분 창 단순 제한
  const now = Date.now(), arr = (hits.get(key) || []).filter(t => now - t < 60000);
  arr.push(now); hits.set(key, arr);
  return arr.length > max;
}
function authorized(req) {
  if (!PASSWORD) return true;
  const m = String(req.headers.authorization || "").match(/^Basic (.+)$/);
  if (!m) return false;
  const pw = Buffer.from(m[1], "base64").toString("utf8").split(":").slice(1).join(":");
  const a = crypto.createHash("sha256").update(pw).digest(), b = crypto.createHash("sha256").update(PASSWORD).digest();
  return crypto.timingSafeEqual(a, b);
}
function serveFile(res, file) {
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404, { "content-type": "text/plain; charset=utf-8" }); return res.end("찾을 수 없습니다"); }
    res.writeHead(200, { "content-type": MIME[path.extname(file)] || "application/octet-stream", "cache-control": "no-cache" });
    res.end(buf);
  });
}

/* ---------- 상태 ---------- */
let lastRefresh = null;
function status() {
  const d = store.loadPortfolio() || {};
  return {
    ai: ai.configured(), model: ai.model(), kis: market.kisConfigured(), kisAccounts: market.kisAccounts().length,
    sample: !!d.sample, source: path.basename(store.portfolioSource() || ""), generated_at: d.generated_at || null,
    refreshing: isRunning(), lastRefresh: lastRefresh || d.refresh || null, autoRefresh: AUTO || null,
  };
}

const okUrl = u => { try { const x = new URL(u); return /^https?:$/.test(x.protocol) ? x.href : null; } catch (e) { return null; } };
const cut = (v, n) => String(v == null ? "" : v).slice(0, n);
/* AI가 만든 문장은 <b>만 남기고 나머지 태그는 없앤 뒤 이스케이프한다 */
const onlyB = (v, n) => cut(v, n).replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, "").replace(/<(?!\/?b>)[^>]*>/gi, "")
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/&lt;(\/?)b&gt;/g, "<$1b>");
function sanitizeBriefing(o) {
  return {
    market: (o.market || []).slice(0, 8).map(x => ({ hot: !!x.hot, tag: cut(x.tag, 20), title: cut(x.title, 200), body: onlyB(x.body, 1200), impact: onlyB(x.impact, 600),
      links: (x.links || []).map(l => ({ title: cut(l.title, 120), url: okUrl(l.url) })).filter(l => l.url).slice(0, 3) })),
    recs: (o.recs || []).slice(0, 8).map(x => ({ priority: ["high", "mid", "info"].includes(x.priority) ? x.priority : "info", title: cut(x.title, 200), body: onlyB(x.body, 1200) })),
  };
}

/* ---------- API ---------- */
async function api(req, res, url) {
  const p = url.pathname, m = req.method, ip = req.socket.remoteAddress;
  if (p === "/api/status") return json(res, 200, status());
  if (p === "/api/portfolio") { const d = store.loadPortfolio(); return d ? json(res, 200, d) : json(res, 404, { error: "포트폴리오 데이터가 없습니다" }); }
  if (p === "/api/history") return json(res, 200, store.loadHistory());
  if (p === "/api/state" && m === "GET") return json(res, 200, store.loadState());
  if (p === "/api/state" && m === "PUT") return json(res, 200, store.saveState(await readJSONBody(req, 5e5)));
  if (p === "/api/holdings" && m === "PUT") return json(res, 200, await saveHoldings(await readJSONBody(req)));
  if (p === "/api/refresh" && m === "POST") {
    if (limited(ip + ":rf", 6)) return json(res, 429, { error: "새로고침은 1분에 몇 번만 할 수 있습니다" });
    lastRefresh = await refresh({ metrics: url.searchParams.get("quick") !== "1" });
    return json(res, 200, { refresh: lastRefresh, portfolio: store.loadPortfolio() });
  }
  if (p === "/api/lookup") {
    const code = String(url.searchParams.get("code") || "").toUpperCase();
    if (!/^[0-9A-Z]{6}$/.test(code)) return json(res, 400, { error: "6자리 종목코드를 입력하세요" });
    if (limited(ip + ":lk", 40)) return json(res, 429, { error: "잠시 후 다시 시도하세요" });
    const d = store.loadPortfolio() || {};
    try {
      const s = await market.history(code, 5);
      return json(res, 200, { code, name: s.name || (d.names || {})[code] || code, price: s.closes[s.closes.length - 1], source: s.source });
    } catch (e) {
      if (d.names && d.names[code]) return json(res, 200, { code, name: d.names[code], price: (d.prices || {})[code] || 0, source: "cache" });
      return json(res, 404, { error: `종목 정보를 가져오지 못했습니다: ${e.message}` });
    }
  }
  if (p === "/api/briefing" && m === "POST") {
    if (!ai.configured()) return json(res, 503, { error: "OPENAI_API_KEY가 설정되지 않았습니다" });
    if (limited(ip + ":br", 4)) return json(res, 429, { error: "브리핑은 1분에 몇 번만 만들 수 있습니다" });
    const b = await readJSONBody(req);
    const clean = sanitizeBriefing(await ai.json({ mode: "briefing", context: b.context, web: true }));
    const d = store.loadPortfolio();
    d.market = clean.market; d.recs = clean.recs; d.notes_at = store.kstNow() + " KST";
    store.savePortfolio(d);
    return json(res, 200, { market: d.market, recs: d.recs, notes_at: d.notes_at });
  }
  if (p === "/api/ai" && m === "POST") {
    const lt = req.headers["x-mode"] === "lookthrough";
    if (limited(ip + (lt ? ":lt" : ":ai"), lt ? 120 : 30)) return json(res, 429, { error: "요청이 너무 많습니다. 1분 뒤 다시 시도하세요." });
    if (!ai.configured()) return json(res, 503, { error: "OPENAI_API_KEY가 설정되지 않았습니다. 서버의 .env 파일에 키를 넣고 다시 시작하세요." });
    const b = await readJSONBody(req);
    if (b.mode === "lookthrough" || b.mode === "targets") return json(res, 200, await ai.json(b));
    res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store", "x-accel-buffering": "no" });
    const send = o => res.write(`data: ${JSON.stringify(o)}\n\n`);
    try { await ai.stream(b, send); } catch (e) { send({ type: "error", text: e.message }); }
    send({ type: "done" });
    return res.end();
  }
  return json(res, 404, { error: "없는 API입니다" });
}

const server = http.createServer(async (req, res) => {
  res.setHeader("x-content-type-options", "nosniff");
  res.setHeader("referrer-policy", "no-referrer");
  res.setHeader("x-frame-options", "SAMEORIGIN");
  if (!authorized(req)) { res.writeHead(401, { "www-authenticate": 'Basic realm="portfolio", charset="UTF-8"' }); return res.end("비밀번호가 필요합니다"); }
  const url = new URL(req.url, "http://x");
  try {
    if (url.pathname.startsWith("/api/")) {
      // 같은 출처 요청만 받는다(다른 사이트가 몰래 보내는 쓰기 요청 방지)
      if (req.method !== "GET" && req.headers.origin) {
        let host = ""; try { host = new URL(req.headers.origin).host; } catch (e) { /* 잘못된 Origin */ }
        if (host !== req.headers.host) return json(res, 403, { error: "다른 출처의 요청은 받지 않습니다" });
      }
      return await api(req, res, url);
    }
    if (req.method !== "GET" && req.method !== "HEAD") return json(res, 405, { error: "허용되지 않는 요청" });
    const rel = decodeURIComponent(url.pathname === "/" ? "/index.html" : url.pathname);
    const file = path.normalize(path.join(PUB, rel));
    if (!file.startsWith(PUB + path.sep)) { res.writeHead(403); return res.end(); }
    serveFile(res, file);
  } catch (e) {
    if (!e.status) console.error(e);
    if (!res.headersSent) json(res, e.status || 500, { error: e.status ? e.message : `서버 오류: ${e.message}` }); else res.end();
  }
});

/* ---------- 평일 장 마감 후 자동 새로고침 ---------- */
let autoDone = "";
if (AUTO) setInterval(() => {
  const now = store.kstNow(), dow = new Date(Date.now() + 9 * 3600e3).getUTCDay();
  if (dow === 0 || dow === 6 || now.slice(11) < AUTO || autoDone === now.slice(0, 10)) return;
  autoDone = now.slice(0, 10);
  refresh().then(r => { lastRefresh = r; console.log(`[자동 새로고침] ${now} 시세 ${r.ok}개`); }).catch(e => console.error("[자동 새로고침 실패]", e.message));
}, 60e3).unref();

server.listen(PORT, HOST, () => {
  console.log(`내 포트폴리오: http://${HOST === "0.0.0.0" ? "localhost" : HOST}:${PORT}`);
  console.log(`데이터: ${store.portfolioSource() || "(없음)"}`);
  console.log(ai.configured() ? `ChatGPT 사용 · 모델 ${ai.model()}` : "OPENAI_API_KEY가 없어 ChatGPT 기능은 꺼져 있습니다");
  console.log(market.kisConfigured() ? `한국투자증권 연동 · 계좌 ${market.kisAccounts().length}개` : "한국투자증권 키가 없어 시세는 네이버 금융에서 가져옵니다");
  if (AUTO) console.log(`평일 ${AUTO}(KST) 이후 자동 새로고침`);
  if (!PASSWORD && HOST !== "127.0.0.1") console.log("주의: APP_PASSWORD 없이 외부에 열려 있습니다.");
});
