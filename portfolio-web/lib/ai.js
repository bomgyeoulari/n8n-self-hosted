"use strict";
/* ChatGPT(OpenAI Responses API) 프롬프트와 호출 */
const KEY = () => process.env.OPENAI_API_KEY || "";
const MODEL = () => process.env.OPENAI_MODEL || "gpt-5-mini";
const BASE_URL = () => (process.env.OPENAI_BASE_URL || "https://api.openai.com/v1").replace(/\/$/, "");

const BASE = `당신은 한국 개인투자자의 여러 증권 계좌를 함께 보는 신중한 자산관리 애널리스트입니다. 사용자는 법률 전문가로, 논리적이고 근거가 분명한 설명을 선호합니다.
- 한국어로, 문장으로 풀어서 설명하되 가독성을 위해 필요한 만큼만 짧은 소제목과 목록을 씁니다. "첫째, 둘째"를 남발하지 않습니다.
- 단정 대신 "~로 판단됩니다", "~가능성을 배제할 수 없습니다", "~소지가 있습니다"처럼 근거에 맞는 신중한 표현을 씁니다.
- 수치는 기준 시점을 밝히고, 모르는 것은 모른다고 말하며, 추정과 사실을 구분합니다.
- 세제·퇴직연금 규정을 언급할 때는 근거 법령(예: 소득세법 제59조의3, 조세특례제한법 제91조의18)을 괄호로 밝히고, 개정 가능성이 있으면 확인을 권합니다.
- 사용자가 정한 "투자 원칙"(감내 낙폭, 테마 상한, 단일 종목 상한, 목표)을 판단 기준으로 삼고, 어긋나는 부분을 짚습니다.
- 매수·매도를 지시하지 말고 검토할 점과 선택지를 제시합니다. 마지막에 투자 권유가 아니라는 점을 한 줄로 덧붙입니다.
- 마크다운(## 소제목, **굵게**, - 목록, 표)을 사용할 수 있습니다.`;

function webLine(web) {
  return web ? "웹 검색으로 최신 구성종목·뉴스·공시를 확인하고, 확인한 자료의 기준일을 밝혀 주세요." : "웹 검색 없이 학습된 지식으로 답하되, 구성종목·수치는 시점에 따라 달라질 수 있음을 밝혀 주세요.";
}

const SCHEMAS = {
  lookthrough: { type: "object", additionalProperties: false, required: ["as_of", "note", "constituents"], properties: {
    as_of: { type: "string" }, note: { type: "string" },
    constituents: { type: "array", items: { type: "object", additionalProperties: false, required: ["name", "ticker", "weight"], properties: { name: { type: "string" }, ticker: { type: "string" }, weight: { type: "number" } } } } } },
  briefing: { type: "object", additionalProperties: false, required: ["market", "recs"], properties: {
    market: { type: "array", items: { type: "object", additionalProperties: false, required: ["hot", "tag", "title", "body", "impact", "links"], properties: {
      hot: { type: "boolean" }, tag: { type: "string" }, title: { type: "string" }, body: { type: "string" }, impact: { type: "string" },
      links: { type: "array", items: { type: "object", additionalProperties: false, required: ["title", "url"], properties: { title: { type: "string" }, url: { type: "string" } } } } } } },
    recs: { type: "array", items: { type: "object", additionalProperties: false, required: ["priority", "title", "body"], properties: {
      priority: { type: "string", enum: ["high", "mid", "info"] }, title: { type: "string" }, body: { type: "string" } } } } } },
  targets: { type: "object", additionalProperties: false, required: ["rationale", "targets"], properties: {
    rationale: { type: "string" },
    targets: { type: "array", items: { type: "object", additionalProperties: false, required: ["code", "name", "weight", "why"], properties: { code: { type: "string" }, name: { type: "string" }, weight: { type: "number" }, why: { type: "string" } } } } } },
};

function build(b) {
  const ctx = typeof b.context === "string" ? b.context.slice(0, 70000) : "";
  const web = webLine(b.web);
  switch (b.mode) {
    case "stock": return { instructions: BASE, input: `다음 보유 종목을 분석해 주세요: ${b.name} (${b.code})
${web}

ETF라면 다음 순서로 다뤄 주세요.
## 무엇에 투자하나 — 기초지수/운용 전략, 운용사, 총보수(알면)
## 주요 구성종목 — 상위 10개 종목과 대략의 비중을 표로
## 내 포트폴리오와의 겹침 — 같은 종목을 많이 담은 다른 ETF·개별주를 짚고, 실질적으로 같은 위험에 중복 노출되는지
## 최근 흐름과 위험 요인 — 추세 지표를 해석하고 앞으로 볼 변수
## 검토 의견 — 이 계좌에서 이 종목의 역할, 내 투자 원칙과의 정합성, 목표 비중에 대한 의견

개별 주식이라면 사업 구조, 실적·밸류에이션 포인트, 최근 이슈, 이 종목을 담은 내 ETF와의 중복, 위험 요인, 검토 의견 순으로 다뤄 주세요.

[내 포트폴리오 현황]
${ctx}` };
    case "portfolio": return { instructions: BASE, input: `아래 여러 계좌의 포트폴리오 전체를 내 투자 원칙에 비추어 진단해 주세요. ${web}

## 한 줄 요약
## 실제로 무엇에 베팅하고 있나 — ETF 구성종목까지 고려한 실질 노출(기업·테마)
## 내 원칙과 어긋나는 부분 — 감내 낙폭, 테마 상한, 단일 종목 상한, 목표 달성 가능성
## 계좌별 점검 — 계좌 성격(종합/ISA/연금저축/IRP·DC 위험자산 70% 한도)과 세제 측면
## 검토해 볼 만한 조정 — 우선순위 순으로 3~5개

[포트폴리오 현황]
${ctx}` };
    case "lookthrough": return { json: "lookthrough",
      instructions: "You return ETF top holdings as strict JSON. Weights are percent of the ETF's net assets (0-100). If unsure, give your best estimate and say so in note. Use Korean names for Korean companies, English names otherwise.",
      input: `ETF: ${b.name} (KRX code ${b.code}). ${b.web ? "Search the web for the latest holdings (issuer site, ETF CHECK, FunETF, Naver)." : "Use your knowledge."}
Return the top 10 holdings (fewer if the ETF holds fewer). For bond-mixed ETFs include the bond sleeve as one item named "채권(국고채 등)". For a single stock (not an ETF) return itself at 100.` };
    case "briefing": return { json: "briefing", forceWeb: true, instructions: BASE + `
출력은 JSON입니다. body와 impact에는 강조할 수치에만 <b></b> 태그를 쓸 수 있고 다른 HTML은 쓰지 않습니다.`,
      input: `오늘 기준으로 내 포트폴리오와 관련된 시장 이슈 5~6개와 포트폴리오 제안 4~6개를 작성해 주세요. 반드시 웹 검색으로 최근 1주일 이내 기사·지표를 확인하세요.
- market: 국내 증시, 반도체·AI, 미국 증시, 금리·환율, 이번 주 일정 등. title은 한 문장, body는 2~4문장, impact는 "내 계좌에 미치는 영향"을 보유 금액·비중을 들어 1~2문장, links는 실제 확인한 기사 1~2개(제목과 URL), 특히 중요한 것만 hot=true.
- recs: 내 투자 원칙과 현재 비중을 근거로 한 검토 제안. priority는 high/mid/info.

[포트폴리오 현황]
${ctx}` };
    case "targets": return { json: "targets", instructions: BASE + `
출력은 JSON입니다. weight 합계는 100이어야 하며, code는 한국거래소 6자리 종목코드입니다.`,
      input: `"${b.account}" 계좌의 새 목표 비중을 제안해 주세요. ${web}
- 계좌 성격을 반드시 지킵니다: IRP·DC는 위험자산 70% 이하(채권혼합형·채권형·적격 TDF 등 안전자산 30% 이상), 퇴직연금·연금저축은 레버리지·인버스·파생형 ETF와 개별 주식 불가.
- 내 투자 원칙(테마 상한, 단일 종목 상한, 감내 낙폭)을 지키고, 이미 보유한 종목을 우선 활용해 매매를 줄입니다. 새 종목은 국내 상장 ETF 중 거래가 활발한 것으로 고릅니다.
- 다른 계좌와의 중복을 고려합니다(예: 다른 계좌에 이미 반도체가 많으면 이 계좌는 분산).
- rationale은 3~5문장, why는 종목별 한 문장.
- 사용자가 덧붙인 요청: ${String(b.question || "없음").slice(0, 600)}

[포트폴리오 현황]
${ctx}` };
    default: {
      const hist = Array.isArray(b.history) ? b.history.slice(-10).filter(m => m && (m.role === "user" || m.role === "assistant") && typeof m.content === "string").map(m => ({ role: m.role, content: m.content.slice(0, 8000) })) : [];
      return { instructions: `${BASE}\n${web}\n\n[사용자의 포트폴리오 현황]\n${ctx}`, input: [...hist, { role: "user", content: String(b.question || "").slice(0, 4000) }] };
    }
  }
}

function body(p, b, stream) {
  const m = MODEL(), web = b.web || p.forceWeb;
  const out = { model: m, instructions: p.instructions, input: p.input, stream };
  if (/^(gpt-5|o\d)/.test(m)) out.reasoning = { effort: p.json === "lookthrough" && !web ? "minimal" : "low" };
  if (web) out.tools = [{ type: "web_search" }];
  if (p.json) out.text = { format: { type: "json_schema", name: p.json, strict: true, schema: SCHEMAS[p.json] } };
  return out;
}
const call = payload => fetch(`${BASE_URL()}/responses`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${KEY()}` }, body: JSON.stringify(payload) });
function outputText(j) {
  if (typeof j.output_text === "string") return j.output_text;
  return (j.output || []).filter(o => o.type === "message").flatMap(o => o.content || []).filter(c => c.type === "output_text").map(c => c.text).join("");
}
function apiError(j, status) {
  const m = (j && j.error && j.error.message) || (j && j.message) || "";
  if (status === 401) return "OpenAI API 키가 올바르지 않습니다. .env의 OPENAI_API_KEY를 확인하세요.";
  if (status === 429) return "OpenAI 사용 한도에 걸렸습니다. 잠시 후 다시 시도하거나 결제 한도를 확인하세요.";
  if (status === 404 || /model/i.test(m)) return `모델(${MODEL()})을 쓸 수 없습니다. .env의 OPENAI_MODEL을 확인하세요. ${m}`.trim();
  return `OpenAI 요청이 실패했습니다(${status}). ${m}`.trim();
}

async function json(b) {
  const p = build(b);
  const r = await call(body(p, b, false));
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(apiError(j, r.status)); e.status = r.status; throw e; }
  try { return JSON.parse(outputText(j)); } catch (e) { const er = new Error("AI 응답을 해석하지 못했습니다. 다시 시도하세요."); er.status = 502; throw er; }
}

/* SSE로 받아 단순한 이벤트({type:delta|status|source|error|done})로 바꿔 넘긴다 */
async function stream(b, send) {
  const p = build(b);
  const r = await call(body(p, b, true));
  if (!r.ok) { const j = await r.json().catch(() => ({})); const e = new Error(apiError(j, r.status)); e.status = r.status; throw e; }
  send({ type: "model", model: MODEL() });
  const dec = new TextDecoder(), seen = new Set(); let buf = "";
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
}

module.exports = { json, stream, configured: () => !!KEY(), model: MODEL };
