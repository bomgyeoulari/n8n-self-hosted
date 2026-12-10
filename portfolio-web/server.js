#!/usr/bin/env node
/*
 * 포트폴리오 웹 — 정적 페이지 + ChatGPT(OpenAI Responses API) 중계 서버
 * 의존성 없음(Node 18+ 내장 fetch 사용). OpenAI 키는 서버에만 두고 브라우저로 내보내지 않는다.
 *
 * 환경 변수
 *   OPENAI_API_KEY   필수(AI 기능용). 없으면 대시보드만 동작
 *   OPENAI_MODEL     기본 gpt-5-mini
 *   OPENAI_BASE_URL  기본 https://api.openai.com/v1 (호환 게이트웨이를 쓸 때만 변경)
 *   PORT             기본 8080
 *   APP_PASSWORD     설정하면 브라우저 기본 인증(아이디 아무거나 / 이 비밀번호)으로 잠금
 *   PORTFOLIO_DATA   포트폴리오 JSON 경로(기본 ./data/portfolio.json)
 */
"use strict";
const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

loadDotEnv(path.join(__dirname, ".env"));

const PORT = +process.env.PORT || 8080;
const KEY = process.env.OPENAI_API_KEY || "";
const MODEL = process.env.OPENAI_MODEL || "gpt-5-mini";
const BASE_URL = (process.env.OPENAI_BASE_URL || "https://api.openai.com/v1").replace(/\/$/, "");
const PASSWORD = process.env.APP_PASSWORD || "";
const DATA = process.env.PORTFOLIO_DATA || [path.join(__dirname, "data", "portfolio.json"), path.join(__dirname, "data", "sample.json")].find(f => fs.existsSync(f));
const PUB = path.join(__dirname, "public");
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon" };

function loadDotEnv(file) {
  try {
    for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
      if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
    }
  } catch (e) { /* .env 없음 */ }
}

/* ---------- 프롬프트 ---------- */
const BASE = `당신은 한국 개인투자자의 포트폴리오를 돕는 신중한 증권 애널리스트입니다.
- 한국어로, 문장으로 풀어서 설명하되 필요할 때만 짧은 소제목과 목록을 씁니다.
- 단정 대신 "~로 판단됩니다", "~가능성을 배제할 수 없습니다"처럼 근거에 맞는 신중한 표현을 씁니다.
- 수치는 출처 시점을 밝히고, 모르는 것은 모른다고 말합니다. 추정과 사실을 구분합니다.
- 매수·매도를 지시하지 말고 검토할 점과 선택지를 제시합니다. 투자 권유가 아님을 마지막에 한 줄로 덧붙입니다.
- 마크다운(## 소제목, **굵게**, - 목록, 표)을 사용할 수 있습니다.`;

function promptFor(b) {
  const ctx = typeof b.context === "string" ? b.context.slice(0, 60000) : "";
  const web = b.web ? "웹 검색으로 최신 구성종목·뉴스를 확인하고, 확인한 자료의 기준일을 밝혀 주세요." : "웹 검색 없이 학습된 지식으로 답하되, 구성종목은 시점에 따라 달라질 수 있음을 밝혀 주세요.";
  if (b.mode === "stock") {
    return {
      instructions: BASE,
      input: `다음 보유 종목을 분석해 주세요: ${b.name} (${b.code})
${web}

ETF라면 아래 순서로 다뤄 주세요.
## 무엇에 투자하나 — 기초지수/운용 전략, 운용사, 총보수(알면)
## 주요 구성종목 — 상위 10개 종목과 대략의 비중을 표로
## 내 포트폴리오와의 겹침 — 아래 보유 현황에서 같은 종목을 많이 담은 다른 ETF·개별주를 짚고, 실질적으로 같은 위험에 중복 노출되는지
## 최근 흐름과 위험 요인 — 아래 추세 지표를 해석하고, 앞으로 볼 변수
## 검토 의견 — 이 계좌에서 이 종목의 역할과 목표 비중에 대한 의견

개별 주식이라면 사업 구조, 실적·밸류에이션 포인트, 최근 이슈, 내 포트폴리오에서의 중복(이 종목을 담은 ETF), 위험 요인, 검토 의견 순으로 다뤄 주세요.

[내 포트폴리오 현황]
${ctx}`,
    };
  }
  if (b.mode === "portfolio") {
    return {
      instructions: BASE,
      input: `아래 여러 계좌의 포트폴리오 전체를 진단해 주세요. ${web}

## 한 줄 요약
## 실제로 무엇에 베팅하고 있나 — ETF 구성종목을 고려하면 실질적으로 어떤 기업·테마에 몰려 있는지(예: 엔비디아·SK하이닉스·삼성전자 중복)
## 위험 요인 — 집중도, 상관관계, 낙폭, 환율·금리 민감도
## 계좌별 점검 — 계좌 성격(종합/ISA/연금/IRP·DC 위험자산 70% 한도)에 맞게 운용되고 있는지
## 검토해 볼 만한 조정 — 우선순위 순으로 3~5개

[포트폴리오 현황]
${ctx}`,
    };
  }
  if (b.mode === "lookthrough") {
    return {
      instructions: `You return ETF top holdings as strict JSON. Use official names where possible. Weights are percent of the ETF's net assets (0-100). If unsure, give your best estimate and say so in note. Answer names in Korean if the company is Korean, otherwise English.`,
      input: `ETF: ${b.name} (KRX code ${b.code}). ${b.web ? "Search the web for the latest holdings (issuer site, ETF CHECK, FunETF, Naver)." : "Use your knowledge."}
Return the top 10 holdings (fewer if the ETF holds fewer). For bond-mixed ETFs include the bond sleeve as one item named "채권(국고채 등)". For a single stock (not ETF) return itself at 100.`,
      json: true,
    };
  }
  // chat
  const hist = Array.isArray(b.history) ? b.history.slice(-10).filter(m => m && (m.role === "user" || m.role === "assistant") && typeof m.content === "string").map(m => ({ role: m.role, content: m.content.slice(0, 8000) })) : [];
  return {
    instructions: `${BASE}\n${web}\n\n[사용자의 포트폴리오 현황]\n${ctx}`,
    input: [...hist, { role: "user", content: String(b.question || "").slice(0, 4000) }],
  };
}

const LT_SCHEMA = {
  type: "json_schema", name: "etf_holdings", strict: true,
  schema: {
    type: "object", additionalProperties: false, required: ["as_of", "note", "constituents"],
    properties: {
      as_of: { type: "string", description: "기준일 또는 '추정'" },
      note: { type: "string" },
      constituents: { type: "array", items: { type: "object", additionalProperties: false, required: ["name", "ticker", "weight"],
        properties: { name: { type: "string" }, ticker: { type: "string" }, weight: { type: "number" } } } },
    },
  },
};

function requestBody(p, b, stream) {
  const body = { model: MODEL, instructions: p.instructions, input: p.input, stream };
  if (/^(gpt-5|o\d)/.test(MODEL)) body.reasoning = { effort: p.json ? "minimal" : "low" };
  if (b.web) { body.tools = [{ type: "web_search" }]; if (body.reasoning && body.reasoning.effort === "minimal") body.reasoning.effort = "low"; }
  if (p.json) body.text = { format: LT_SCHEMA };
  return body;
}

async function callOpenAI(body) {
  return fetch(`${BASE_URL}/responses`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${KEY}` },
    body: JSON.stringify(body),
  });
}

function outputText(j) {
  if (typeof j.output_text === "string") return j.output_text;
  return (j.output || []).filter(o => o.type === "message").flatMap(o => o.content || []).filter(c => c.type === "output_text").map(c => c.text).join("");
}

async function handleAI(req, res) {
  if (!KEY) return json(res, 503, { error: "서버에 OPENAI_API_KEY가 설정되어 있지 않습니다. .env 파일에 키를 넣고 서버를 다시 시작하세요." });
  let b;
  try { b = JSON.parse(await readBody(req, 300000)); } catch (e) { return json(res, 400, { error: "요청 형식이 올바르지 않습니다." }); }
  if (!["stock", "portfolio", "chat", "lookthrough"].includes(b.mode)) return json(res, 400, { error: "알 수 없는 분석 종류입니다." });
  if ((b.mode === "stock" || b.mode === "lookthrough") && !/^[0-9A-Z]{6}$/.test(String(b.code || ""))) return json(res, 400, { error: "종목코드가 올바르지 않습니다." });
  if (b.mode === "chat" && !String(b.question || "").trim()) return json(res, 400, { error: "질문을 입력하세요." });
  b.name = String(b.name || "").slice(0, 80);
  const p = promptFor(b);

  if (p.json) {
    const r = await callOpenAI(requestBody(p, b, false));
    const j = await r.json().catch(() => ({}));
    if (!r.ok) return json(res, r.status, { error: apiError(j, r.status) });
    try { return json(res, 200, Object.assign({ code: b.code }, JSON.parse(outputText(j)))); }
    catch (e) { return json(res, 502, { error: "구성종목 응답을 해석하지 못했습니다." }); }
  }

  const r = await callOpenAI(requestBody(p, b, true));
  if (!r.ok) { const j = await r.json().catch(() => ({})); return json(res, r.status, { error: apiError(j, r.status) }); }
  res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache", connection: "keep-alive", "x-accel-buffering": "no" });
  const send = o => res.write(`data: ${JSON.stringify(o)}\n\n`);
  send({ type: "model", model: MODEL });
  const dec = new TextDecoder(); let buf = "";
  const seen = new Set();
  try {
    for await (const chunk of r.body) {
      buf += dec.decode(chunk, { stream: true });
      let i;
      while ((i = buf.indexOf("\n\n")) >= 0) {
        const block = buf.slice(0, i); buf = buf.slice(i + 2);
        const line = block.split("\n").find(l => l.startsWith("data:"));
        if (!line) continue;
        let ev; try { ev = JSON.parse(line.slice(5).trim()); } catch (e) { continue; }
        if (ev.type === "response.output_text.delta") send({ type: "delta", text: ev.delta });
        else if (ev.type === "response.web_search_call.searching") send({ type: "status", text: "웹에서 최신 자료를 찾는 중…" });
        else if (ev.type === "response.output_text.annotation.added" && ev.annotation && ev.annotation.url && !seen.has(ev.annotation.url)) {
          seen.add(ev.annotation.url); send({ type: "source", url: ev.annotation.url, title: ev.annotation.title || ev.annotation.url });
        } else if (ev.type === "response.failed" || ev.type === "error") send({ type: "error", text: apiError(ev.response || ev, 500) });
      }
    }
  } catch (e) { send({ type: "error", text: "응답을 받는 중 연결이 끊겼습니다." }); }
  send({ type: "done" }); res.end();
}

function apiError(j, status) {
  const m = (j && (j.error && j.error.message)) || (j && j.message) || "";
  if (status === 401) return "OpenAI API 키가 올바르지 않습니다. .env의 OPENAI_API_KEY를 확인하세요.";
  if (status === 429) return "OpenAI 사용 한도에 걸렸습니다. 잠시 후 다시 시도하거나 결제 한도를 확인하세요.";
  if (status === 404 || /model/i.test(m)) return `모델(${MODEL})을 쓸 수 없습니다. .env의 OPENAI_MODEL을 확인하세요. ${m}`.trim();
  return `OpenAI 요청이 실패했습니다(${status}). ${m}`.trim();
}

/* ---------- HTTP 공통 ---------- */
function readBody(req, max) {
  return new Promise((ok, no) => {
    let n = 0; const parts = [];
    req.on("data", c => { n += c.length; if (n > max) { no(new Error("too large")); req.destroy(); } else parts.push(c); });
    req.on("end", () => ok(Buffer.concat(parts).toString("utf8")));
    req.on("error", no);
  });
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

const server = http.createServer(async (req, res) => {
  res.setHeader("x-content-type-options", "nosniff");
  res.setHeader("referrer-policy", "no-referrer");
  if (!authorized(req)) { res.writeHead(401, { "www-authenticate": 'Basic realm="portfolio", charset="UTF-8"' }); return res.end("비밀번호가 필요합니다"); }
  const url = new URL(req.url, "http://x");
  try {
    if (url.pathname === "/api/status") return json(res, 200, { ai: !!KEY, model: MODEL });
    if (url.pathname === "/api/portfolio") return serveFile(res, DATA);
    if (url.pathname === "/api/ai" && req.method === "POST") {
      const lt = req.headers["x-mode"] === "lookthrough";
      if (limited(req.socket.remoteAddress + (lt ? ":lt" : ""), lt ? 120 : 30)) return json(res, 429, { error: "요청이 너무 많습니다. 1분 뒤 다시 시도하세요." });
      return await handleAI(req, res);
    }
    if (req.method !== "GET" && req.method !== "HEAD") return json(res, 405, { error: "허용되지 않는 요청" });
    const rel = decodeURIComponent(url.pathname === "/" ? "/index.html" : url.pathname);
    const file = path.normalize(path.join(PUB, rel));
    if (!file.startsWith(PUB + path.sep)) { res.writeHead(403); return res.end(); }
    serveFile(res, file);
  } catch (e) {
    console.error(e);
    if (!res.headersSent) json(res, 500, { error: "서버 오류가 발생했습니다." }); else res.end();
  }
});

server.listen(PORT, () => {
  console.log(`포트폴리오 웹: http://localhost:${PORT}`);
  console.log(KEY ? `AI 분석 사용 · 모델 ${MODEL}` : "OPENAI_API_KEY가 없어 AI 분석은 꺼져 있습니다");
  if (!PASSWORD) console.log("APP_PASSWORD가 없습니다. 외부에 공개할 때는 반드시 설정하세요.");
});
