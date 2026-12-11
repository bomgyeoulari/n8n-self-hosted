"use strict";
/* ============ 공통 도구 ============ */
const $ = id => document.getElementById(id);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const won = v => v == null || isNaN(v) ? "–" : Math.round(v).toLocaleString("ko-KR");
const man = v => v == null || isNaN(v) ? "–" : Math.round(v / 10000).toLocaleString("ko-KR") + "만";
const eok = v => { if (v == null || isNaN(v)) return "–"; const e = Math.floor(Math.abs(v) / 1e8), m = Math.round((Math.abs(v) % 1e8) / 1e4); return (v < 0 ? "-" : "") + (e ? `${e}억` : "") + (m || !e ? `${e ? " " : ""}${m.toLocaleString("ko-KR")}만` : ""); };
const pct = (v, d = 1) => v == null || isNaN(v) ? "–" : (v > 0 ? "+" : "") + v.toFixed(d) + "%";
const pp = (v, d = 1) => v == null ? "–" : (v > 0 ? "+" : "") + v.toFixed(d) + "%p";
const sgn = v => (v > 0 ? "+" : "");
const cls = v => !v ? "" : v > 0 ? "up" : "down";
const css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
/* 데이터·AI에서 온 문장: 전부 이스케이프한 뒤 <b>만 되살린다 */
const safeB = s => esc(String(s ?? "").replace(/<(?!\/?b>)[^>]*>/gi, "")).replace(/&lt;(\/?)b&gt;/g, "<$1b>");
const plain = s => String(s ?? "").replace(/<[^>]+>/g, "");
const okUrl = u => { try { const x = new URL(u); return /^https?:$/.test(x.protocol) ? x.href : null; } catch (e) { return null; } };
const clone = o => JSON.parse(JSON.stringify(o));
const num = s => +String(s ?? "").replace(/[^0-9.-]/g, "") || 0;
const local = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} },
  del(k) { try { localStorage.removeItem(k); } catch (e) {} },
};
function toast(t, ms = 2800) { const el = $("toast"); el.textContent = t; el.hidden = false; clearTimeout(toast.h); toast.h = setTimeout(() => (el.hidden = true), ms); }
const reduce = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const isDark = () => document.documentElement.dataset.theme === "dark";
const KST = () => new Date(Date.now() + 9 * 3600e3);
const parseKST = s => { const m = String(s || "").match(/(\d{4})-(\d{2})-(\d{2})(?:\s+(\d{2}):(\d{2}))?/); return m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0))) : null; };
async function api(path, opt = {}) {
  const r = await fetch(path, Object.assign({ cache: "no-store" }, opt, opt.body && typeof opt.body !== "string" ? { body: JSON.stringify(opt.body), headers: Object.assign({ "content-type": "application/json" }, opt.headers || {}) } : {}));
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `요청 실패(${r.status})`);
  return j;
}

/* ============ 테마 색 (검증한 팔레트: 어두운 면·밝은 면 각각) ============ */
const THEME_ORDER = ["반도체", "미국 빅테크", "AI 전력·인프라", "미국 대표지수", "휴머노이드·로봇", "국내 대표지수", "국내 개별주", "방산·우주·보안", "채권혼합·TDF", "배당", "금", "기타", "현금"];
const TC_DARK = ["#e76624", "#ef8f55", "#f5b385", "#338ced", "#e24d8b", "#9887ef", "#b8adf4", "#0aac23", "#00a888", "#eb6263", "#d28e05", "#6b7394", "#8d94b0"];
const TC_LIGHT = ["#f47230", "#f6935c", "#f9b78f", "#257de0", "#ee7fac", "#6a4ce2", "#9a88ec", "#008a17", "#00b894", "#ec4647", "#f2a600", "#8a90a6", "#b4b9c9"];
const themeColor = (t, dark = isDark()) => { const i = THEME_ORDER.indexOf(t); return (dark ? TC_DARK : TC_LIGHT)[i < 0 ? 11 : i]; };
const themeList = () => [...THEME_ORDER, ...((D && D.theme_order) || []).filter(t => !THEME_ORDER.includes(t))];

/* ============ 전역 상태 ============ */
let D = null, ACCTS = [], TOTAL = 0, STATUS = { ai: false, model: "" }, HIST = { snapshots: [] };
let ST = { targets: null, settings: {}, profile: {}, tax: {}, themes: {} };   // 서버(state.json)에 저장되는 내 설정
const nm = c => (D.names && D.names[c]) || c;
const themeOf = c => (ST.themes && ST.themes[c]) || (D.themes && D.themes[c]) || "기타";
const isETF = (c, name) => /^(KODEX|TIGER|RISE|ACE|SOL|PLUS|KIWOOM|HANARO|KoAct|TIME|1Q|WON|BNK|KOSEF|ARIRANG|KBSTAR|TRUSTON|TREX|HK|IBK|UNICORN|마이티|파워)\b/i.test(name || nm(c));
const AI_THEMES = () => (D.ai_themes && D.ai_themes.length ? D.ai_themes : ["반도체", "미국 빅테크", "AI 전력·인프라"]);
const PROFILE_DEFAULT = { maxDD: 25, aiCap: 40, singleCap: 15, cashMax: 10, goal: 1000000000, goalYear: KST().getUTCFullYear() + 15, monthly: null, expRet: 6, vol: null };
const P = () => Object.assign({}, PROFILE_DEFAULT, ST.profile || {});

/* ============ 부팅 ============ */
async function boot() {
  const th = local.get("pf-theme", null) || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
  document.documentElement.dataset.theme = th;
  if (local.get("pf-private", false)) document.body.classList.add("private");
  const override = local.get("pf-data", null);
  try {
    const [d, s, st] = await Promise.all([
      override && override.accounts ? override : api("/api/portfolio"),
      api("/api/state").catch(() => null),
      api("/api/status").catch(() => ({ ai: false, offline: true })),
    ]);
    D = d; STATUS = st; STATUS.override = !!override;
    loadState(s);
  } catch (e) {
    $("main").innerHTML = `<div class="card" style="margin-top:40px"><h3>포트폴리오 데이터를 불러오지 못했습니다</h3><p class="mut">서버(<code>node server.js</code>)로 페이지를 열었는지, <code>data/</code> 폴더에 포트폴리오 파일이 있는지 확인하세요. (${esc(e.message)})</p></div>`;
    return;
  }
  api("/api/history").then(h => { HIST = h; if (trendMode === "real") renderTrend(); }).catch(() => {});
  setData(D, true);
  scrollSpy();
}
function setData(d, first) {
  D = d;
  D.prices = D.prices || {}; D.names = D.names || {}; D.themes = D.themes || {};
  ACCTS = (D.accounts || []).filter(a => !a.error);
  TOTAL = ACCTS.reduce((s, a) => s + (a.total || 0), 0);
  initRebalance(first);
  renderAll();
}
function renderAll() {
  const safe = (name, fn) => { try { fn(); } catch (e) { console.error(name, e); } };
  safe("hero", renderHero); safe("ribbon", renderRibbon); safe("checkup", renderCheckup); safe("accounts", renderAccounts);
  safe("lookthrough", renderLookthrough); safe("trend", renderTrend); safe("bench", renderBench); safe("stress", renderStress);
  safe("goals", renderGoals); safe("news", renderNews); safe("stocks", renderStocks); safe("status", renderStatus);
}

/* ============ 내 설정 저장(서버 우선, 브라우저 보조) ============ */
function loadState(s) {
  const migrate = !s || !s.updatedAt;
  s = s && s.updatedAt ? s : local.get("pf-state", {}) || {};
  if (migrate && !s.targets) { const old = local.get("pf-targets", null); if (old && old.accounts) s.targets = old.accounts; s.settings = local.get("pf-settings", {}); }
  ST = { targets: s.targets || null, settings: s.settings || {}, profile: s.profile || {}, tax: s.tax || {}, themes: s.themes || {} };
  if (migrate && (ST.targets || Object.keys(ST.profile).length)) saveState(true);
}
let saveTimer = 0;
function saveState(now) {
  local.set("pf-state", ST);
  clearTimeout(saveTimer);
  const go = () => api("/api/state", { method: "PUT", body: ST }).then(() => { $("syncState").textContent = "서버에 저장됨"; $("syncState").className = "sync ok"; })
    .catch(() => { $("syncState").textContent = "브라우저에만 저장됨"; $("syncState").className = "sync warn"; });
  if (now === true) go(); else saveTimer = setTimeout(go, 600);
}

/* ============ 상단 메뉴 동작 ============ */
function renderStatus() {
  const b = $("srcBadge"), s = STATUS;
  const at = parseKST(D.generated_at), age = at ? (KST() - at) / 864e5 : 99;
  let txt, kind;
  if (s.override) { txt = "불러온 파일"; kind = "warn"; }
  else if (D.sample) { txt = "샘플 데이터"; kind = "warn"; }
  else if (age > 3) { txt = `${Math.floor(age)}일 전 시세`; kind = "warn"; }
  else { txt = s.kis ? "한국투자증권 연동" : "시세 연동"; kind = "ok"; }
  b.textContent = txt; b.className = "badge-src " + kind;
  $("aiState").textContent = s.ai ? `연결됨 · ${s.model}` : s.offline ? "서버에 연결되지 않았습니다" : "서버에 OpenAI 키가 없어 꺼져 있습니다";
  $("aiState").className = "ai-state" + (s.ai ? "" : " off");
  $("drModel").textContent = s.ai ? `모델 ${s.model}` : "AI 꺼짐";
}
async function doRefresh() {
  const btn = $("refreshBtn");
  if (btn.classList.contains("busy")) return;
  if (STATUS.override) { toast("파일에서 불러온 데이터를 보는 중입니다. 서버 데이터로 돌아간 뒤 새로고침하세요."); return; }
  btn.classList.add("busy"); btn.setAttribute("aria-busy", "true");
  toast(STATUS.kis ? "한국투자증권에서 잔고와 시세를 가져오는 중…" : "시세를 가져오는 중… (종목 수에 따라 10~30초)", 30000);
  try {
    const j = await api("/api/refresh", { method: "POST" });
    setData(j.portfolio);
    STATUS = await api("/api/status").catch(() => STATUS); renderStatus();
    HIST = await api("/api/history").catch(() => HIST);
    const r = j.refresh, bad = r.log.filter(l => l.level !== "ok");
    if (bad.length) showLog(r); else toast(r.log.map(l => l.text).join(" · ") || "새로고침했습니다", 4000);
  } catch (e) { toast("새로고침 실패: " + e.message, 5000); }
  finally { btn.classList.remove("busy"); btn.removeAttribute("aria-busy"); }
}
function showLog(r) {
  openDialog("logDlg");
  $("logBody").innerHTML = `<p class="mut">${esc(r.at)}</p>` + r.log.map(l => `<p class="log ${l.level}">${esc(l.text)}</p>`).join("") +
    `<p class="fine">시세는 ${STATUS.kis ? "한국투자증권 Open API에서 먼저 가져오고, 실패하면 네이버 금융 차트에서" : "네이버 금융 차트(비공식 공개 주소)에서"} 가져옵니다. 회사·학교 네트워크에서는 막힐 수 있습니다.</p>`;
}
$("refreshBtn").onclick = doRefresh;
$("privBtn").onclick = () => { const on = document.body.classList.toggle("private"); local.set("pf-private", on); $("privBtn").setAttribute("aria-pressed", on); toast(on ? "금액을 가렸습니다" : "금액을 다시 표시합니다"); };
$("privBtn").setAttribute("aria-pressed", document.body.classList.contains("private"));
$("themeBtn").onclick = () => {
  const r = document.documentElement; r.dataset.theme = isDark() ? "light" : "dark"; local.set("pf-theme", r.dataset.theme);
  if (D) { renderRibbon(); renderAccounts(); renderTrend(); renderStocks(); renderStress(); renderGoals(); }
};

/* 파일 내보내기·불러오기 */
function exportData() {
  const blob = new Blob([JSON.stringify({ portfolio: D, state: ST, exported_at: new Date().toISOString() }, null, 1)], { type: "application/json" });
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = `portfolio-${KST().toISOString().slice(0, 10)}.json`; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
function importData() {
  if (local.get("pf-data", null) && confirm("파일에서 불러온 데이터를 지우고 서버 데이터로 돌아갈까요?\n(취소를 누르면 새 파일을 고릅니다)")) { local.del("pf-data"); location.reload(); return; }
  $("importFile").click();
}
$("importFile").onchange = async e => {
  const f = e.target.files[0]; if (!f) return;
  try {
    let j = JSON.parse(await f.text());
    if (j.portfolio) { if (j.state) { loadState(Object.assign({ updatedAt: 1 }, j.state)); saveState(true); } j = j.portfolio; }
    if (!Array.isArray(j.accounts)) throw new Error("accounts 항목이 필요합니다");
    local.set("pf-data", j); toast("파일 데이터를 불러왔습니다(이 브라우저에서만)"); setTimeout(() => location.reload(), 700);
  } catch (err) { toast("파일 형식이 맞지 않습니다: " + err.message); }
};

/* ============ 대화상자 ============ */
let dlgReturn = null;
function openDialog(id) { const d = $(id); dlgReturn = document.activeElement; if (!d.open) d.showModal(); }
function closeDialog(id) { const d = $(id); if (d.open) d.close(); }
$$("dialog").forEach(d => {
  d.addEventListener("click", e => { if (e.target === d) d.close(); });   // 바깥 클릭으로 닫기
  d.addEventListener("close", () => dlgReturn && dlgReturn.focus && dlgReturn.focus());
  $$("[data-close]", d).forEach(b => b.onclick = () => d.close());
});

/* ============ 스크롤 위치 표시 ============ */
function scrollSpy() {
  const links = $$(".nav-links a"), map = new Map(links.map(a => [a.getAttribute("href").slice(1), a]));
  const io = new IntersectionObserver(es => es.forEach(e => {
    if (!e.isIntersecting) return;
    links.forEach(a => a.removeAttribute("aria-current"));
    const a = map.get(e.target.id); if (a) { a.setAttribute("aria-current", "true"); a.scrollIntoView({ block: "nearest", inline: "nearest" }); }
  }), { rootMargin: "-45% 0px -50% 0px" });
  map.forEach((a, id) => { const s = $(id); s && io.observe(s); });
}
const jump = id => { const el = $(id); if (el) el.scrollIntoView({ behavior: reduce() ? "auto" : "smooth" }); };

/* ============ 명령 팔레트 (Ctrl/⌘ + K) ============ */
function commands() {
  const c = [
    ["새로고침 — 잔고·시세 다시 가져오기", "새로고침 시세 잔고 refresh", doRefresh],
    ["ChatGPT 전체 진단", "진단 분석 ai chatgpt", () => $("diagBtn").click()],
    ["ChatGPT에게 묻기", "질문 대화 chat", () => openChat()],
    ["보유 편집 — 수량·평단·현금 고치기", "편집 보유 수량 입력", openHoldings],
    ["내 원칙 — 감내 낙폭·상한·목표·세금", "설정 원칙 목표 세금 profile", openSettings],
    ["시장 브리핑 새로 쓰기 (웹 검색)", "브리핑 뉴스 이슈", () => { jump("news"); regenBriefing(); }],
    ["금액 가리기/보이기", "숨김 프라이버시 privacy", () => $("privBtn").click()],
    ["밝게/어둡게", "다크 테마 dark", () => $("themeBtn").click()],
    ["백업 파일 내려받기", "내보내기 export 백업", exportData],
    ["파일에서 불러오기", "불러오기 import", importData],
  ];
  $$(".nav-links a").forEach(a => c.push([`이동 — ${a.textContent}`, "이동 " + a.textContent, () => jump(a.getAttribute("href").slice(1))]));
  if (D) {
    const seen = new Set();
    ACCTS.forEach(a => a.holdings.forEach(h => { if (seen.has(h.code)) return; seen.add(h.code); c.push([`${h.name} — ChatGPT 종목 분석`, `${h.name} ${h.code} 종목`, () => openStock(h.code)]); }));
  }
  return c;
}
let palSel = 0, palList = [];
function openPalette() { openDialog("palDlg"); $("palInput").value = ""; renderPalette(); setTimeout(() => $("palInput").focus(), 30); }
function renderPalette() {
  const q = $("palInput").value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  palList = commands().filter(([t, k]) => q.every(w => (t + " " + k).toLowerCase().includes(w))).slice(0, 12);
  palSel = Math.min(palSel, Math.max(0, palList.length - 1));
  $("palList").innerHTML = palList.map(([t], i) => `<li role="option" id="pal-${i}" aria-selected="${i === palSel}" data-i="${i}">${esc(t)}</li>`).join("") || `<li class="mut">맞는 명령이 없습니다</li>`;
  $("palInput").setAttribute("aria-activedescendant", palList.length ? `pal-${palSel}` : "");
  $$("#palList [data-i]").forEach(li => li.onclick = () => runPal(+li.dataset.i));
}
function runPal(i) { const c = palList[i]; if (!c) return; closeDialog("palDlg"); setTimeout(c[2], 30); }
$("palInput").addEventListener("input", () => { palSel = 0; renderPalette(); });
$("palInput").addEventListener("keydown", e => {
  if (e.key === "ArrowDown") { palSel = Math.min(palList.length - 1, palSel + 1); renderPalette(); e.preventDefault(); }
  else if (e.key === "ArrowUp") { palSel = Math.max(0, palSel - 1); renderPalette(); e.preventDefault(); }
  else if (e.key === "Enter" && !e.isComposing) { runPal(palSel); e.preventDefault(); }
});
$("palBtn").onclick = openPalette;
document.addEventListener("keydown", e => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); $("palDlg").open ? closeDialog("palDlg") : openPalette(); }
  else if (e.key === "/" && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName) && !document.querySelector("dialog[open]")) { e.preventDefault(); openPalette(); }
});

document.addEventListener("DOMContentLoaded", boot);
$("expBtn").onclick = exportData;
$("impBtn").onclick = importData;
