"use strict";
/* ============ 공통 ============ */
const $ = id => document.getElementById(id);
const won = v => v == null || isNaN(v) ? "–" : Math.round(v).toLocaleString("ko-KR");
const man = v => v == null || isNaN(v) ? "–" : Math.round(v / 10000).toLocaleString("ko-KR") + "만";
const eok = v => { const e = Math.floor(Math.abs(v) / 1e8), m = Math.round((Math.abs(v) % 1e8) / 1e4); return (v < 0 ? "-" : "") + (e ? `${e}억 ` : "") + `${m.toLocaleString("ko-KR")}만`; };
const pct = (v, d = 1) => v == null || isNaN(v) ? "–" : (v > 0 ? "+" : "") + v.toFixed(d) + "%";
const pp = (v, d = 1) => v == null ? "–" : (v > 0 ? "+" : "") + v.toFixed(d) + "%p";
const cls = v => !v ? "" : v > 0 ? "up" : "down";
const css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const clone = o => JSON.parse(JSON.stringify(o));
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} },
  del(k) { try { localStorage.removeItem(k); } catch (e) {} },
};
function toast(t) { const el = $("toast"); el.textContent = t; el.hidden = false; clearTimeout(toast.h); toast.h = setTimeout(() => (el.hidden = true), 2800); }
const reduce = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

let D = null, ACCTS = [], TOTAL = 0, AI = { ai: false, model: "" };
const nm = c => (D.names && D.names[c]) || c;
const themeOf = c => (D.themes && D.themes[c]) || "기타";
const themeColor = t => css(`--t${Math.max(0, D.theme_order.indexOf(t)) % 13 + 1}`);
const isETF = (c, name) => /^(KODEX|TIGER|RISE|ACE|SOL|PLUS|KIWOOM|HANARO|KoAct|TIME|1Q|WON|BNK|KOSEF|ARIRANG|KBSTAR|TRUSTON|TREX|HK|IBK|UNICORN)\b/i.test(name || nm(c));

/* ============ 데이터 불러오기 ============ */
async function boot() {
  if (store.get("pf-theme", null)) document.documentElement.dataset.theme = store.get("pf-theme");
  const local = store.get("pf-data", null);
  try {
    if (local && local.accounts) D = local;
    else { const r = await fetch("/api/portfolio", { cache: "no-store" }); if (!r.ok) throw new Error(r.status); D = await r.json(); }
  } catch (e) {
    document.querySelector("main").innerHTML = `<div class="card" style="margin-top:40px"><h3>포트폴리오 데이터를 불러오지 못했습니다</h3><p class="mut">서버(node server.js)를 통해 페이지를 열었는지, data/portfolio.json 파일이 있는지 확인하세요.</p></div>`;
    return;
  }
  ACCTS = D.accounts.filter(a => !a.error);
  TOTAL = ACCTS.reduce((s, a) => s + a.total, 0);
  initRebalance();
  renderAll();
  fetch("/api/status").then(r => r.json()).then(s => { AI = s; renderAiState(); }).catch(() => renderAiState());
}

function renderAll() {
  renderHero(); renderRibbon(); renderAccounts(); renderLookthrough(); renderTrend(); renderBench(); renderNews(); renderStocks();
}

/* ============ Hero ============ */
function renderHero() {
  const buy = ACCTS.reduce((s, a) => s + a.holdings.reduce((x, h) => x + h.buy, 0), 0);
  const pl = ACCTS.reduce((s, a) => s + a.holdings.reduce((x, h) => x + h.pl, 0), 0);
  const day = ACCTS.reduce((s, a) => s + (a.day || 0), 0);
  const cash = ACCTS.reduce((s, a) => s + (a.cash || 0), 0);
  const v = D.trend.value, peak = Math.max(...v), dd = (v[v.length - 1] / peak - 1) * 100;
  const [d, t] = String(D.generated_at).split(" ");
  const dt = d ? d.split("-") : [];
  $("asof").textContent = `${dt.length === 3 ? `${+dt[1]}월 ${+dt[2]}일 ${t || ""}` : D.generated_at} 기준 · ${ACCTS.length}개 계좌 합계`;
  const e = Math.floor(TOTAL / 1e8), m = Math.round((TOTAL % 1e8) / 1e4);
  $("heroTotal").innerHTML = `${e ? `${e}<small>억</small> ` : ""}${m.toLocaleString("ko-KR")}<small>만 원</small>`;
  $("heroTotal").setAttribute("aria-label", `총 평가자산 ${won(TOTAL)}원`);
  const st = [
    ["전일 대비", `<span class="${cls(day)}">${day > 0 ? "+" : ""}${man(day)}원 · ${pct(day / (TOTAL - day) * 100, 2)}</span>`],
    ["평가손익", `<span class="${cls(pl)}">${pl > 0 ? "+" : ""}${man(pl)}원 · ${pct(pl / buy * 100)}</span>`],
    ["현금", `${man(cash)}원`],
    ["6개월 고점 대비", `<span class="${cls(dd)}">${pct(dd)}</span>`],
  ];
  $("heroStats").innerHTML = st.map(([k, v]) => `<div class="hstat"><span class="k">${k}</span><span class="v num">${v}</span></div>`).join("");
}
function themeValues(withCash) {
  const v = {};
  ACCTS.forEach(a => { a.holdings.forEach(h => { const t = themeOf(h.code); v[t] = (v[t] || 0) + h.eval; }); if (withCash) v["현금"] = (v["현금"] || 0) + a.cash; });
  return v;
}
function renderRibbon() {
  const v = themeValues(true), order = D.theme_order.filter(t => v[t] > 0);
  let x = 0; const segs = order.map(t => { const p = v[t] / TOTAL * 100, s = { t, p, x }; x += p; return s; });
  $("ribbon").innerHTML = segs.map((s, i) => `<div class="seg-r" style="flex:${s.p} 1 0;background:${themeColor(s.t)};animation-delay:${i * 45}ms" title="${esc(s.t)} ${s.p.toFixed(1)}% · ${man(v[s.t])}원">${s.p > 6 ? `<b class="num">${s.p.toFixed(0)}%</b><i>${esc(s.t)}</i>` : s.p > 3 ? `<b class="num" style="font-size:12.5px">${s.p.toFixed(0)}</b>` : ""}</div>`).join("");
  $("ribbon").setAttribute("aria-label", "테마별 비중: " + segs.map(s => `${s.t} ${s.p.toFixed(1)}%`).join(", "));
  const ai = segs.filter(s => D.ai_themes.includes(s.t));
  if (ai.length) {
    const a0 = Math.min(...ai.map(s => s.x)), a1 = Math.max(...ai.map(s => s.x + s.p)), sum = ai.reduce((q, s) => q + s.p, 0);
    $("bracket").innerHTML = `<div class="br" style="left:${a0}%;width:${a1 - a0}%"><span>AI·반도체에 연동된 몫 ${sum.toFixed(1)}%</span></div>`;
  }
  $("ribbonNote").textContent = `전체 ${man(TOTAL)}원을 테마별로 나눈 비율`;
  $("ribbonLegend").innerHTML = segs.map(s => `<span><i style="background:${themeColor(s.t)}"></i>${esc(s.t)} <span class="num">${s.p.toFixed(1)}%</span></span>`).join("");
}
function renderAiState() {
  const el = $("aiState");
  if (AI.ai) { el.textContent = `연결됨 · ${AI.model}`; el.className = "ai-state"; $("drModel").textContent = `모델 ${AI.model}`; }
  else { el.textContent = "서버에 OpenAI 키가 없어 AI 분석이 꺼져 있습니다"; el.className = "ai-state off"; $("drModel").textContent = "AI 꺼짐"; }
}

/* ============ 계좌별 보유 ============ */
let accSel = Math.min(store.get("pf-acc", 0), 99);
function renderAccounts() {
  if (accSel >= ACCTS.length) accSel = 0;
  $("acctStrip").innerHTML = ACCTS.map((a, i) => {
    const buy = a.holdings.reduce((x, h) => x + h.buy, 0), pl = a.holdings.reduce((x, h) => x + h.pl, 0), sh = a.total / TOTAL * 100;
    return `<button class="acct" role="tab" type="button" aria-selected="${i === accSel}" data-i="${i}">
      <span class="an">${esc(a.name)}<span class="num">${sh.toFixed(1)}%</span></span>
      <span class="av num">${eok(a.total)}</span>
      <span class="as">손익 <b class="num ${cls(pl)}">${pct(pl / (buy || 1) * 100)}</b> · 오늘 <span class="num ${cls(a.day)}">${a.day > 0 ? "+" : ""}${man(a.day)}</span></span>
      <span class="bar"><i style="width:${sh}%"></i></span></button>`;
  }).join("");
  $("acctStrip").querySelectorAll(".acct").forEach(b => b.onclick = () => { accSel = +b.dataset.i; store.set("pf-acc", accSel); renderAccounts(); });
  const a = ACCTS[accSel], rows = [...a.holdings].sort((x, y) => y.eval - x.eval);
  const dayOf = h => D.prev && D.prev[h.code] ? (h.price / D.prev[h.code] - 1) * 100 : null;
  $("holdTbl").innerHTML = `<thead><tr><th class="name">종목</th><th>수량</th><th>현재가</th><th>평가금액</th><th>계좌 내 비중</th><th>평가손익</th><th>수익률</th><th>오늘</th><th></th></tr></thead><tbody>` +
    rows.map(h => { const w = h.eval / a.total * 100, dv = dayOf(h);
      return `<tr class="click" data-code="${h.code}" tabindex="0"><td class="name"><b>${esc(h.name)}</b><div class="sub">${h.code} · ${esc(themeOf(h.code))}</div></td>
      <td class="num">${won(h.qty)}</td><td class="num">${won(h.price)}</td><td class="num"><b>${won(h.eval)}</b></td>
      <td class="num"><span class="wbar"><i style="width:${Math.min(100, w * 2)}%;background:${themeColor(themeOf(h.code))}"></i></span>${w.toFixed(1)}%</td>
      <td class="num ${cls(h.pl)}">${won(h.pl)}</td><td class="num ${cls(h.pl)}">${pct(h.buy ? h.pl / h.buy * 100 : h.rate)}</td>
      <td class="num ${cls(dv)}">${pct(dv, 2)}</td><td><button class="aibtn" type="button" data-ai="${h.code}">AI 분석</button></td></tr>`; }).join("") +
    `<tr class="cashrow"><td class="name">현금(예수금)</td><td></td><td></td><td class="num">${won(a.cash)}</td><td class="num">${(a.cash / a.total * 100).toFixed(1)}%</td><td></td><td></td><td></td><td></td></tr></tbody>`;
  $("holdTbl").querySelectorAll("tr.click").forEach(tr => {
    tr.onclick = () => openStock(tr.dataset.code);
    tr.onkeydown = e => { if (e.key === "Enter") openStock(tr.dataset.code); };
  });
}

/* ============ 실질 보유(구성종목 합산) ============ */
let LT = store.get("pf-lt", {});   // {code: {as_of, note, constituents:[{name,ticker,weight}], at}}
let ltBusy = false;
function heldByCode() {
  const m = {};
  ACCTS.forEach(a => a.holdings.forEach(h => { const r = m[h.code] = m[h.code] || { code: h.code, name: h.name, eval: 0 }; r.eval += h.eval; }));
  return Object.values(m).sort((x, y) => y.eval - x.eval);
}
const normCo = s => String(s || "").toLowerCase().replace(/\(.*?\)|corporation|corp\.?|inc\.?|co\.?,? ?ltd\.?|ltd\.?|class [a-c]|\s+|[.,·]/g, "")
  .replace(/^nvidia$/, "엔비디아").replace(/^skhynix$/, "sk하이닉스").replace(/^samsungelectronics$/, "삼성전자").replace(/^broadcom$/, "브로드컴");
function lookthrough() {
  const held = heldByCode(), agg = {}; let covered = 0;
  held.forEach(h => {
    if (!isETF(h.code, h.name)) { const k = normCo(h.name); const r = agg[k] = agg[k] || { name: h.name, v: 0, via: {} }; r.v += h.eval; r.via[h.name] = (r.via[h.name] || 0) + h.eval; covered += h.eval; return; }
    const L = LT[h.code]; if (!L || !L.constituents) return;
    covered += h.eval;
    L.constituents.forEach(c => {
      const w = Math.max(0, Math.min(100, +c.weight || 0)) / 100; if (!w) return;
      const k = /채권|bond|국고채|현금/i.test(c.name) ? "채권·현금성" : normCo(c.name);
      const r = agg[k] = agg[k] || { name: k === "채권·현금성" ? "채권·현금성 자산" : c.name, v: 0, via: {} };
      r.v += h.eval * w; r.via[h.name] = (r.via[h.name] || 0) + h.eval * w;
    });
  });
  return { held, rows: Object.values(agg).sort((x, y) => y.v - x.v), covered };
}
function renderLookthrough() {
  const held = heldByCode(), etfs = held.filter(h => isETF(h.code, h.name)), have = etfs.filter(h => LT[h.code]);
  $("ltWeb").checked = store.get("pf-ltweb", false);
  $("ltClear").hidden = !have.length || ltBusy;
  $("ltBtn").textContent = have.length && have.length < etfs.length ? `남은 ${etfs.length - have.length}개 ETF 불러오기` : have.length ? "구성종목 다시 합산" : "구성종목 불러와 합산하기";
  if (!have.length) {
    $("ltBody").innerHTML = `<div class="lt-empty"><p>보유한 ETF <b>${etfs.length}개</b>의 상위 구성종목을 ChatGPT에 물어, 각 ETF 평가액에 비중을 곱해 회사별로 더합니다.</p>
      <p>예를 들어 <b>SOL AI반도체TOP2플러스</b>와 <b>채권혼합 ETF</b>, 직접 보유한 <b>SK하이닉스</b>가 사실은 같은 회사에 겹쳐 있는지 한눈에 보입니다.</p>
      <p>결과는 이 브라우저에 저장되어 다음에는 바로 보입니다. ETF 하나당 몇 초가 걸리며, 웹 검색을 켜면 더 정확하지만 느립니다.</p></div>`;
    return;
  }
  const L = lookthrough(), top = L.rows.slice(0, 20), max = top[0] ? top[0].v : 1;
  const viaTxt = r => Object.entries(r.via).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([n]) => n).join(", ") + (Object.keys(r.via).length > 3 ? ` 외 ${Object.keys(r.via).length - 3}개` : "");
  $("ltBody").innerHTML = `<div class="lt-grid"><div>
      <div class="card-head"><h3>회사별 실질 노출 상위 20</h3><span class="fine" style="margin:0">합산 대상 ${man(L.covered)}원 (전체의 ${(L.covered / TOTAL * 100).toFixed(0)}%)</span></div>
      ${top.map((r, i) => `<div class="lt-row"><span class="lt-rank num">${i + 1}</span><span class="nm"><b>${esc(r.name)}</b><span class="via" title="${esc(Object.keys(r.via).join(", "))}">${esc(viaTxt(r))}</span></span>
        <span class="bar"><i style="width:${r.v / max * 100}%"></i></span><span class="v num"><b>${(r.v / TOTAL * 100).toFixed(1)}%</b><br><span class="sub">${man(r.v)}원</span></span></div>`).join("")}
    </div><div class="lt-side">
      <h3>ETF별 구성 자료</h3>
      ${etfs.map(h => { const x = LT[h.code]; return `<div class="lt-etf${x && x.error ? " err" : ""}"><span>${esc(h.name)}</span><span class="mut">${x ? (x.error ? "실패" : `${esc(x.as_of || "")} · <button type="button" data-lt="${h.code}">보기</button>`) : "미조회"}</span></div>`; }).join("")}
      <p class="fine">AI가 답한 구성종목은 운용사 공시와 다를 수 있습니다. 중요한 판단 전에는 운용사 홈페이지의 PDF(구성종목)를 확인하세요.</p>
      <button class="btn gold" type="button" id="ltAsk" style="margin-top:10px">이 결과로 겹침 분석 받기</button>
    </div></div>`;
  $("ltBody").querySelectorAll("[data-lt]").forEach(b => b.onclick = () => showLT(b.dataset.lt));
  $("ltAsk").onclick = () => openChat("실질 보유 종목(구성종목 합산) 결과를 보고, 같은 회사·같은 위험에 중복 노출된 부분과 줄이거나 분산할 방법을 계좌별로 정리해 주세요.");
}
function showLT(code) {
  const x = LT[code]; if (!x) return;
  openDrawer(`${nm(code)} 구성종목`, `${code} · ${x.as_of || ""}`);
  const rows = (x.constituents || []).map(c => `| ${c.name} | ${c.ticker || ""} | ${(+c.weight).toFixed(1)}% |`).join("\n");
  addMsg("ai", mdToHtml(`| 종목 | 티커 | 비중 |\n|---|---|---|\n${rows}\n\n${x.note || ""}`));
}
$("ltWeb").onchange = e => store.set("pf-ltweb", e.target.checked);
$("ltClear").onclick = () => { LT = {}; store.set("pf-lt", LT); renderLookthrough(); runLookthrough(); };
$("ltBtn").onclick = () => runLookthrough();
async function runLookthrough() {
  if (ltBusy) return;
  if (!AI.ai) { toast("서버에 OpenAI 키가 설정되어 있지 않습니다"); return; }
  const etfs = heldByCode().filter(h => isETF(h.code, h.name)), todo = etfs.filter(h => !LT[h.code] || LT[h.code].error);
  if (!todo.length) { renderLookthrough(); toast("모든 ETF의 구성종목이 이미 있습니다"); return; }
  ltBusy = true; $("ltBtn").disabled = true; $("ltClear").hidden = true;
  const web = $("ltWeb").checked; let done = 0;
  const st = () => { $("ltState").innerHTML = `${done}/${todo.length}개 ETF 조회 중…<div class="progress"><i style="width:${done / todo.length * 100}%"></i></div>`; };
  st();
  const queue = [...todo];
  const worker = async () => {
    while (queue.length) {
      const h = queue.shift();
      try {
        const r = await fetch("/api/ai", { method: "POST", headers: { "content-type": "application/json", "x-mode": "lookthrough" }, body: JSON.stringify({ mode: "lookthrough", code: h.code, name: h.name, web }) });
        const j = await r.json();
        if (!r.ok) throw new Error(j.error || r.status);
        LT[h.code] = { as_of: j.as_of, note: j.note, constituents: j.constituents, at: Date.now() };
      } catch (e) { LT[h.code] = { error: String(e.message || e) }; if (/키|한도|모델/.test(String(e.message))) { queue.length = 0; toast(String(e.message)); } }
      done++; st(); store.set("pf-lt", LT);
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  ltBusy = false; $("ltBtn").disabled = false;
  const fails = todo.filter(h => LT[h.code] && LT[h.code].error).length;
  $("ltState").textContent = fails ? `${todo.length - fails}개 완료, ${fails}개 실패 — 다시 누르면 실패한 것만 조회합니다` : `${todo.length}개 ETF 구성종목을 합산했습니다`;
  renderLookthrough();
}

/* ============ 추이·노출 ============ */
let chart = null, trendMode = "idx";
document.querySelectorAll("[data-tm]").forEach(b => b.onclick = () => { trendMode = b.dataset.tm; renderTrend(); });
function renderTrend() {
  document.querySelectorAll("[data-tm]").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.tm === trendMode)));
  const T = D.trend, v = T.value, n = v.length - 1, peak = Math.max(...v);
  $("trendSum").innerHTML = `<span>6개월 전 대비 <b class="${cls(T.portfolio[n] - 100)}">${pct(T.portfolio[n] - 100)}</b></span><span>1개월 전 대비 <b class="${cls(v[n] - v[n - 21])}">${pct((v[n] / v[Math.max(0, n - 21)] - 1) * 100)}</b></span><span>고점 대비 <b class="${cls(v[n] - peak)}">${pct((v[n] / peak - 1) * 100)}</b></span>`;
  renderExpo();
  if (!window.Chart) { setTimeout(renderTrend, 300); return; }
  chart && chart.destroy();
  Chart.defaults.font.family = css("--sans"); Chart.defaults.font.size = 12.5; Chart.defaults.color = css("--mut");
  const base = { borderWidth: 1.6, pointRadius: 0, tension: .25 };
  const ds = trendMode === "idx" ? [
    { ...base, label: "내 포트폴리오", data: T.portfolio, borderColor: css("--gold"), borderWidth: 3, fill: { target: { value: 100 }, above: css("--gold") + "22", below: css("--down") + "14" } },
    { ...base, label: "KODEX 200", data: T.kospi, borderColor: css("--t1"), borderDash: [5, 4] },
    { ...base, label: "S&P500(원화)", data: T.sp500, borderColor: css("--t4"), borderDash: [5, 4] },
    { ...base, label: "나스닥100(원화)", data: T.nasdaq, borderColor: css("--t2"), borderDash: [2, 3] },
  ] : [{ ...base, label: "평가액(추정)", data: v, borderColor: css("--gold"), borderWidth: 2.6, fill: { target: "origin" }, backgroundColor: css("--gold") + "26" }];
  chart = new Chart($("trendChart"), { type: "line", data: { labels: T.dates, datasets: ds },
    options: { responsive: true, maintainAspectRatio: false, animation: reduce() ? false : { duration: 600 }, interaction: { mode: "index", intersect: false },
      plugins: { legend: { position: "bottom", labels: { boxWidth: 14, boxHeight: 2 } },
        tooltip: { callbacks: { label: c => trendMode === "idx" ? `${c.dataset.label}: ${c.parsed.y.toFixed(1)}${c.datasetIndex === 0 ? ` (${man(v[c.dataIndex])}원)` : ""}` : `${man(c.parsed.y)}원` } } },
      scales: { x: { grid: { display: false }, ticks: { maxTicksLimit: 7 } }, y: { grid: { color: css("--line") }, ticks: trendMode === "won" ? { callback: x => eok(x) } : {} } } } });
}
function renderExpo() {
  const b = themeValues(false), f = {}; let T2 = 0;
  ACCTS.forEach(a => { const p = plan(a, targets, S(a.key)); p.rows.forEach(r => { f[r.theme] = (f[r.theme] || 0) + r.afterV; }); T2 += p.T; });
  const rows = D.theme_order.filter(t => b[t] || f[t]).map(t => [t, (b[t] || 0) / TOTAL * 100, (f[t] || 0) / T2 * 100]).sort((x, y) => y[1] - x[1]);
  const aiB = D.ai_themes.reduce((s, t) => s + (b[t] || 0), 0) / TOTAL * 100, aiA = D.ai_themes.reduce((s, t) => s + (f[t] || 0), 0) / T2 * 100;
  $("expo").innerHTML = `<div class="expo-sum"><span>AI·반도체 연동</span><span class="num">${aiB.toFixed(1)}% → ${aiA.toFixed(1)}%</span></div>` +
    rows.map(([t, x, y]) => `<div class="row${D.ai_themes.includes(t) ? " ai" : ""}"><span>${esc(t)}</span><span class="duo"><i style="width:${Math.min(x * 2, 100)}%;background:${themeColor(t)}"></i><b style="width:${Math.min(y * 2, 100)}%;background:${themeColor(t)}"></b></span><span class="num" style="text-align:right">${x.toFixed(1)} → <b>${y.toFixed(1)}%</b></span></div>`).join("") +
    `<p class="fine">막대는 50%를 꽉 찬 길이로 표시했습니다.</p>`;
}

/* ============ 리밸런싱(원본 계산 방식 이식) ============ */
const RISK_CAP = 70, RISK_BUF = 1;
const isRet = a => ["irp", "dc"].includes(a.kind);
const SAFE_RX = /국채|국고채|단기채|회사채|물가채|종합채권|채권혼합|통안채|머니마켓|TDF.*적격|적격.*TDF/;
const isSafe = c => (D.safe_codes || []).includes(c) || (!/선물|레버리지|인버스/.test(nm(c)) && SAFE_RX.test(nm(c)));
let saved = {}, targets = {}, settings = {}, cur = 0, done = {};
const S = k => { const o = settings[k] = settings[k] || {}; if (o.mode == null) o.mode = "full"; if (o.deposit == null) o.deposit = 0; if (o.band == null) o.band = 2; return o; };
function initRebalance() {
  const st = store.get("pf-targets", null);
  saved = st && st.accounts ? st.accounts : clone(D.default_targets || {});
  targets = clone(saved);
  settings = store.get("pf-settings", {});
  done = store.get("pf-done-" + D.generated_at, {});
  cur = Math.min(store.get("pf-rbtab", 0), ACCTS.length - 1);
}
const priceOf = c => (D.prices && D.prices[c]) || 0;
function plan(a, tg, st) {
  const tmap = tg[a.key] || {}, held = Object.fromEntries(a.holdings.map(h => [h.code, h]));
  const codes = [...new Set([...a.holdings.map(h => h.code), ...Object.keys(tmap)])];
  const dep = Math.max(0, +st.deposit || 0), T = a.total + dep;
  const rows = codes.map(c => {
    const h = held[c], price = (h && h.price) || priceOf(c), curV = h ? h.eval : 0, t = tmap[c] == null ? null : +tmap[c];
    return { code: c, name: (h && h.name) || nm(c), theme: themeOf(c), price, qty: h ? h.qty : 0, cur: curV, rate: h ? h.rate : null, t, curPct: a.total ? curV / a.total * 100 : 0, orderQty: 0 };
  });
  const band = +st.band || 0;
  rows.forEach(r => { r.gap = r.t == null ? null : r.cur / T * 100 - r.t; r.off = r.t != null && (Math.abs(r.gap) > band || (r.t === 0 && r.qty > 0)); });
  let avail = a.cash + dep;
  if (st.mode === "full") {
    rows.forEach(r => {
      if (!r.off || !r.price) return;
      const diff = T * r.t / 100 - r.cur;
      if (r.t === 0) r.orderQty = -r.qty; else if (diff < 0) r.orderQty = -Math.min(r.qty, Math.floor(-diff / r.price));
    });
    avail += rows.reduce((s, r) => s + (r.orderQty < 0 ? -r.orderQty * r.price : 0), 0);
    rows.filter(r => r.off && r.price && r.t > 0 && T * r.t / 100 - r.cur > 0).sort((x, y) => x.gap - y.gap).forEach(r => {
      const want = Math.floor((T * r.t / 100 - r.cur) / r.price), can = Math.floor(Math.max(0, avail) / r.price);
      r.orderQty = Math.max(0, Math.min(want, can)); r.short = want - r.orderQty; avail -= r.orderQty * r.price;
    });
    if (rows.some(r => r.orderQty < 0) || avail >= T * 0.01) {
      for (let k = 0; k < 400; k++) {
        const c = rows.filter(r => r.t > 0 && r.price && r.orderQty >= 0 && r.price <= avail && r.cur + (r.orderQty + 1) * r.price - T * r.t / 100 <= r.price / 2)
          .sort((x, y) => ((x.cur + x.orderQty * x.price) / T * 100 - x.t) - ((y.cur + y.orderQty * y.price) / T * 100 - y.t))[0];
        if (!c) break; c.orderQty++; avail -= c.price;
      }
    }
  } else {
    const need = rows.filter(r => r.t > 0 && r.price).map(r => ({ r, short: Math.max(0, T * r.t / 100 - r.cur) })).filter(x => x.short > 0 && (x.r.off || dep > 0));
    const tot = need.reduce((s, x) => s + x.short, 0), scale = tot > 0 ? Math.min(1, Math.max(0, avail) / tot) : 0;
    need.forEach(x => { x.r.orderQty = Math.floor(x.short * scale / x.r.price); avail -= x.r.orderQty * x.r.price; });
    for (let i = 0; i < 400; i++) {
      const c = need.filter(x => x.r.price <= avail && (x.r.cur + (x.r.orderQty + 1) * x.r.price) <= T * x.r.t / 100 * 1.02)
        .sort((p, q) => ((p.r.cur + p.r.orderQty * p.r.price) / T * 100 - p.r.t) - ((q.r.cur + q.r.orderQty * q.r.price) / T * 100 - q.r.t))[0];
      if (!c) break; c.r.orderQty++; avail -= c.r.price;
    }
  }
  let capCut = 0;
  if (isRet(a)) {   // 퇴직연금 위험자산 70% 한도(계산상 69%)
    const limit = T * (RISK_CAP - RISK_BUF) / 100;
    let over = rows.filter(r => !isSafe(r.code)).reduce((s, r) => s + r.cur + r.orderQty * r.price, 0) - limit;
    if (over > 0) rows.filter(r => !isSafe(r.code) && r.orderQty > 0).sort((x, y) => y.orderQty * y.price - x.orderQty * x.price).forEach(r => {
      if (over <= 0) return; const cut = Math.min(r.orderQty, Math.ceil(over / r.price)); r.orderQty -= cut; r.capCut = cut; capCut += cut * r.price; over -= cut * r.price;
    });
    let money = capCut; const pool = rows.filter(r => isSafe(r.code) && r.t > 0 && r.price && r.orderQty >= 0);
    for (let k = 0; k < 3000 && pool.length; k++) {
      const c = pool.filter(r => r.price <= money).sort((x, y) => ((x.cur + x.orderQty * x.price) / T * 100 - x.t) - ((y.cur + y.orderQty * y.price) / T * 100 - y.t))[0];
      if (!c) break; c.orderQty++; c.capFill = (c.capFill || 0) + 1; money -= c.price;
    }
  }
  rows.forEach(r => { r.amount = r.orderQty * r.price; r.afterV = r.cur + r.amount; r.afterPct = T ? r.afterV / T * 100 : 0; });
  const sells = rows.filter(r => r.orderQty < 0), buys = rows.filter(r => r.orderQty > 0);
  const sellSum = -sells.reduce((s, r) => s + r.amount, 0), buySum = buys.reduce((s, r) => s + r.amount, 0);
  return { rows, sells, buys, sellSum, buySum, dep, T, capCut, cashAfter: a.cash + dep + sellSum - buySum,
    maxGap: Math.max(0, ...rows.filter(r => r.t != null).map(r => Math.abs(r.curPct - r.t))),
    tsum: Object.values(tmap).reduce((s, v) => s + (+v || 0), 0), offCount: rows.filter(r => r.off).length, noTarget: rows.filter(r => r.t == null && r.qty > 0) };
}
function renderBench() {
  const P = ACCTS.map(a => plan(a, targets, S(a.key)));
  $("todo").innerHTML = ACCTS.map((a, i) => { const p = P[i], n = p.sells.length + p.buys.length;
    return `<button class="todo-item" type="button" data-i="${i}"><span class="t">${esc(a.name)} ${n ? `<span class="pill warn">${n}건 조정</span>` : `<span class="pill ok">양호</span>`}</span>
      <span class="m"><span>매도 <b class="num down">${p.sells.length ? man(p.sellSum) : "–"}</b></span><span>매수 <b class="num up">${p.buys.length ? man(p.buySum) : "–"}</b></span><span>최대 이탈 ${p.maxGap.toFixed(1)}%p</span></span></button>`; }).join("");
  $("todo").querySelectorAll("[data-i]").forEach(b => b.onclick = () => selectTab(+b.dataset.i));
  $("rbTabs").innerHTML = ACCTS.map((a, i) => { const n = P[i].sells.length + P[i].buys.length;
    return `<button class="tab" role="tab" type="button" aria-selected="${i === cur}" data-i="${i}">${esc(a.name)}${n ? `<span class="badge">${n}</span>` : ""}</button>`; }).join("");
  $("rbTabs").querySelectorAll(".tab").forEach(b => b.onclick = () => selectTab(+b.dataset.i));
  const a = ACCTS[cur], st = S(a.key);
  $("modeFull").setAttribute("aria-pressed", st.mode === "full"); $("modeBuy").setAttribute("aria-pressed", st.mode === "buy");
  if (document.activeElement !== $("deposit")) $("deposit").value = (st.deposit || 0).toLocaleString("ko-KR");
  $("band").value = String(st.band);
  renderEditor(); updateViews();
}
function selectTab(i) { cur = i; store.set("pf-rbtab", i); renderBench(); }
function renderEditor() {
  const a = ACCTS[cur], p = plan(a, targets, S(a.key)), sv = saved[a.key] || {};
  const rows = [...p.rows].sort((x, y) => (y.cur - x.cur) || ((y.t || 0) - (x.t || 0)));
  $("editor").innerHTML = `<thead><tr><th class="name">종목</th><th>현재</th><th>목표</th><th>이탈</th><th>주문</th></tr></thead><tbody>` +
    rows.map(r => `<tr id="r-${r.code}" class="${r.qty ? "" : "zero"}"><td class="name"><b>${esc(r.name)}</b><div class="sub">${r.qty ? `${r.qty.toLocaleString()}주 · ${man(r.cur)}원 · <span class="${cls(r.rate)}">${pct(r.rate)}</span>` : "미보유"} · ${esc(r.theme)}</div></td>
      <td class="num">${r.curPct.toFixed(1)}%</td>
      <td><span class="wt"><button type="button" data-step="-0.5" data-c="${r.code}" aria-label="${esc(r.name)} 목표 0.5%p 낮추기">−</button><input id="w-${r.code}" data-c="${r.code}" inputmode="decimal" value="${r.t ?? ""}" placeholder="–" class="${(sv[r.code] ?? null) !== (r.t ?? null) ? "changed" : ""}" aria-label="${esc(r.name)} 목표 비중"><button type="button" data-step="0.5" data-c="${r.code}" aria-label="${esc(r.name)} 목표 0.5%p 높이기">+</button></span></td>
      <td class="num gapcell"></td><td class="num ordcell"></td></tr>`).join("") + `</tbody>`;
  $("editor").querySelectorAll("input[data-c]").forEach(inp => inp.addEventListener("input", () => {
    const v = inp.value.trim(), t = targets[a.key] = targets[a.key] || {};
    if (v === "") delete t[inp.dataset.c]; else if (!isNaN(+v)) t[inp.dataset.c] = Math.max(0, Math.min(100, +v));
    inp.classList.toggle("changed", (sv[inp.dataset.c] ?? null) !== (t[inp.dataset.c] ?? null)); updateViews();
  }));
  $("editor").querySelectorAll("button[data-step]").forEach(b => b.onclick = () => {
    const t = targets[a.key] = targets[a.key] || {}, c = b.dataset.c;
    t[c] = Math.max(0, Math.min(100, Math.round(((+t[c] || 0) + +b.dataset.step) * 10) / 10));
    const inp = $("w-" + c); inp.value = t[c]; inp.classList.toggle("changed", (sv[c] ?? null) !== t[c]); updateViews();
  });
}
function updateViews() {
  const a = ACCTS[cur], p = plan(a, targets, S(a.key));
  p.rows.forEach(r => {
    const tr = $("r-" + r.code); if (!tr) return;
    tr.classList.toggle("offband", r.off);
    tr.querySelector(".gapcell").innerHTML = r.t == null ? `<span class="mut">–</span>` : `<span class="${cls(r.curPct - r.t)}">${pp(r.curPct - r.t)}</span>`;
    tr.querySelector(".ordcell").innerHTML = r.t == null && r.qty ? `<span class="chip">목표 없음</span>` : !r.price ? `<span class="chip">시세 없음</span>` : !r.orderQty ? `<span class="mut">–</span>` : `<span class="ord ${r.orderQty > 0 ? "up" : "down"}">${r.orderQty > 0 ? "매수" : "매도"} ${Math.abs(r.orderQty).toLocaleString()}주</span>`;
  });
  const ok = Math.abs(p.tsum - 100) < 0.05;
  $("tsum").innerHTML = `목표 합계 <b class="num">${p.tsum.toFixed(1)}%</b> ${ok ? `<span class="pill ok">100% 맞음</span>` : `<span class="pill warn">${p.tsum > 100 ? (p.tsum - 100).toFixed(1) + "%p 초과" : (100 - p.tsum).toFixed(1) + "%p 부족"}</span>`}${p.noTarget.length ? ` <span class="mut">· 목표 미설정: ${p.noTarget.map(r => esc(r.name)).join(", ")}</span>` : ""}`;
  renderTicket(a, p);
  const dirty = JSON.stringify(targets) !== JSON.stringify(saved);
  $("saveBtn").disabled = !dirty;
  $("saveState").textContent = dirty ? "저장하지 않은 변경이 있습니다" : store.get("pf-targets", null) ? "저장된 목표 사용 중" : "기본 목표 사용 중";
}
function renderTicket(a, p) {
  const line = (r, side) => { const id = `${a.key}:${r.code}:${side}:${Math.abs(r.orderQty)}`;
    return `<label class="oline ${done[id] ? "done" : ""}"><input type="checkbox" data-done="${id}" ${done[id] ? "checked" : ""}>
      <span class="nm">${esc(r.name)}<br><span class="sm num">${won(r.price)}원 · ${r.curPct.toFixed(1)}% → ${r.afterPct.toFixed(1)}%</span></span>
      <span style="text-align:right"><span class="q ord ${side === "s" ? "down" : "up"}">${Math.abs(r.orderQty).toLocaleString()}주</span><br><span class="sm num">${won(Math.abs(r.amount))}원</span></span></label>`; };
  let risk = "";
  if (isRet(a)) {
    const T = p.T || 1, ra = p.rows.filter(r => !isSafe(r.code)).reduce((s, r) => s + r.afterV, 0) / T * 100;
    risk = `<div class="tsec"><h4>퇴직연금 위험자산 한도</h4><span class="pill ${ra > RISK_CAP ? "warn" : "ok"}">주문 후 위험자산 ${ra.toFixed(1)}% · 한도 ${RISK_CAP}%</span>${p.capCut ? `<p class="fine">한도 때문에 위험자산 매수 약 ${man(p.capCut)}원을 빼고 안전자산으로 돌렸습니다.</p>` : ""}</div>`;
  }
  $("ticket").innerHTML = `<div class="th"><h3>${esc(a.name)} 주문표</h3><button class="btn ghost" type="button" id="copyBtn">복사</button></div>
    <div class="tsec"><h4><span class="step s">1단계</span>매도 <span class="mut num">${p.sells.length ? won(p.sellSum) + "원" : ""}</span></h4>${p.sells.length ? p.sells.map(r => line(r, "s")).join("") : `<div class="empty">매도할 종목이 없습니다.</div>`}</div>
    <div class="tsec"><h4><span class="step b">2단계</span>매수 <span class="mut num">${p.buys.length ? won(p.buySum) + "원" : ""}</span></h4>${p.buys.length ? p.buys.map(r => line(r, "b")).join("") : `<div class="empty">매수할 종목이 없습니다.</div>`}</div>
    <div class="tsec"><h4>자금 흐름</h4><div class="flow"><span>현재 현금</span><span class="num">${won(a.cash)}</span>${p.dep ? `<span>추가 입금</span><span class="num">+${won(p.dep)}</span>` : ""}
      <span>매도 대금</span><span class="num down">+${won(p.sellSum)}</span><span>매수 대금</span><span class="num up">−${won(p.buySum)}</span>
      <span class="tot">주문 후 현금</span><span class="num tot">${won(p.cashAfter)}</span></div></div>${risk}
    <div class="tsec"><button class="btn gold" type="button" id="ticketAsk" style="width:100%;justify-content:center">이 주문표를 ChatGPT에게 검토받기</button></div>`;
  $("ticket").querySelectorAll("[data-done]").forEach(cb => cb.onchange = () => { done[cb.dataset.done] = cb.checked; store.set("pf-done-" + D.generated_at, done); cb.closest(".oline").classList.toggle("done", cb.checked); });
  const txt = [`[${a.name}] 리밸런싱 주문 (${D.generated_at} 시세 기준)`, ...p.sells.map(r => `매도 ${r.name}(${r.code}) ${Math.abs(r.orderQty)}주 ≈${won(-r.amount)}원`), ...p.buys.map(r => `매수 ${r.name}(${r.code}) ${r.orderQty}주 ≈${won(r.amount)}원`)].join("\n");
  $("copyBtn").onclick = () => navigator.clipboard.writeText(txt).then(() => toast("주문표를 복사했습니다"), () => toast("이 브라우저에서는 복사를 쓸 수 없습니다"));
  $("ticketAsk").onclick = () => openChat(`${a.name}의 리밸런싱 주문표를 검토해 주세요. 계좌 성격(${a.kind})과 세금·수수료, 중복 노출, 매매 순서 측면에서 고칠 점이 있는지 봐 주세요.\n\n${txt || "(주문 없음)"}\n\n목표 비중: ${Object.entries(targets[a.key] || {}).map(([c, v]) => `${nm(c)} ${v}%`).join(", ")}`);
}
$("modeFull").onclick = () => { S(ACCTS[cur].key).mode = "full"; store.set("pf-settings", settings); renderBench(); renderExpo(); };
$("modeBuy").onclick = () => { S(ACCTS[cur].key).mode = "buy"; store.set("pf-settings", settings); renderBench(); renderExpo(); };
$("band").onchange = () => { S(ACCTS[cur].key).band = +$("band").value; store.set("pf-settings", settings); renderBench(); renderExpo(); };
$("deposit").addEventListener("input", () => { S(ACCTS[cur].key).deposit = +$("deposit").value.replace(/[^0-9]/g, "") || 0; store.set("pf-settings", settings); updateViews(); renderExpo(); });
$("deposit").addEventListener("blur", () => { $("deposit").value = (S(ACCTS[cur].key).deposit || 0).toLocaleString("ko-KR"); renderBench(); });
$("saveBtn").onclick = () => { store.set("pf-targets", { accounts: targets, updatedAt: new Date().toISOString() }); saved = clone(targets); renderBench(); renderExpo(); toast("목표 비중을 이 브라우저에 저장했습니다"); };
$("resetBtn").onclick = () => { const a = ACCTS[cur]; targets[a.key] = clone((D.default_targets || {})[a.key] || {}); renderBench(); renderExpo(); toast(`${a.name} 목표를 기본값으로 되돌렸습니다(저장 전)`); };

/* ============ 이슈·제안 ============ */
function renderNews() {
  $("notesAt").textContent = D.notes_at ? `${D.notes_at} 작성` : "";
  $("issues").innerHTML = (D.market || []).map((i, k) => `<article class="issue${i.hot ? " hot" : ""}"><h3 class="t">${i.title}<span class="chip">${esc(i.tag)}</span></h3><p>${i.body}</p>
    ${i.impact ? `<div class="impact"><b>내 계좌 영향</b> ${String(i.impact).replace(/^\s*내 계좌 영향\s*[:·]\s*/, "")}</div>` : ""}
    <div class="links">${(i.links || []).map(([t, u]) => `<a href="${esc(u)}" target="_blank" rel="noopener">${esc(t)} ↗</a>`).join("")}<button class="aibtn" type="button" data-iss="${k}">이 이슈 더 묻기</button></div></article>`).join("");
  $("issues").querySelectorAll("[data-iss]").forEach(b => b.onclick = () => { const i = D.market[+b.dataset.iss]; openChat(`다음 시장 이슈가 내 포트폴리오에 주는 의미와 대응 방안을 설명해 주세요: "${i.title.replace(/<[^>]+>/g, "")}"\n\n${i.body.replace(/<[^>]+>/g, "")}`); });
  const label = { high: "높음", mid: "중간", info: "참고" };
  $("recs").innerHTML = `<h3>포트폴리오 제안</h3>` + (D.recs || []).map(r => `<div class="rec"><div class="rt"><span class="prio ${r.priority}">${label[r.priority] || "참고"}</span><span>${r.title}</span></div><p>${r.body}</p></div>`).join("");
}

/* ============ 종목 추세·위험 ============ */
function spark(vals) {
  if (!vals || vals.length < 2) return "";
  const w = 96, h = 28, mn = Math.min(...vals), mx = Math.max(...vals), rg = mx - mn || 1;
  const pts = vals.map((v, i) => `${(i / (vals.length - 1) * w).toFixed(1)},${(h - 2 - (v - mn) / rg * (h - 4)).toFixed(1)}`);
  const c = vals[vals.length - 1] >= vals[0] ? css("--up") : css("--down"), last = pts[pts.length - 1].split(",");
  return `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" aria-hidden="true"><polyline fill="none" stroke="${c}" stroke-width="1.6" points="${pts.join(" ")}"/><circle cx="${last[0]}" cy="${last[1]}" r="2.4" fill="${c}"/></svg>`;
}
function renderStocks() {
  const r = D.risk || {}, f = (v, d = 1) => v == null ? "–" : v.toFixed(d);
  $("risk").innerHTML = [
    ["연환산 변동성", `${f(r.vol)}%`, r.vol > 30 ? "주식형 평균(15~25%)보다 높음" : "주식형 평균 수준"],
    ["최대 낙폭(6개월)", `${f(r.mdd)}%`, "고점 대비 가장 크게 빠진 폭"],
    ["베타 · 나스닥100", f(r.beta_ndx, 2), r.beta_ndx > 1.2 ? "나스닥보다 크게 출렁임" : "나스닥과 비슷"],
    ["베타 · S&P500", f(r.beta_spx, 2), "원화 기준"],
    ["베타 · KOSPI200", f(r.beta_kospi, 2), `상관 ${f(r.corr_kospi, 2)}`],
    ["실질 종목 수", r.eff_n ? `${f(r.eff_n)}개` : "–", `보유 ${r.n || "–"}개 · 상위 5개 ${f(r.top5)}%`],
  ].map(([k, v, d]) => `<div class="rk"><span class="k">${k}</span><span class="v num">${v}</span><span class="d">${d}</span></div>`).join("");
  const m = {};
  ACCTS.forEach(a => a.holdings.forEach(h => { const x = m[h.code] = m[h.code] || { code: h.code, name: h.name, eval: 0, buy: 0, pl: 0, accts: [] }; x.eval += h.eval; x.buy += h.buy; x.pl += h.pl; x.accts.push(a.name); }));
  const rows = Object.values(m).sort((x, y) => y.eval - x.eval);
  const sig = k => k.above60 == null ? `<span class="sig mid">–</span>` : k.above60 && k.above120 ? `<span class="sig good">상승</span>` : !k.above60 && !k.above120 ? `<span class="sig bad">하락</span>` : `<span class="sig mid">혼조</span>`;
  $("trendTbl").innerHTML = `<thead><tr><th class="name">종목</th><th>평가액</th><th>비중</th><th>수익률</th><th>1주</th><th>1개월</th><th>3개월</th><th>6개월</th><th>고점 대비</th><th>추세</th><th>최근 60일</th><th class="name" style="min-width:150px">보유 계좌</th></tr></thead><tbody>` +
    rows.map(x => { const k = (D.metrics || {})[x.code] || {};
      return `<tr class="click" data-code="${x.code}" tabindex="0"><td class="name"><b>${esc(x.name)}</b><div class="sub">${x.code} · <a href="https://finance.naver.com/item/main.naver?code=${x.code}" target="_blank" rel="noopener" onclick="event.stopPropagation()">네이버 차트 ↗</a></div></td>
      <td class="num">${won(x.eval)}</td><td class="num">${(x.eval / TOTAL * 100).toFixed(1)}%</td><td class="num ${cls(x.pl)}">${pct(x.pl / (x.buy || 1) * 100)}</td>
      <td class="num ${cls(k.r5)}">${pct(k.r5)}</td><td class="num ${cls(k.r20)}">${pct(k.r20)}</td><td class="num ${cls(k.r60)}">${pct(k.r60)}</td><td class="num ${cls(k.r120)}">${pct(k.r120)}</td>
      <td class="num ${cls(k.dd)}">${pct(k.dd)}</td><td>${sig(k)}</td><td>${spark(k.spark)}</td><td class="name sub">${x.accts.map(esc).join(", ")}</td></tr>`; }).join("") + `</tbody>`;
  $("trendTbl").querySelectorAll("tr.click").forEach(tr => { tr.onclick = () => openStock(tr.dataset.code); tr.onkeydown = e => { if (e.key === "Enter") openStock(tr.dataset.code); }; });
  const c = D.corr || {};
  $("pairs").innerHTML = c.high ? `<div><h3>함께 움직이는 쌍 (상관 높음)</h3>${c.high.map(([a, b, v]) => `<div class="pr"><span>${esc(nm(a))} ↔ ${esc(nm(b))}</span><b class="num">${v.toFixed(2)}</b></div>`).join("")}</div>
    <div><h3>따로 움직이는 쌍 (분산 효과)</h3>${(c.low || []).map(([a, b, v]) => `<div class="pr"><span>${esc(nm(a))} ↔ ${esc(nm(b))}</span><b class="num">${v.toFixed(2)}</b></div>`).join("")}<p class="fine">보유 종목 간 평균 상관계수 ${f(c.avg, 2)}. 1에 가까울수록 같이 오르내립니다.</p></div>` : "";
}

/* ============ ChatGPT 서랍 ============ */
let convo = [], streaming = null, lastFocus = null;
$("webToggle").checked = store.get("pf-web", false);
$("webToggle").onchange = e => store.set("pf-web", e.target.checked);
function openDrawer(title, sub) {
  lastFocus = document.activeElement;
  $("drTitle").textContent = title; $("drSub").textContent = sub || "";
  $("drBody").innerHTML = ""; convo = [];
  $("drawer").classList.add("open"); $("drawer").setAttribute("aria-hidden", "false"); $("scrim").hidden = false;
  document.body.style.overflow = "hidden";
  renderSuggest();
  setTimeout(() => $("drClose").focus(), 60);
}
function closeDrawer() {
  if (streaming) streaming.abort();
  $("drawer").classList.remove("open"); $("drawer").setAttribute("aria-hidden", "true"); $("scrim").hidden = true;
  document.body.style.overflow = "";
  lastFocus && lastFocus.focus && lastFocus.focus();
}
$("drClose").onclick = closeDrawer; $("scrim").onclick = closeDrawer;
document.addEventListener("keydown", e => { if (e.key === "Escape" && $("drawer").classList.contains("open")) closeDrawer(); });
function renderSuggest() {
  const qs = ["반도체에 실질적으로 얼마나 몰려 있어?", "IRP·DC 위험자산 한도 안에서 바꿀 점은?", "종합계좌 현대차 손실, 어떻게 정리하는 게 좋을까?", "환율이 오르면 어떤 계좌가 가장 영향받아?"];
  $("suggest").innerHTML = convo.length ? "" : qs.map(q => `<button type="button">${esc(q)}</button>`).join("");
  $("suggest").querySelectorAll("button").forEach(b => b.onclick = () => ask(b.textContent));
}
function addMsg(role, html) { const d = document.createElement("div"); d.className = "msg " + role; d.innerHTML = html; $("drBody").appendChild(d); d.scrollIntoView({ block: "end" }); return d; }

function openStock(code) {
  const h = heldByCode().find(x => x.code === code) || { code, name: nm(code) };
  openDrawer(h.name, `${code} · ${themeOf(code)} · 전체 ${man(h.eval)}원 (${(h.eval / TOTAL * 100).toFixed(1)}%)`);
  stream({ mode: "stock", code, name: h.name }, null);
}
function openChat(q) {
  if (!$("drawer").classList.contains("open")) { openDrawer("ChatGPT에게 묻기", "포트폴리오 전체를 알고 답합니다"); }
  if (q) ask(q);
  else if (!convo.length) { addMsg("ai", `<p class="dr-welcome">다섯 개 계좌의 보유 종목·비중·추세·리밸런싱 목표를 함께 보내 드리니, <b>내 포트폴리오 기준</b>으로 무엇이든 물어보세요. 아래 예시를 눌러도 됩니다.</p>`); setTimeout(() => $("askInput").focus(), 80); }
}
$("chatOpen").onclick = () => openChat();
$("diagBtn").onclick = () => { openDrawer("포트폴리오 전체 진단", `${ACCTS.length}개 계좌 · ${man(TOTAL)}원`); stream({ mode: "portfolio" }, null); };
function ask(q) {
  q = String(q || "").trim(); if (!q || streaming) return;
  addMsg("user", esc(q)); $("askInput").value = ""; renderSuggest();
  stream({ mode: "chat", question: q, history: convo.slice() }, q);
}
$("askForm").onsubmit = e => { e.preventDefault(); ask($("askInput").value); };
$("askInput").addEventListener("keydown", e => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); ask($("askInput").value); } });

async function stream(body, userQ) {
  if (!AI.ai) { addMsg("ai", `<div class="err">서버에 OpenAI API 키가 설정되어 있지 않아 분석할 수 없습니다. 서버의 <code>.env</code>에 <code>OPENAI_API_KEY</code>를 넣고 다시 시작하세요.</div>`); return; }
  body.web = $("webToggle").checked; body.context = buildContext();
  const box = addMsg("ai", `<div class="status">${body.web ? "ChatGPT가 웹 검색과 함께 분석하는 중…" : "ChatGPT가 분석하는 중…"}</div>`);
  const ctrl = new AbortController(); streaming = ctrl; $("askBtn").disabled = true;
  let text = "", sources = [], raf = 0;
  const paint = () => { raf = 0; box.innerHTML = mdToHtml(text) + (sources.length ? `<div class="sources">${sources.map(s => `<a href="${esc(s.url)}" target="_blank" rel="noopener" title="${esc(s.title)}">${esc(s.title)}</a>`).join("")}</div>` : ""); $("drBody").scrollTop = $("drBody").scrollHeight; };
  try {
    const r = await fetch("/api/ai", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: ctrl.signal });
    if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error(j.error || `요청 실패(${r.status})`); }
    const rd = r.body.getReader(), dec = new TextDecoder(); let buf = "";
    for (;;) {
      const { value, done: fin } = await rd.read(); if (fin) break;
      buf += dec.decode(value, { stream: true }); let i;
      while ((i = buf.indexOf("\n\n")) >= 0) {
        const line = buf.slice(0, i).replace(/^data:\s*/, ""); buf = buf.slice(i + 2);
        let ev; try { ev = JSON.parse(line); } catch (e) { continue; }
        if (ev.type === "delta") { text += ev.text; if (!raf) raf = requestAnimationFrame(paint); }
        else if (ev.type === "status" && !text) box.innerHTML = `<div class="status">${esc(ev.text)}</div>`;
        else if (ev.type === "source") sources.push(ev);
        else if (ev.type === "error") throw new Error(ev.text);
      }
    }
    paint();
    if (!text) box.innerHTML = `<div class="err">빈 응답을 받았습니다. 다시 시도해 보세요.</div>`;
    if (userQ) convo.push({ role: "user", content: userQ });
    convo.push({ role: "assistant", content: text });
  } catch (e) {
    if (e.name !== "AbortError") box.innerHTML = (text ? mdToHtml(text) : "") + `<div class="err">${esc(e.message || e)}</div>`;
  } finally { streaming = null; $("askBtn").disabled = false; renderSuggest(); }
}

/* 포트폴리오 요약(모델에 보낼 맥락) */
function buildContext() {
  const L = [];
  L.push(`기준: ${D.generated_at} · 총 평가자산 ${won(TOTAL)}원 · 계좌 ${ACCTS.length}개`);
  const tv = themeValues(true);
  L.push("테마 비중: " + D.theme_order.filter(t => tv[t]).map(t => `${t} ${(tv[t] / TOTAL * 100).toFixed(1)}%`).join(", "));
  ACCTS.forEach(a => {
    const kind = { taxable: "종합(과세)", isa: "ISA(비과세·분리과세)", pension: "연금저축(과세이연, 레버리지·파생형 불가)", irp: "IRP(위험자산 70% 한도)", dc: "DC형 퇴직연금(위험자산 70% 한도)" }[a.kind] || a.kind;
    L.push(`\n[${a.name}] ${kind} · 평가 ${won(a.total)}원 · 현금 ${won(a.cash)}원${a.monthly ? ` · 월 적립 ${won(a.monthly)}원` : ""}`);
    [...a.holdings].sort((x, y) => y.eval - x.eval).forEach(h => {
      const k = (D.metrics || {})[h.code] || {}, t = (targets[a.key] || {})[h.code];
      L.push(`- ${h.name}(${h.code}, ${themeOf(h.code)}) ${(h.eval / a.total * 100).toFixed(1)}%${t != null ? `/목표 ${t}%` : ""} · ${won(h.eval)}원 · 수익률 ${pct(h.buy ? h.pl / h.buy * 100 : h.rate)} · 1개월 ${pct(k.r20)} · 6개월 ${pct(k.r120)} · 고점대비 ${pct(k.dd)}`);
    });
    const miss = Object.entries(targets[a.key] || {}).filter(([c, v]) => v > 0 && !a.holdings.some(h => h.code === c));
    if (miss.length) L.push(`  목표에만 있는 미보유 종목: ${miss.map(([c, v]) => `${nm(c)}(${c}) ${v}%`).join(", ")}`);
  });
  const r = D.risk || {};
  L.push(`\n위험 지표(6개월 추정): 변동성 ${r.vol}% · 최대낙폭 ${r.mdd}% · 베타(나스닥100) ${r.beta_ndx} · 실질 종목 수 ${r.eff_n}`);
  if (D.corr && D.corr.high) L.push("상관 높은 쌍: " + D.corr.high.map(([a, b, v]) => `${nm(a)}↔${nm(b)} ${v}`).join(", "));
  const lt = lookthrough();
  if (lt.rows.length && Object.keys(LT).length) L.push("\nETF 구성종목 합산 실질 노출 상위: " + lt.rows.slice(0, 15).map(x => `${x.name} ${(x.v / TOTAL * 100).toFixed(1)}%`).join(", "));
  if (D.market && D.market.length) L.push("\n최근 시장 이슈: " + D.market.map(i => i.title.replace(/<[^>]+>/g, "")).join(" / "));
  return L.join("\n");
}

/* 작은 마크다운 렌더러: 먼저 전부 이스케이프하고 허용한 서식만 되살린다 */
function mdToHtml(src) {
  const inline = s => esc(s).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<i>$2</i>").replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
  const lines = String(src || "").replace(/\r/g, "").split("\n"), out = []; let list = null, para = [];
  const flushP = () => { if (para.length) { out.push(`<p>${para.map(inline).join("<br>")}</p>`); para = []; } };
  const flushL = () => { if (list) { out.push(`<${list.t}>${list.items.map(x => `<li>${inline(x)}</li>`).join("")}</${list.t}>`); list = null; } };
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (/^\s*\|.*\|\s*$/.test(l) && i + 1 < lines.length && /^\s*\|?[\s:|-]+\|?\s*$/.test(lines[i + 1]) && lines[i + 1].includes("-")) {
      flushP(); flushL();
      const cells = s => s.trim().replace(/^\||\|$/g, "").split("|").map(c => c.trim());
      const head = cells(l); i += 2; const body = [];
      while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) body.push(cells(lines[i++]));
      i--;
      out.push(`<table><thead><tr>${head.map(c => `<th>${inline(c)}</th>`).join("")}</tr></thead><tbody>${body.map(r => `<tr>${r.map(c => `<td>${inline(c)}</td>`).join("")}</tr>`).join("")}</tbody></table>`);
      continue;
    }
    let m;
    if ((m = l.match(/^(#{1,4})\s+(.*)/))) { flushP(); flushL(); out.push(`<h3>${inline(m[2])}</h3>`); }
    else if ((m = l.match(/^\s*[-*•]\s+(.*)/))) { flushP(); if (!list || list.t !== "ul") { flushL(); list = { t: "ul", items: [] }; } list.items.push(m[1]); }
    else if ((m = l.match(/^\s*\d+[.)]\s+(.*)/))) { flushP(); if (!list || list.t !== "ol") { flushL(); list = { t: "ol", items: [] }; } list.items.push(m[1]); }
    else if (/^\s*(---|\*\*\*)\s*$/.test(l)) { flushP(); flushL(); }
    else if (!l.trim()) { flushP(); flushL(); }
    else { flushL(); para.push(l); }
  }
  flushP(); flushL();
  return out.join("");
}

/* ============ 화면 밝기·데이터 불러오기 ============ */
$("themeBtn").onclick = () => {
  const r = document.documentElement, dark = r.dataset.theme !== "dark";
  r.dataset.theme = dark ? "dark" : "light"; store.set("pf-theme", r.dataset.theme);
  if (D) { renderRibbon(); renderAccounts(); renderTrend(); renderStocks(); }
};
$("importBtn").onclick = () => {
  if (store.get("pf-data", null) && confirm("불러온 데이터를 지우고 서버의 기본 데이터로 돌아갈까요?\n(취소를 누르면 새 파일을 고릅니다)")) { store.del("pf-data"); location.reload(); return; }
  $("importFile").click();
};
$("importFile").onchange = async e => {
  const f = e.target.files[0]; if (!f) return;
  try {
    const j = JSON.parse(await f.text());
    if (!Array.isArray(j.accounts) || !j.trend || !j.theme_order) throw new Error("accounts·trend·theme_order 항목이 필요합니다");
    store.set("pf-data", j); toast("새 데이터를 불러왔습니다"); setTimeout(() => location.reload(), 600);
  } catch (err) { toast("파일 형식이 맞지 않습니다: " + err.message); }
};

boot();
