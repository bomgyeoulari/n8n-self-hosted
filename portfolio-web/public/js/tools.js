"use strict";
/* ============ 스트레스 테스트 ============ */
// 테마 순서: 반도체, 미국 빅테크, AI 전력·인프라, 미국 대표지수, 휴머노이드·로봇, 국내 대표지수, 국내 개별주, 방산·우주·보안, 채권혼합·TDF, 배당, 금, 기타, 현금
const PRESETS = {
  ai: { name: "AI·반도체 조정", note: "AI 투자 기대가 꺾이며 반도체·빅테크가 동반 조정하는 상황을 가정했습니다.", s: [-30, -20, -25, -12, -25, -15, -12, -8, -5, -5, 3, -10, 0] },
  rate: { name: "2022년형 금리 충격", note: "물가·금리 급등으로 성장주와 채권이 함께 빠졌던 2022년과 비슷한 흐름을 가정했습니다.", s: [-35, -30, -25, -20, -30, -22, -20, -10, -15, -10, -2, -15, 0] },
  krw: { name: "원화 강세 10%", note: "달러 대비 원화가 10% 오를 때 해외 자산의 원화 환산 가치가 줄어드는 효과만 단순 반영했습니다.", s: [-5, -10, -10, -10, -8, 0, 0, -3, -6, -3, -8, -3, 0] },
  kospi: { name: "코스피 급락", note: "국내 증시만 크게 빠지고 해외 자산은 상대적으로 덜 빠지는 상황을 가정했습니다.", s: [-25, -5, -8, -5, -18, -20, -22, -15, -6, -12, 4, -10, 0] },
};
let shocks = local.get("pf-shocks", null) || Object.fromEntries(THEME_ORDER.map((t, i) => [t, PRESETS.ai.s[i]]));
let preset = local.get("pf-preset", "ai");
function setPreset(k) { preset = k; THEME_ORDER.forEach((t, i) => { shocks[t] = PRESETS[k].s[i]; }); local.set("pf-preset", k); local.set("pf-shocks", shocks); renderStress(); }
function renderStress() {
  const tv = themeValues(false), present = themeList().filter(t => tv[t] > 0);
  $("presets").innerHTML = Object.entries(PRESETS).map(([k, p]) => `<button type="button" aria-pressed="${preset === k}" data-p="${k}">${esc(p.name)}</button>`).join("") + `<button type="button" aria-pressed="${preset === "custom"}" data-p="custom">직접 조정</button>`;
  $$("#presets [data-p]").forEach(b => b.onclick = () => b.dataset.p === "custom" ? (preset = "custom", local.set("pf-preset", "custom"), renderStress()) : setPreset(b.dataset.p));
  $("sliders").innerHTML = present.map(t => { const v = shocks[t] ?? -10; return `<label class="sl"><span class="sl-n"><i class="dot" style="background:${themeColor(t)}"></i>${esc(t)} <span class="mut num">${man(tv[t])}</span></span>
    <input type="range" min="-50" max="30" step="1" value="${v}" data-t="${esc(t)}" aria-label="${esc(t)} 가격 변화"><output class="num ${cls(v)}">${pct(v, 0)}</output></label>`; }).join("");
  $$("#sliders input").forEach(inp => inp.oninput = () => { shocks[inp.dataset.t] = +inp.value; preset = "custom"; local.set("pf-shocks", shocks); local.set("pf-preset", "custom"); $$("#presets [data-p]").forEach(b => b.setAttribute("aria-pressed", b.dataset.p === "custom")); inp.nextElementSibling.textContent = pct(+inp.value, 0); inp.nextElementSibling.className = "num " + cls(+inp.value); stressResult(); });
  $("stressNote").textContent = preset !== "custom" ? PRESETS[preset].note : "테마별 막대를 움직여 직접 가정을 만들었습니다.";
  stressResult();
}
function stressResult() {
  const sh = c => (shocks[themeOf(c)] ?? 0) / 100;
  const per = ACCTS.map(a => { const d = a.holdings.reduce((s, h) => s + h.eval * sh(h.code), 0); return { a, d, p: d / (a.total || 1) * 100 }; });
  const loss = per.reduce((s, x) => s + x.d, 0), lp = loss / (TOTAL || 1) * 100, pr = P();
  const v = (D.trend && D.trend.value) || [], peak = Math.max(...v, TOTAL), ddNow = TOTAL / peak - 1, comb = ((1 + ddNow) * (1 + loss / TOTAL) - 1) * 100;
  const items = []; ACCTS.forEach(a => a.holdings.forEach(h => items.push({ name: h.name, acc: a.name, d: h.eval * sh(h.code) })));
  items.sort((x, y) => x.d - y.d);
  const maxAbs = Math.max(1, ...per.map(x => Math.abs(x.p)));
  const over = -comb > pr.maxDD;
  $("stressOut").innerHTML = `<div class="so-head"><div><span class="k">예상 변화</span><b class="num ${cls(loss)}">${sgn(loss)}${man(loss)}원</b><span class="num ${cls(loss)}">${pct(lp)}</span></div>
      <div><span class="k">충격 후 총자산</span><b class="num">${eok(TOTAL + loss)}</b></div>
      <div><span class="k">고점 대비 누적 낙폭</span><b class="num ${over ? "down" : ""}">${pct(comb)}</b><span class="pill ${over ? "warn" : "ok"}">감내 ${pr.maxDD}% ${over ? "초과" : "이내"}</span></div></div>
    <h4>계좌별</h4>${per.map(x => `<div class="so-row"><span>${esc(x.a.name)}</span><span class="so-bar"><i class="${x.d < 0 ? "neg" : "pos"}" style="width:${Math.abs(x.p) / maxAbs * 100}%"></i></span><span class="num ${cls(x.d)}">${pct(x.p)} · ${sgn(x.d)}${man(x.d)}</span></div>`).join("")}
    <h4>가장 크게 빠지는 종목</h4>${items.slice(0, 5).map(i => `<div class="so-row t"><span>${esc(i.name)} <span class="sub">${esc(i.acc)}</span></span><span class="num ${cls(i.d)}">${sgn(i.d)}${man(i.d)}원</span></div>`).join("")}
    <button class="linkbtn" type="button" id="stressAsk">이 시나리오에 대비하는 방법 ChatGPT에게 묻기 →</button>`;
  $("stressAsk").onclick = () => openChat(`스트레스 시나리오 "${preset === "custom" ? "직접 조정" : PRESETS[preset].name}"(테마별 가정: ${themeList().filter(t => themeValues(false)[t]).map(t => `${t} ${shocks[t] ?? 0}%`).join(", ")})에서 내 포트폴리오는 ${pct(lp)}(${man(loss)}원) 변하고 고점 대비 누적 낙폭은 ${pct(comb)}로 계산됩니다. 내 감내 낙폭 ${pr.maxDD}%를 기준으로 미리 해 둘 만한 조정이 있는지 검토해 주세요.`);
}

/* ============ 목표 시뮬레이션 (몬테카를로) ============ */
let goalChart = null;
function mulberry(a) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
function simulate(start, monthly, years, mu, sigma, N = 2000) {
  const rnd = mulberry(20261211), gauss = () => { let u = 0; while (!u) u = rnd(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rnd()); };
  const m = Math.max(1, Math.round(years * 12)), dm = mu / 12 - sigma * sigma / 24, sm = sigma / Math.sqrt(12);
  const yearly = Array.from({ length: Math.ceil(m / 12) + 1 }, () => []);
  for (let n = 0; n < N; n++) {
    let v = start; yearly[0].push(v);
    for (let k = 1; k <= m; k++) { v = v * Math.exp(dm + sm * gauss()) + monthly; if (k % 12 === 0 || k === m) yearly[Math.ceil(k / 12)].push(v); }
  }
  const q = (arr, p) => { const s = arr.slice().sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
  return { yearly: yearly.map(a => ({ p10: q(a, .1), p50: q(a, .5), p90: q(a, .9) })), end: yearly[yearly.length - 1] };
}
function goalParams() {
  const pr = P(), y = KST().getUTCFullYear();
  const monthly = pr.monthly != null && pr.monthly !== "" ? +pr.monthly : ACCTS.reduce((s, a) => s + (+a.monthly || 0), 0);
  const vol = pr.vol != null && pr.vol !== "" ? +pr.vol : Math.max(8, Math.min(35, +(D.risk && D.risk.vol) || 18));
  return { goal: +pr.goal || 0, year: Math.max(y + 1, +pr.goalYear || y + 10), monthly, mu: (+pr.expRet || 0) / 100, vol: vol / 100, y };
}
function renderGoals() { renderGoalSim(); renderTax(); }
function renderGoalSim() {
  const g = goalParams(), years = g.year - g.y, sim = simulate(TOTAL, g.monthly, years, g.mu, g.vol);
  const prob = sim.end.filter(v => v >= g.goal).length / sim.end.length * 100, last = sim.yearly[sim.yearly.length - 1];
  const gm = Math.exp(g.mu / 12 - g.vol * g.vol / 24) - 1, n = years * 12, f = Math.pow(1 + gm, n);
  const need = g.goal ? Math.max(0, (g.goal - TOTAL * f) * gm / (f - 1 || 1)) : 0;
  $("gGoal").value = g.goal ? Math.round(g.goal / 1e4).toLocaleString("ko-KR") : ""; $("gYear").value = g.year;
  $("gMonthly").value = Math.round(g.monthly).toLocaleString("ko-KR"); $("gRet").value = (g.mu * 100).toFixed(1); $("gVol").value = (g.vol * 100).toFixed(0);
  $("goalSum").innerHTML = `<div><span class="k">${g.year}년 목표 달성 확률</span><b class="num big ${prob >= 70 ? "okc" : prob >= 40 ? "" : "down"}">${prob.toFixed(0)}%</b></div>
    <div><span class="k">중간 시나리오(P50)</span><b class="num">${eok(last.p50)}</b><span class="sub">하위 10% ${eok(last.p10)}<br>상위 10% ${eok(last.p90)}</span></div>
    <div><span class="k">중간값 기준 필요한 월 적립</span><b class="num">${need ? man(need) + "원" : "추가 적립 없이 도달"}</b><span class="sub">현재 월 ${man(g.monthly)}원</span></div>`;
  if (!window.Chart) { setTimeout(renderGoalSim, 300); return; }
  goalChart && goalChart.destroy();
  const labels = sim.yearly.map((_, i) => String(g.y + i)), gold = css("--gold"), acc = css("--accent");
  goalChart = new Chart($("goalChart"), { type: "line", data: { labels, datasets: [
    { label: "상위 10%", data: sim.yearly.map(x => x.p90), borderColor: acc + "55", borderWidth: 1, pointRadius: 0, fill: false },
    { label: "하위~상위 10% 범위", data: sim.yearly.map(x => x.p10), borderColor: acc + "55", borderWidth: 1, pointRadius: 0, fill: "-1", backgroundColor: acc + "1c" },
    { label: "중간(P50)", data: sim.yearly.map(x => x.p50), borderColor: acc, borderWidth: 2.4, pointRadius: 0, pointHoverRadius: 4 },
    { label: "목표", data: labels.map(() => g.goal || null), borderColor: gold, borderWidth: 2, borderDash: [6, 5], pointRadius: 0 },
  ] }, options: { responsive: true, maintainAspectRatio: false, animation: reduce() ? false : { duration: 500 }, interaction: { mode: "index", intersect: false },
    plugins: { legend: { position: "bottom", labels: { boxWidth: 14, boxHeight: 2, filter: i => i.text !== "상위 10%" } }, tooltip: { callbacks: { label: c => `${c.datasetIndex === 1 ? "하위 10%" : c.dataset.label}: ${eok(c.parsed.y)}` } } },
    scales: { x: { grid: { display: false }, ticks: { maxTicksLimit: 8 } }, y: { grid: { color: css("--line") }, border: { display: false }, ticks: { callback: x => eok(x) } } } } });
}
["gGoal", "gYear", "gMonthly", "gRet", "gVol"].forEach(id => $(id).addEventListener("change", () => {
  const p = ST.profile = ST.profile || {};
  p.goal = num($("gGoal").value) * 1e4; p.goalYear = num($("gYear").value); p.monthly = num($("gMonthly").value); p.expRet = +$("gRet").value || 0; p.vol = +$("gVol").value || null;
  saveState(); renderGoals();
}));

/* ============ 연금·ISA 세제 ============ */
const TAX = { pensionCap: 6e6, totalCap: 9e6, isaBonusCap: 3e6, rateLow: 0.165, rateHigh: 0.132 };
function taxInfo() {
  const t = ST.tax || {}, now = KST(), month = now.getUTCMonth() + 1;
  const pm = ACCTS.filter(a => a.kind === "pension").reduce((s, a) => s + (+a.monthly || 0), 0), im = ACCTS.filter(a => a.kind === "irp").reduce((s, a) => s + (+a.monthly || 0), 0);
  const pensionPaid = t.pensionPaid != null && t.pensionPaid !== "" ? +t.pensionPaid : pm * month, irpPaid = t.irpPaid != null && t.irpPaid !== "" ? +t.irpPaid : im * month;
  const pBase = Math.min(pensionPaid, TAX.pensionCap), base = Math.min(pBase + irpPaid, TAX.totalCap), room = TAX.totalCap - base;
  const rate = t.lowIncome ? TAX.rateLow : TAX.rateHigh;
  const end = Date.UTC(now.getUTCFullYear(), 11, 31), daysLeft = Math.max(0, Math.ceil((end - Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())) / 864e5));
  const isa = ACCTS.filter(a => a.kind === "isa"), isaV = isa.reduce((s, a) => s + a.total, 0), isaGain = isa.reduce((s, a) => s + a.holdings.reduce((x, h) => x + (h.pl || 0), 0), 0);
  const isaLimit = t.isaType === "low" ? 4e6 : 2e6;
  return { pensionPaid, irpPaid, estimated: t.pensionPaid == null || t.pensionPaid === "", pBase, base, room, rate, credit: base * rate, daysLeft, isa: isa.length, isaV, isaGain, isaLimit, isaOpen: t.isaOpen || "", pm, im };
}
function renderTax() {
  const x = taxInfo(), w = v => Math.min(100, v / TAX.totalCap * 100);
  let isaHtml = "";
  if (x.isa) {
    const open = x.isaOpen ? new Date(x.isaOpen + "T00:00:00Z") : null, mat = open ? new Date(Date.UTC(open.getUTCFullYear() + 3, open.getUTCMonth(), open.getUTCDate())) : null;
    const left = mat ? Math.ceil((mat - KST()) / 864e5) : null, bonus = Math.min(x.isaV * 0.1, TAX.isaBonusCap);
    isaHtml = `<div class="tx-isa"><h4>ISA</h4>
      <div class="tx-line"><span>평가손익(미실현)</span><b class="num ${cls(x.isaGain)}">${sgn(x.isaGain)}${man(x.isaGain)}원</b></div>
      <div class="tx-line"><span>비과세 한도</span><b class="num">${man(x.isaLimit)}원 ${x.isaGain > x.isaLimit ? `<span class="pill warn">초과분 9.9% 분리과세</span>` : `<span class="pill ok">한도 이내</span>`}</b></div>
      <div class="tx-line"><span>의무가입기간 만료</span><b class="num">${mat ? `${mat.toISOString().slice(0, 10)}${left > 0 ? ` (D-${left})` : " · 만기 지남"}` : `<button class="linkbtn" type="button" data-set>개설일 입력 →</button>`}</b></div>
      <div class="tx-line"><span>만기 자금 연금계좌 이전 시 추가 공제</span><b class="num">대상 ${man(bonus)}원 → 환급 약 ${man(bonus * x.rate)}원</b></div>
      <p class="fine">ISA 만기 후 60일 이내에 연금계좌로 옮기면 이전 금액의 10%(최대 300만 원)를 추가로 세액공제받을 수 있습니다(소득세법 제59조의3 제3항). 비과세 한도는 조세특례제한법 제91조의18 기준이며, 세법 개정으로 한도가 바뀌었을 수 있으니 확인하시기 바랍니다. 손익은 매매차익·배당 실현분이 아니라 평가손익이라 실제 과세 대상과 다를 수 있습니다.</p></div>`;
  }
  $("taxBody").innerHTML = `<div class="tx-head"><div><span class="k">올해 세액공제 대상 납입</span><b class="num">${man(x.base)}원 <span class="mut">/ 900만</span></b>${x.estimated ? `<span class="sub">월 적립액으로 추정 · <button class="linkbtn" type="button" data-set>실제 납입액 입력</button></span>` : ""}</div>
      <div><span class="k">예상 환급(공제율 ${(x.rate * 100).toFixed(1)}%)</span><b class="num">${man(x.credit)}원</b></div>
      <div><span class="k">남은 한도 · D-${x.daysLeft}</span><b class="num ${x.room ? "warnc" : "okc"}">${x.room ? man(x.room) + "원" : "다 채움"}</b>${x.room ? `<span class="sub">채우면 약 ${man(x.room * x.rate)}원 더 환급</span>` : ""}</div></div>
    <div class="tx-bar" role="img" aria-label="연금저축 ${man(x.pBase)}원, IRP ${man(x.base - x.pBase)}원, 남은 한도 ${man(x.room)}원">
      <i class="p" style="width:${w(x.pBase)}%"></i><i class="i" style="width:${w(x.base - x.pBase)}%"></i><span class="cap6" style="left:${TAX.pensionCap / TAX.totalCap * 100}%"></span></div>
    <div class="tx-legend"><span><i class="p"></i>연금저축 ${man(x.pBase)}원 (한도 600만)</span><span><i class="i"></i>IRP ${man(x.base - x.pBase)}원</span><span><i></i>남은 한도 ${man(x.room)}원</span></div>
    <p class="fine">연금저축은 연 600만 원, IRP를 합쳐 연 900만 원까지 세액공제 대상이며, 총급여 5,500만 원(종합소득 4,500만 원) 이하이면 16.5%, 초과하면 13.2%가 적용됩니다(소득세법 제59조의3 제1항, 지방소득세 포함). 납입은 12월 31일까지 계좌에 들어가야 올해분으로 인정되는 것이 일반적입니다.</p>${isaHtml}`;
  $$("#taxBody [data-set]").forEach(b => b.onclick = () => { openSettings(); setTimeout(() => $("sTaxP").focus(), 50); });
}

/* ============ 내 원칙(설정) ============ */
function openSettings() {
  const p = P(), t = ST.tax || {}, x = taxInfo();
  $("sMaxDD").value = p.maxDD; $("sAiCap").value = p.aiCap; $("sSingle").value = p.singleCap; $("sCash").value = p.cashMax;
  $("sGoal").value = p.goal ? Math.round(p.goal / 1e4).toLocaleString("ko-KR") : ""; $("sGoalYear").value = p.goalYear; $("sRet").value = p.expRet;
  $("sLow").checked = !!t.lowIncome; $("sTaxP").value = t.pensionPaid != null && t.pensionPaid !== "" ? (+t.pensionPaid).toLocaleString("ko-KR") : ""; $("sTaxP").placeholder = `추정 ${won(x.pm * (KST().getUTCMonth() + 1))}`;
  $("sTaxI").value = t.irpPaid != null && t.irpPaid !== "" ? (+t.irpPaid).toLocaleString("ko-KR") : ""; $("sTaxI").placeholder = `추정 ${won(x.im * (KST().getUTCMonth() + 1))}`;
  $("sIsaOpen").value = t.isaOpen || ""; $("sIsaType").value = t.isaType || "normal"; $("sNote").value = p.note || "";
  openDialog("setDlg");
}
$("setForm").onsubmit = e => {
  e.preventDefault();
  ST.profile = Object.assign({}, ST.profile, { maxDD: +$("sMaxDD").value || 25, aiCap: +$("sAiCap").value || 40, singleCap: +$("sSingle").value || 15, cashMax: +$("sCash").value || 10,
    goal: num($("sGoal").value) * 1e4, goalYear: +$("sGoalYear").value || null, expRet: +$("sRet").value || 0, note: $("sNote").value.slice(0, 1000) });
  const opt = v => (v.trim() === "" ? null : num(v));
  ST.tax = { lowIncome: $("sLow").checked, pensionPaid: opt($("sTaxP").value), irpPaid: opt($("sTaxI").value), isaOpen: $("sIsaOpen").value, isaType: $("sIsaType").value };
  saveState(true); closeDialog("setDlg"); renderAll(); toast("내 원칙을 저장했습니다. 점검·분석에 바로 반영됩니다");
};
$("setBtn").onclick = openSettings;

/* ============ 보유 편집 ============ */
let HE = [], heSel = 0;
function openHoldings() {
  if (STATUS.override) { toast("파일에서 불러온 데이터를 보는 중에는 편집할 수 없습니다"); return; }
  HE = clone(ACCTS.map(a => ({ key: a.key, name: a.name, kind: a.kind, broker: a.broker, monthly: a.monthly || 0, cash: a.cash || 0, synced: a.synced,
    holdings: a.holdings.map(h => ({ code: h.code, name: h.name, qty: h.qty, avg: Math.round(h.avg || (h.qty ? h.buy / h.qty : 0)), theme: themeOf(h.code) })) })));
  if (!HE.length) HE.push({ name: "새 계좌", kind: "taxable", monthly: 0, cash: 0, holdings: [] });
  heSel = Math.min(accSel, HE.length - 1);
  renderHE(); openDialog("holdDlg");
}
function renderHE() {
  const themes = themeList().filter(t => t !== "현금");
  $("heTabs").innerHTML = HE.map((a, i) => `<button class="tab" type="button" role="tab" aria-selected="${i === heSel}" data-i="${i}">${esc(a.name || "이름 없음")}</button>`).join("") + `<button class="tab add" type="button" id="heAddAcc">+ 계좌</button>`;
  $$("#heTabs [data-i]").forEach(b => b.onclick = () => { heSel = +b.dataset.i; renderHE(); });
  $("heAddAcc").onclick = () => { HE.push({ name: "새 계좌", kind: "taxable", monthly: 0, cash: 0, holdings: [] }); heSel = HE.length - 1; renderHE(); };
  const a = HE[heSel];
  $("heAcc").innerHTML = `<label>계좌 이름<input id="heName" value="${esc(a.name)}" maxlength="30"></label>
    <label>종류<select id="heKind">${Object.entries({ taxable: "종합(일반)", isa: "ISA", pension: "연금저축", irp: "IRP", dc: "DC형 퇴직연금" }).map(([k, v]) => `<option value="${k}"${a.kind === k ? " selected" : ""}>${v}</option>`).join("")}</select></label>
    <label>현금(예수금)<input id="heCash" class="money" inputmode="numeric" value="${won(a.cash)}"></label>
    <label>월 적립액<input id="heMonthly" class="money" inputmode="numeric" value="${won(a.monthly)}"></label>
    <button class="btn ghost danger" type="button" id="heDelAcc">계좌 삭제</button>
    ${a.synced === "kis" ? `<p class="fine" style="grid-column:1/-1">한국투자증권에서 가져온 계좌입니다. 여기서 고쳐도 다음 새로고침 때 증권사 잔고로 덮어씁니다.</p>` : ""}`;
  $("heName").oninput = e => { a.name = e.target.value; $$("#heTabs [data-i]")[heSel].textContent = a.name || "이름 없음"; };
  $("heKind").onchange = e => { a.kind = e.target.value; };
  $("heCash").oninput = e => { a.cash = num(e.target.value); };
  $("heMonthly").oninput = e => { a.monthly = num(e.target.value); };
  $("heDelAcc").onclick = () => { if (!confirm(`${a.name} 계좌와 보유 종목을 목록에서 지울까요? (저장해야 반영됩니다)`)) return; HE.splice(heSel, 1); heSel = Math.max(0, heSel - 1); if (!HE.length) HE.push({ name: "새 계좌", kind: "taxable", monthly: 0, cash: 0, holdings: [] }); renderHE(); };
  $("heRows").innerHTML = a.holdings.map((h, i) => `<tr><td class="name"><b>${esc(h.name)}</b><div class="sub">${esc(h.code)}</div></td>
    <td><input class="money sm" inputmode="numeric" data-f="qty" data-i="${i}" value="${won(h.qty)}" aria-label="${esc(h.name)} 수량"></td>
    <td><input class="money sm" inputmode="numeric" data-f="avg" data-i="${i}" value="${won(h.avg)}" aria-label="${esc(h.name)} 평균단가"></td>
    <td><select class="sel sm" data-f="theme" data-i="${i}" aria-label="${esc(h.name)} 테마">${themes.map(t => `<option${t === h.theme ? " selected" : ""}>${esc(t)}</option>`).join("")}</select></td>
    <td><button class="icon-del" type="button" data-del="${i}" aria-label="${esc(h.name)} 삭제">×</button></td></tr>`).join("") || `<tr><td colspan="5" class="empty">보유 종목이 없습니다. 아래에서 종목코드로 추가하세요.</td></tr>`;
  $$("#heRows [data-f]").forEach(el => el.addEventListener(el.tagName === "SELECT" ? "change" : "input", () => { const h = a.holdings[+el.dataset.i]; h[el.dataset.f] = el.dataset.f === "theme" ? el.value : num(el.value); }));
  $$("#heRows [data-del]").forEach(b => b.onclick = () => { a.holdings.splice(+b.dataset.del, 1); renderHE(); });
}
$("heAddForm").onsubmit = async e => {
  e.preventDefault();
  const code = $("heCode").value.trim().toUpperCase(), a = HE[heSel];
  if (!/^[0-9A-Z]{6}$/.test(code)) { toast("6자리 종목코드를 입력하세요(예: 005930)"); return; }
  if (a.holdings.some(h => h.code === code)) { toast("이미 있는 종목입니다"); return; }
  $("heAddBtn").disabled = true;
  try {
    const j = await api(`/api/lookup?code=${code}`);
    a.holdings.push({ code, name: j.name, qty: num($("heQty").value) || 1, avg: num($("heAvg").value) || j.price, theme: themeOf(code) });
    D.names[code] = j.name; if (j.price) D.prices[code] = j.price;
    $("heCode").value = ""; $("heQty").value = ""; $("heAvg").value = "";
    renderHE(); toast(`${j.name} 추가 · 현재가 ${won(j.price)}원`);
  } catch (err) {
    if (confirm(`종목 정보를 가져오지 못했습니다(${err.message}).\n코드 ${code}를 이름 없이 추가할까요? 다음 새로고침 때 이름과 시세를 채웁니다.`)) {
      a.holdings.push({ code, name: code, qty: num($("heQty").value) || 1, avg: num($("heAvg").value), theme: "기타" }); renderHE();
    }
  } finally { $("heAddBtn").disabled = false; }
};
$("heSave").onclick = async () => {
  const b = $("heSave"); b.disabled = true;
  try {
    HE.forEach(a => a.holdings.forEach(h => { if (h.theme && h.theme !== ((D.themes || {})[h.code] || "기타")) ST.themes[h.code] = h.theme; else delete ST.themes[h.code]; }));
    saveState(true);
    const d = await api("/api/holdings", { method: "PUT", body: { accounts: HE } });
    STATUS.sample = false; setData(d); closeDialog("holdDlg"); toast("보유 내역을 저장하고 다시 계산했습니다");
  } catch (e) { toast("저장 실패: " + e.message, 5000); }
  finally { b.disabled = false; }
};
$("editBtn").onclick = openHoldings;
