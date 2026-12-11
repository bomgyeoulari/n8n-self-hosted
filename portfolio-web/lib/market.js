"use strict";
/* 시세·잔고 수집
   - 한국투자증권(KIS) Open API: KIS_APP_KEY, KIS_APP_SECRET, KIS_ACCOUNTS가 있으면 잔고와 일별 시세를 가져온다.
   - 네이버 금융 차트(fchart): KIS가 없거나 실패하면 일별 시세만 가져온다(비공식 공개 주소라 바뀔 수 있음). */
const store = require("./store");

const KIS_BASE = (process.env.KIS_BASE_URL || "https://openapi.koreainvestment.com:9443").replace(/\/$/, "");
const NAVER_CHART = process.env.NAVER_CHART_URL || "https://fchart.stock.naver.com/sise.nhn";
const sleep = ms => new Promise(r => setTimeout(r, ms));

const kisConfigured = () => !!(process.env.KIS_APP_KEY && process.env.KIS_APP_SECRET);
/* KIS_ACCOUNTS="12345678-01=종합계좌,12345678-22=연금저축,87654321-29=IRP" (이름은 선택) */
function kisAccounts() {
  return String(process.env.KIS_ACCOUNTS || "").split(",").map(s => s.trim()).filter(Boolean).map(s => {
    const [acc, label] = s.split("=");
    const m = String(acc).trim().match(/^(\d{8})-?(\d{2})$/);
    if (!m) return null;
    return { cano: m[1], prdt: m[2], key: `${m[1].slice(-2)}-${m[2]}`, name: (label || "").trim() };
  }).filter(Boolean);
}
const kindOf = prdt => ({ "01": "taxable", "22": "pension", "29": "irp" }[prdt] || "taxable");

/* ---------- KIS ---------- */
let tokenMem = null;
async function kisToken() {
  const now = Date.now();
  if (!tokenMem) tokenMem = store.readJSON(".kis-token.json", null);
  if (tokenMem && tokenMem.exp > now + 10 * 60e3 && tokenMem.key === process.env.KIS_APP_KEY.slice(0, 6)) return tokenMem.token;
  const r = await fetch(`${KIS_BASE}/oauth2/tokenP`, {
    method: "POST", headers: { "content-type": "application/json; charset=utf-8" },
    body: JSON.stringify({ grant_type: "client_credentials", appkey: process.env.KIS_APP_KEY, appsecret: process.env.KIS_APP_SECRET }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) throw new Error(`KIS 접근 토큰 발급 실패: ${j.error_description || j.msg1 || r.status}`);
  tokenMem = { token: j.access_token, exp: now + (+j.expires_in || 86400) * 1000, key: process.env.KIS_APP_KEY.slice(0, 6) };
  store.writeJSON(".kis-token.json", tokenMem);   // 토큰은 1분에 1회만 발급되므로 파일에 보관
  return tokenMem.token;
}
async function kisGet(p, trId, params, trCont = "") {
  const token = await kisToken();
  const url = `${KIS_BASE}${p}?${new URLSearchParams(params)}`;
  const r = await fetch(url, { headers: {
    "content-type": "application/json; charset=utf-8", authorization: `Bearer ${token}`,
    appkey: process.env.KIS_APP_KEY, appsecret: process.env.KIS_APP_SECRET, tr_id: trId, custtype: "P", tr_cont: trCont,
  } });
  const j = await r.json().catch(() => ({}));
  await sleep(70);   // 초당 호출 제한 대비
  if (!r.ok || (j.rt_cd && j.rt_cd !== "0")) throw new Error(`${j.msg1 || "KIS 요청 실패"} (${trId} ${r.status})`);
  return { body: j, more: /^[FM]$/.test(r.headers.get("tr_cont") || "") };
}
async function kisPaged(p, trId, params) {
  let out1 = [], out2 = null, cont = "", q = Object.assign({ CTX_AREA_FK100: "", CTX_AREA_NK100: "" }, params);
  for (let i = 0; i < 6; i++) {
    const { body, more } = await kisGet(p, trId, q, cont);
    out1 = out1.concat(body.output1 || []);
    out2 = body.output2 || out2;
    if (!more) break;
    q.CTX_AREA_FK100 = body.ctx_area_fk100 || ""; q.CTX_AREA_NK100 = body.ctx_area_nk100 || ""; cont = "N";
  }
  return { out1, out2: Array.isArray(out2) ? out2[0] || {} : out2 || {} };
}
const n = v => { const x = parseFloat(String(v ?? "").replace(/,/g, "")); return isNaN(x) ? 0 : x; };
async function kisBalance(acc) {
  const base = { CANO: acc.cano, ACNT_PRDT_CD: acc.prdt };
  const regular = () => kisPaged("/uapi/domestic-stock/v1/trading/inquire-balance", "TTTC8434R", Object.assign({ AFHR_FLPR_YN: "N", OFL_YN: "", INQR_DVSN: "02", UNPR_DVSN: "01", FUND_STTL_ICLD_YN: "N", FNCG_AMT_AUTO_RDPT_YN: "N", PRCS_DVSN: "00" }, base));
  const pension = () => kisPaged("/uapi/domestic-stock/v1/trading/pension/inquire-balance", "TTTC2208R", Object.assign({ ACCA_DVSN_CD: "00", INQR_DVSN: "00" }, base));
  const order = acc.prdt === "29" ? [pension, regular] : [regular, pension];
  let res, err;
  for (const fn of order) { try { res = await fn(); break; } catch (e) { err = e; } }
  if (!res) throw err;
  const holdings = res.out1.filter(x => n(x.hldg_qty) > 0).map(x => {
    const qty = n(x.hldg_qty), price = n(x.prpr), ev = n(x.evlu_amt) || qty * price, buy = n(x.pchs_amt);
    return { code: String(x.pdno).trim(), name: String(x.prdt_name || "").trim(), qty, price, eval: ev, buy, pl: n(x.evlu_pfls_amt) || ev - buy,
      rate: n(x.evlu_pfls_rt) || n(x.evlu_erng_rt) || (buy ? (ev / buy - 1) * 100 : 0), avg: n(x.pchs_avg_pric) || (qty ? buy / qty : 0) };
  });
  const o = res.out2;
  const cashD0 = n(o.dnca_tot_amt) || n(o.tot_dncl_amt);
  const cash = n(o.prvs_rcdl_excc_amt) || n(o.nxdy_excc_amt) || cashD0;
  return { holdings, cash, cash_d0: cashD0 || cash };
}
async function kisHistory(code, days) {
  let dates = [], closes = [], name = "";
  let end = new Date(Date.now() + 9 * 3600e3);
  const ymd = d => d.toISOString().slice(0, 10).replace(/-/g, "");
  for (let i = 0; i < 4 && dates.length < days; i++) {
    const start = new Date(end.getTime() - 145 * 86400e3);
    const { body } = await kisGet("/uapi/domestic-stock/v1/quotations/inquire-daily-itemchartprice", "FHKST03010100",
      { FID_COND_MRKT_DIV_CODE: "J", FID_INPUT_ISCD: code, FID_INPUT_DATE_1: ymd(start), FID_INPUT_DATE_2: ymd(end), FID_PERIOD_DIV_CODE: "D", FID_ORG_ADJ_PRC: "0" });
    if (!name && body.output1) name = String(body.output1.hts_kor_isnm || "").trim();
    const rows = (body.output2 || []).filter(r => r.stck_bsop_date && n(r.stck_clpr) > 0);
    if (!rows.length) break;
    rows.forEach(r => { if (!dates.includes(r.stck_bsop_date)) { dates.push(r.stck_bsop_date); closes.push(n(r.stck_clpr)); } });
    const earliest = rows.map(r => r.stck_bsop_date).sort()[0];
    end = new Date(Date.UTC(+earliest.slice(0, 4), +earliest.slice(4, 6) - 1, +earliest.slice(6)) - 86400e3);
  }
  return sortSeries({ name, dates, closes });
}

/* ---------- 네이버 금융 차트 ---------- */
async function naverHistory(code, days) {
  const r = await fetch(`${NAVER_CHART}?symbol=${encodeURIComponent(code)}&timeframe=day&count=${days}&requestType=0`, { headers: { "user-agent": "Mozilla/5.0 (portfolio-web)" } });
  if (!r.ok) throw new Error(`네이버 시세 ${r.status}`);
  const buf = Buffer.from(await r.arrayBuffer());
  let xml;
  try { xml = new TextDecoder("euc-kr").decode(buf); } catch (e) { xml = buf.toString("utf8"); }
  const name = ((xml.match(/<chartdata[^>]*\sname="([^"]*)"/) || [])[1] || "").trim();
  const dates = [], closes = [];
  for (const m of xml.matchAll(/<item data="([^"]+)"/g)) {
    const p = m[1].split("|");
    if (p.length >= 5 && +p[4] > 0) { dates.push(p[0]); closes.push(+p[4]); }
  }
  if (!dates.length) throw new Error("네이버 시세 응답에 데이터가 없습니다");
  return sortSeries({ name, dates, closes });
}

function sortSeries(s) {
  const idx = s.dates.map((d, i) => i).sort((a, b) => s.dates[a].localeCompare(s.dates[b]));
  return { name: s.name, dates: idx.map(i => s.dates[i]), closes: idx.map(i => s.closes[i]) };
}
async function history(code, days = 280) {
  const order = kisConfigured() ? [kisHistory, naverHistory] : [naverHistory];
  let err;
  for (const fn of order) {
    try { const s = await fn(code, days); if (s.dates.length) return Object.assign(s, { source: fn === kisHistory ? "kis" : "naver" }); }
    catch (e) { err = e; }
  }
  throw err || new Error("시세 없음");
}

module.exports = { kisConfigured, kisAccounts, kisBalance, kindOf, history };
