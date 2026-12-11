"use strict";
/* ============ Hero ============ */
function renderHero() {
  const buy = ACCTS.reduce((s, a) => s + a.holdings.reduce((x, h) => x + (h.buy || 0), 0), 0);
  const pl = ACCTS.reduce((s, a) => s + a.holdings.reduce((x, h) => x + (h.pl || 0), 0), 0);
  const day = ACCTS.reduce((s, a) => s + (a.day || 0), 0);
  const cash = ACCTS.reduce((s, a) => s + (a.cash || 0), 0);
  const v = (D.trend && D.trend.value) || [], peak = Math.max(...v, TOTAL), dd = v.length ? (TOTAL / peak - 1) * 100 : null;
  const at = parseKST(D.generated_at);
  $("asof").textContent = `${at ? `${at.getUTCMonth() + 1}월 ${at.getUTCDate()}일 ${String(D.generated_at).slice(11, 16)}` : D.generated_at || ""} 기준 · ${ACCTS.length}개 계좌 합계`;
  const e = Math.floor(TOTAL / 1e8), m = Math.round((TOTAL % 1e8) / 1e4);
  $("heroTotal").innerHTML = `${e ? `${e}<small>억</small> ` : ""}${m.toLocaleString("ko-KR")}<small>만 원</small>`;
  $("heroTotal").setAttribute("aria-label", `총 평가자산 ${won(TOTAL)}원`);
  const st = [
    ["전일 대비", `<span class="${cls(day)}">${sgn(day)}${man(day)}원 · ${pct(day / ((TOTAL - day) || 1) * 100, 2)}</span>`],
    ["평가손익", `<span class="${cls(pl)}">${sgn(pl)}${man(pl)}원 · ${pct(pl / (buy || 1) * 100)}</span>`],
    ["현금", `${man(cash)}원 · ${(cash / (TOTAL || 1) * 100).toFixed(1)}%`],
    ["6개월 고점 대비", `<span class="${cls(dd)}">${pct(dd)}</span>`],
  ];
  $("heroStats").innerHTML = st.map(([k, val]) => `<div class="hstat"><span class="k">${k}</span><span class="v num">${val}</span></div>`).join("");
  $("diagText").textContent = `${ACCTS.length}개 계좌의 보유 종목, ETF 구성, 추세 지표와 내가 정한 투자 원칙을 함께 넘겨, 실제로 어디에 몰려 있고 원칙과 어긋나는 곳이 어디인지 짚어 달라고 요청합니다.`;
}
function themeValues(withCash, accts = ACCTS) {
  const v = {};
  accts.forEach(a => { a.holdings.forEach(h => { const t = themeOf(h.code); v[t] = (v[t] || 0) + h.eval; }); if (withCash) v["현금"] = (v["현금"] || 0) + (a.cash || 0); });
  return v;
}
function renderRibbon() {
  const v = themeValues(true), order = themeList().filter(t => v[t] > 0);
  let x = 0; const segs = order.map(t => { const p = v[t] / (TOTAL || 1) * 100, s = { t, p, x }; x += p; return s; });
  $("ribbon").innerHTML = segs.map((s, i) => `<div class="seg-r" style="flex:${s.p} 1 0;background:${themeColor(s.t, true)};animation-delay:${i * 45}ms" title="${esc(s.t)} ${s.p.toFixed(1)}% · ${man(v[s.t])}원">${s.p > 6 ? `<b class="num">${s.p.toFixed(0)}%</b><i>${esc(s.t)}</i>` : s.p > 3 ? `<b class="num" style="font-size:12.5px">${s.p.toFixed(0)}</b>` : ""}</div>`).join("");
  $("ribbon").setAttribute("aria-label", "테마별 비중: " + segs.map(s => `${s.t} ${s.p.toFixed(1)}%`).join(", "));
  const ai = segs.filter(s => AI_THEMES().includes(s.t));
  $("bracket").innerHTML = "";
  if (ai.length) {
    const a0 = Math.min(...ai.map(s => s.x)), a1 = Math.max(...ai.map(s => s.x + s.p)), sum = ai.reduce((q, s) => q + s.p, 0), cap = P().aiCap;
    $("bracket").innerHTML = `<div class="br${sum > cap ? " over" : ""}" style="left:${a0}%;width:${a1 - a0}%"><span>AI·반도체 연동 ${sum.toFixed(1)}%${sum > cap ? ` · 내 상한 ${cap}% 초과` : ""}</span></div>`;
  }
  $("ribbonNote").textContent = `전체 ${man(TOTAL)}원을 테마별로 나눈 비율`;
  $("ribbonLegend").innerHTML = segs.map(s => `<span><i style="background:${themeColor(s.t, true)}"></i>${esc(s.t)} <span class="num">${s.p.toFixed(1)}%</span></span>`).join("");
}

/* ============ 오늘의 점검 ============ */
function checks() {
  const pr = P(), out = [], add = (level, title, body, act) => out.push({ level, title, body, act });
  if (D.sample) add("info", "샘플 데이터를 보고 있습니다", "화면의 계좌와 금액은 가상 예시입니다. 보유 편집으로 내 계좌를 입력하거나 한국투자증권 키를 연결하세요.", ["보유 편집", openHoldings]);
  const at = parseKST(D.generated_at), age = at ? (KST() - at) / 864e5 : 99;
  if (!D.sample && age > 3) add("warn", `시세가 ${Math.floor(age)}일 전 기준입니다`, "새로고침하면 최신 종가와 잔고로 다시 계산합니다.", ["새로고침", doRefresh]);
  const tv = themeValues(true), aiS = AI_THEMES().reduce((s, t) => s + (tv[t] || 0), 0) / (TOTAL || 1) * 100;
  if (aiS > pr.aiCap) add(aiS > pr.aiCap + 10 ? "bad" : "warn", `AI·반도체 연동 ${aiS.toFixed(1)}% — 내 상한 ${pr.aiCap}% 초과`, `반도체·빅테크·AI 인프라가 함께 움직이는 구간에서는 하락도 겹칠 소지가 있습니다. 상한까지 줄이려면 약 ${man((aiS - pr.aiCap) / 100 * TOTAL)}원을 다른 테마로 옮겨야 합니다.`, ["ChatGPT에게 줄일 방법 묻기", () => openChat(`AI·반도체 연동 비중이 ${aiS.toFixed(1)}%로 내 상한 ${pr.aiCap}%를 넘습니다. 어느 계좌의 어떤 종목부터 줄이는 것이 세금·수수료·계좌 성격 측면에서 합리적인지 순서대로 제안해 주세요.`)]);
  const L = lookthrough(), ltOn = Object.keys(LT).length > 0;
  const top = ltOn ? L.rows.find(r => !/채권|현금/.test(r.name)) : L.held.filter(h => !isETF(h.code, h.name))[0];
  const topV = top ? (top.v ?? top.eval) : 0;
  if (top && topV / TOTAL * 100 > pr.singleCap) add("warn", `${top.name} ${(topV / TOTAL * 100).toFixed(1)}% — 단일 종목 상한 ${pr.singleCap}% 초과`, ltOn ? "ETF 구성종목까지 합산한 실질 노출 기준입니다." : "직접 보유분만 계산했습니다. 실질 보유를 불러오면 ETF 속 비중까지 합산합니다.", ["실질 보유 보기", () => jump("lookthrough")]);
  else if (!ltOn && STATUS.ai) add("info", "ETF 속 실제 보유 종목을 아직 합산하지 않았습니다", "ETF 구성종목을 불러오면 같은 회사에 겹쳐 투자된 몫이 드러나고, 단일 종목 상한도 정확히 점검할 수 있습니다.", ["구성종목 합산하기", () => { jump("lookthrough"); runLookthrough(); }]);
  ACCTS.filter(isRet).forEach(a => {
    const r = a.holdings.filter(h => !isSafe(h.code)).reduce((s, h) => s + h.eval, 0) / (a.total || 1) * 100;
    if (r > 70) add("bad", `${a.name} 위험자산 ${r.toFixed(1)}% — 법정 한도 70% 초과`, "퇴직연금은 위험자산을 적립금의 70%까지만 담도록 제한되어 있어(근로자퇴직급여 보장법 시행령 제25조, 퇴직연금감독규정 참조) 위험자산 추가 매수가 막힐 가능성이 있습니다.", ["리밸런싱 열기", () => { selectTab(ACCTS.indexOf(a)); jump("rebalance"); }]);
    else if (r > 67) add("warn", `${a.name} 위험자산 ${r.toFixed(1)}% — 한도 70%에 근접`, "주가가 오르면 한도를 넘을 수 있으니 안전자산 비중을 조금 여유 있게 두는 것이 바람직할 것으로 보입니다.", ["리밸런싱 열기", () => { selectTab(ACCTS.indexOf(a)); jump("rebalance"); }]);
  });
  const cash = ACCTS.reduce((s, a) => s + (a.cash || 0), 0), cashP = cash / (TOTAL || 1) * 100;
  if (cashP > pr.cashMax) add("info", `현금 ${cashP.toFixed(1)}% (${man(cash)}원)이 쉬고 있습니다`, `내 기준 ${pr.cashMax}%보다 많습니다. 계좌별 목표 비중대로 매수하면 주문표에 반영됩니다.`, ["리밸런싱 열기", () => jump("rebalance")]);
  const plans = ACCTS.map(a => plan(a, targets, S(a.key))), off = plans.reduce((s, p) => s + p.sells.length + p.buys.length, 0);
  if (off) add("info", `목표 비중에서 벗어난 주문 ${off}건`, plans.map((p, i) => p.sells.length + p.buys.length ? `${ACCTS[i].name} ${p.sells.length + p.buys.length}건` : "").filter(Boolean).join(" · "), ["주문표 보기", () => jump("rebalance")]);
  const v = (D.trend && D.trend.value) || [];
  if (v.length) { const dd = (TOTAL / Math.max(...v, TOTAL) - 1) * 100; if (-dd > pr.maxDD * 0.8) add(-dd > pr.maxDD ? "bad" : "warn", `고점 대비 ${dd.toFixed(1)}% — 감내 낙폭 ${pr.maxDD}%${-dd > pr.maxDD ? " 초과" : "에 근접"}`, "미리 정한 감내 범위를 기준으로 위험 자산 비중을 다시 점검할 시점일 수 있습니다.", ["스트레스 테스트", () => jump("stress")]); }
  const losers = []; ACCTS.forEach(a => a.holdings.forEach(h => { const r = h.buy ? h.pl / h.buy * 100 : h.rate; if (r < -40) losers.push(`${h.name}(${a.name}) ${pct(r)}`); }));
  if (losers.length) add("warn", `손실 -40% 이하 종목 ${losers.length}개`, losers.slice(0, 4).join(", ") + (losers.length > 4 ? " 외" : ""), ["ChatGPT와 정리 방안 검토", () => openChat(`다음 종목들은 손실이 40%를 넘었습니다: ${losers.join(", ")}. 계속 보유할 근거와 정리할 근거, 종합계좌라면 손실 실현의 세금 효과(해외주식·국내 상장 해외 ETF 과세 방식 차이 포함)를 비교해 주세요.`)]);
  const tx = taxInfo();
  if (tx.room > 0 && KST().getUTCMonth() >= 9) add(KST().getUTCMonth() === 11 ? "warn" : "info", `연금 세액공제 한도 ${man(tx.room)}원 남음 · 연말까지 D-${tx.daysLeft}`, `올해 안에 더 납입하면 최대 ${man(tx.room * tx.rate)}원을 돌려받을 수 있는 것으로 계산됩니다(세액공제율 ${(tx.rate * 100).toFixed(1)}%).`, ["목표·세금 보기", () => jump("goals")]);
  if (!out.some(c => c.level === "bad" || c.level === "warn")) add("ok", "내 원칙에 비춰 큰 문제는 보이지 않습니다", "상한·한도·낙폭 기준을 모두 지키고 있습니다. 기준은 상단의 ‘내 원칙’에서 바꿀 수 있습니다.", ["내 원칙 보기", openSettings]);
  return out;
}
function renderCheckup() {
  const order = { bad: 0, warn: 1, info: 2, ok: 3 }, cs = checks().sort((a, b) => order[a.level] - order[b.level]);
  const icon = { bad: "!", warn: "!", info: "i", ok: "✓" }, label = { bad: "위험", warn: "주의", info: "참고", ok: "양호" };
  $("checkCards").innerHTML = cs.map((c, i) => `<article class="chk-card ${c.level}"><div class="ct"><span class="ci" aria-hidden="true">${icon[c.level]}</span><span class="sr">${label[c.level]}:</span><h3>${esc(c.title)}</h3></div><p>${esc(c.body)}</p>${c.act ? `<button class="linkbtn" type="button" data-ck="${i}">${esc(c.act[0])} →</button>` : ""}</article>`).join("");
  $$("#checkCards [data-ck]").forEach(b => b.onclick = () => cs[+b.dataset.ck].act[1]());
  const n = cs.filter(c => c.level === "bad" || c.level === "warn").length;
  $("checkNote").textContent = n ? `확인이 필요한 항목 ${n}개 · 기준은 ‘내 원칙’에서 바꿉니다` : "기준은 ‘내 원칙’에서 바꿉니다";
}

/* ============ 계좌별 보유 ============ */
let accSel = Math.min(local.get("pf-acc", 0), 99);
const KIND = { taxable: "종합", isa: "ISA", pension: "연금저축", irp: "IRP", dc: "DC" };
function renderAccounts() {
  if (accSel >= ACCTS.length) accSel = 0;
  $("acctStrip").innerHTML = ACCTS.map((a, i) => {
    const buy = a.holdings.reduce((x, h) => x + (h.buy || 0), 0), pl = a.holdings.reduce((x, h) => x + (h.pl || 0), 0), sh = a.total / (TOTAL || 1) * 100;
    return `<button class="acct" role="tab" type="button" aria-selected="${i === accSel}" data-i="${i}">
      <span class="an"><span>${esc(a.name)} <em class="kind">${KIND[a.kind] || ""}</em></span><span class="num">${sh.toFixed(1)}%</span></span>
      <span class="av num">${eok(a.total)}</span>
      <span class="as">손익 <b class="num ${cls(pl)}">${pct(pl / (buy || 1) * 100)}</b> · 오늘 <span class="num ${cls(a.day)}">${sgn(a.day)}${man(a.day)}</span></span>
      <span class="bar"><i style="width:${sh}%"></i></span></button>`;
  }).join("");
  $$("#acctStrip .acct").forEach(b => b.onclick = () => { accSel = +b.dataset.i; local.set("pf-acc", accSel); renderAccounts(); });
  const a = ACCTS[accSel];
  if (!a) { $("holdTbl").innerHTML = `<tbody><tr><td class="empty">계좌가 없습니다. ‘보유 편집’에서 추가하세요.</td></tr></tbody>`; return; }
  const rows = [...a.holdings].sort((x, y) => y.eval - x.eval);
  const dayOf = h => D.prev && D.prev[h.code] ? (h.price / D.prev[h.code] - 1) * 100 : null;
  $("holdTbl").innerHTML = `<thead><tr><th class="name">종목</th><th>수량</th><th>평균단가</th><th>현재가</th><th>평가금액</th><th>계좌 내 비중</th><th>평가손익</th><th>수익률</th><th>오늘</th><th></th></tr></thead><tbody>` +
    rows.map(h => { const w = h.eval / (a.total || 1) * 100, dv = dayOf(h), avg = h.avg || (h.qty ? h.buy / h.qty : 0);
      return `<tr class="click" data-code="${esc(h.code)}" tabindex="0"><td class="name"><b>${esc(h.name)}</b><div class="sub">${esc(h.code)} · ${esc(themeOf(h.code))}</div></td>
      <td class="num">${won(h.qty)}</td><td class="num mut">${won(avg)}</td><td class="num">${won(h.price)}</td><td class="num"><b>${won(h.eval)}</b></td>
      <td class="num"><span class="wbar"><i style="width:${Math.min(100, w * 2)}%;background:${themeColor(themeOf(h.code))}"></i></span>${w.toFixed(1)}%</td>
      <td class="num ${cls(h.pl)}">${won(h.pl)}</td><td class="num ${cls(h.pl)}">${pct(h.buy ? h.pl / h.buy * 100 : h.rate)}</td>
      <td class="num ${cls(dv)}">${pct(dv, 2)}</td><td><button class="aibtn" type="button" tabindex="-1">AI 분석</button></td></tr>`; }).join("") +
    `<tr class="cashrow"><td class="name">현금(예수금)</td><td></td><td></td><td></td><td class="num">${won(a.cash)}</td><td class="num">${(a.cash / (a.total || 1) * 100).toFixed(1)}%</td><td></td><td></td><td></td><td></td></tr></tbody>`;
  $$("#holdTbl tr.click").forEach(tr => { tr.onclick = () => openStock(tr.dataset.code); tr.onkeydown = e => { if (e.key === "Enter") openStock(tr.dataset.code); }; });
}

/* ============ 실질 보유(구성종목 합산) ============ */
let LT = local.get("pf-lt", {});   // {code: {as_of, note, constituents:[{name,ticker,weight}], at}}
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
  const held = heldByCode(), etfs = held.filter(h => isETF(h.code, h.name)), have = etfs.filter(h => LT[h.code] && !LT[h.code].error);
  $("ltWeb").checked = local.get("pf-ltweb", false);
  $("ltClear").hidden = !have.length || ltBusy;
  $("ltBtn").textContent = have.length && have.length < etfs.length ? `남은 ${etfs.length - have.length}개 ETF 불러오기` : have.length ? "구성종목 다시 합산" : "구성종목 불러와 합산하기";
  if (!have.length) {
    $("ltBody").innerHTML = `<div class="lt-empty"><p>보유한 ETF <b>${etfs.length}개</b>의 상위 구성종목을 ChatGPT에 물어, 각 ETF 평가액에 비중을 곱해 회사별로 더합니다.</p>
      <p>반도체 ETF와 채권혼합 ETF, 직접 보유한 개별주가 사실은 <b>같은 회사</b>에 겹쳐 있는지 한눈에 보입니다. 결과는 ‘오늘의 점검’의 단일 종목 상한에도 쓰입니다.</p>
      <p>결과는 이 브라우저에 저장되어 다음에는 바로 보입니다. ETF 하나에 몇 초가 걸리며, 웹 검색을 켜면 더 정확하지만 느립니다.</p></div>`;
    return;
  }
  const L = lookthrough(), top = L.rows.slice(0, 20), max = top[0] ? top[0].v : 1, cap = P().singleCap;
  const viaTxt = r => Object.entries(r.via).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([n]) => n).join(", ") + (Object.keys(r.via).length > 3 ? ` 외 ${Object.keys(r.via).length - 3}개` : "");
  $("ltBody").innerHTML = `<div class="lt-grid"><div>
      <div class="card-head"><h3>회사별 실질 노출 상위 20</h3><span class="fine" style="margin:0">합산 대상 ${man(L.covered)}원 (전체의 ${(L.covered / TOTAL * 100).toFixed(0)}%) · 점선은 내 상한 ${cap}%</span></div>
      ${top.map((r, i) => { const p = r.v / TOTAL * 100; return `<div class="lt-row${p > cap && !/채권/.test(r.name) ? " over" : ""}"><span class="lt-rank num">${i + 1}</span><span class="nm"><b>${esc(r.name)}</b><span class="via" title="${esc(Object.keys(r.via).join(", "))}">${esc(viaTxt(r))}</span></span>
        <span class="bar"><i style="width:${r.v / max * 100}%"></i>${cap / 100 * TOTAL < max ? `<s style="left:${cap / 100 * TOTAL / max * 100}%"></s>` : ""}</span><span class="v num"><b>${p.toFixed(1)}%</b><br><span class="sub">${man(r.v)}원</span></span></div>`; }).join("")}
    </div><div class="lt-side">
      <h3>ETF별 구성 자료</h3>
      ${etfs.map(h => { const x = LT[h.code]; return `<div class="lt-etf${x && x.error ? " err" : ""}"><span>${esc(h.name)}</span><span class="mut">${x ? (x.error ? "실패" : `${esc(x.as_of || "")} · <button type="button" data-lt="${esc(h.code)}">보기</button>`) : "미조회"}</span></div>`; }).join("")}
      <p class="fine">AI가 답한 구성종목은 운용사 공시와 다를 수 있습니다. 중요한 판단 전에는 운용사 홈페이지의 구성종목(PDF)을 확인하세요.</p>
      <button class="btn gold" type="button" id="ltAsk" style="margin-top:10px">이 결과로 겹침 분석 받기</button>
    </div></div>`;
  $$("#ltBody [data-lt]").forEach(b => b.onclick = () => showLT(b.dataset.lt));
  $("ltAsk").onclick = () => openChat("실질 보유 종목(구성종목 합산) 결과를 보고, 같은 회사·같은 위험에 중복 노출된 부분과 줄이거나 분산할 방법을 계좌별로 정리해 주세요.");
}
function showLT(code) {
  const x = LT[code]; if (!x) return;
  openDrawer(`${nm(code)} 구성종목`, `${code} · ${x.as_of || ""}`);
  const rows = (x.constituents || []).map(c => `| ${c.name} | ${c.ticker || ""} | ${(+c.weight).toFixed(1)}% |`).join("\n");
  addMsg("ai", mdToHtml(`| 종목 | 티커 | 비중 |\n|---|---|---|\n${rows}\n\n${x.note || ""}`));
}
$("ltWeb").onchange = e => local.set("pf-ltweb", e.target.checked);
$("ltClear").onclick = () => { LT = {}; local.set("pf-lt", LT); renderLookthrough(); runLookthrough(); };
$("ltBtn").onclick = () => runLookthrough();
async function runLookthrough() {
  if (ltBusy) return;
  if (!STATUS.ai) { toast("서버에 OpenAI 키가 설정되어 있지 않습니다"); return; }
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
        const j = await api("/api/ai", { method: "POST", headers: { "x-mode": "lookthrough" }, body: { mode: "lookthrough", code: h.code, name: h.name, web } });
        LT[h.code] = { as_of: j.as_of, note: j.note, constituents: j.constituents, at: Date.now() };
      } catch (e) { LT[h.code] = { error: String(e.message || e) }; if (/키|한도|모델/.test(String(e.message))) { queue.length = 0; toast(String(e.message)); } }
      done++; st(); local.set("pf-lt", LT);
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  ltBusy = false; $("ltBtn").disabled = false;
  const fails = todo.filter(h => LT[h.code] && LT[h.code].error).length;
  $("ltState").textContent = fails ? `${todo.length - fails}개 완료, ${fails}개 실패 — 다시 누르면 실패한 것만 조회합니다` : `${todo.length}개 ETF 구성종목을 합산했습니다`;
  renderLookthrough(); renderCheckup();
}

/* ============ 추이·노출 ============ */
let chart = null, trendMode = local.get("pf-tm", "idx");
$$("[data-tm]").forEach(b => b.onclick = () => { trendMode = b.dataset.tm; local.set("pf-tm", trendMode); renderTrend(); });
const BENCH_C = () => isDark() ? ["#9887ef", "#338ced", "#e24d8b"] : ["#6a4ce2", "#257de0", "#ee7fac"];
function renderTrend() {
  const snaps = (HIST.snapshots || []).filter(s => s.total > 0);
  if (trendMode === "real" && snaps.length < 2) trendMode = "idx";
  $$("[data-tm]").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.tm === trendMode)));
  const realBtn = document.querySelector('[data-tm="real"]');
  realBtn.disabled = snaps.length < 2; realBtn.title = snaps.length < 2 ? "새로고침할 때마다 하루 한 번 실제 평가액이 기록됩니다. 이틀 이상 쌓이면 볼 수 있습니다." : `${snaps.length}일 기록`;
  const T = D.trend || {}, v = T.value || [], n = v.length - 1;
  if (n < 1) { $("trendSum").innerHTML = `<span>추이 자료가 없습니다. 새로고침하면 일별 시세로 계산합니다.</span>`; }
  else if (trendMode === "real") {
    const f = snaps[0], l = snaps[snaps.length - 1];
    $("trendSum").innerHTML = `<span>${esc(f.date)} 이후 <b class="${cls(l.total - f.total)}">${sgn(l.total - f.total)}${man(l.total - f.total)}원</b></span><span>기록 <b>${snaps.length}일</b></span><span class="mut">입금·출금이 섞인 실제 평가액입니다</span>`;
  } else {
    const peak = Math.max(...v);
    $("trendSum").innerHTML = `<span>6개월 전 대비 <b class="${cls(T.portfolio[n] - 100)}">${pct(T.portfolio[n] - 100)}</b></span><span>1개월 전 대비 <b class="${cls(v[n] - v[n - 21])}">${pct((v[n] / v[Math.max(0, n - 21)] - 1) * 100)}</b></span><span>고점 대비 <b class="${cls(v[n] - peak)}">${pct((v[n] / peak - 1) * 100)}</b></span>`;
  }
  renderExpo();
  if (!window.Chart) { setTimeout(renderTrend, 300); return; }
  chart && chart.destroy();
  if (n < 1 && trendMode !== "real") return;
  Chart.defaults.font.family = css("--sans"); Chart.defaults.font.size = 12.5; Chart.defaults.color = css("--mut");
  const base = { borderWidth: 2, pointRadius: 0, pointHoverRadius: 4, tension: .25 }, bc = BENCH_C(), gold = css("--gold");
  let labels = T.dates, ds;
  if (trendMode === "idx") ds = [
    { ...base, label: "내 포트폴리오", data: T.portfolio, borderColor: gold, borderWidth: 3, fill: { target: { value: 100 }, above: gold + "22", below: css("--down") + "14" } },
    { ...base, label: "KODEX 200", data: T.kospi, borderColor: bc[0], borderDash: [6, 4] },
    { ...base, label: "S&P500(원화)", data: T.sp500, borderColor: bc[1], borderDash: [6, 4] },
    { ...base, label: "나스닥100(원화)", data: T.nasdaq, borderColor: bc[2], borderDash: [2, 3] },
  ];
  else if (trendMode === "won") ds = [{ ...base, label: "평가액(추정)", data: v, borderColor: gold, borderWidth: 2.6, fill: { target: "origin" }, backgroundColor: gold + "26" }];
  else { labels = snaps.map(s => s.date.slice(5).replace("-", "/")); ds = [{ ...base, label: "실제 평가액", data: snaps.map(s => s.total), borderColor: gold, borderWidth: 2.6, pointRadius: snaps.length < 40 ? 3 : 0, fill: { target: "origin" }, backgroundColor: gold + "26" }]; }
  chart = new Chart($("trendChart"), { type: "line", data: { labels, datasets: ds },
    options: { responsive: true, maintainAspectRatio: false, animation: reduce() ? false : { duration: 600 }, interaction: { mode: "index", intersect: false },
      plugins: { legend: { display: ds.length > 1, position: "bottom", labels: { boxWidth: 14, boxHeight: 2 } },
        tooltip: { callbacks: { label: c => trendMode === "idx" ? `${c.dataset.label}: ${c.parsed.y.toFixed(1)}${c.datasetIndex === 0 ? ` (${man(v[c.dataIndex])}원)` : ""}` : `${c.dataset.label}: ${man(c.parsed.y)}원` } } },
      scales: { x: { grid: { display: false }, ticks: { maxTicksLimit: 7 } }, y: { grid: { color: css("--line") }, border: { display: false }, ticks: trendMode !== "idx" ? { callback: x => eok(x) } : {} } } } });
}
function renderExpo() {
  const b = themeValues(false), f = {}; let T2 = 0;
  ACCTS.forEach(a => { const p = plan(a, targets, S(a.key)); p.rows.forEach(r => { f[r.theme] = (f[r.theme] || 0) + r.afterV; }); T2 += p.T; });
  T2 = T2 || 1;
  const rows = themeList().filter(t => b[t] || f[t]).map(t => [t, (b[t] || 0) / (TOTAL || 1) * 100, (f[t] || 0) / T2 * 100]).sort((x, y) => y[1] - x[1]);
  const aiB = AI_THEMES().reduce((s, t) => s + (b[t] || 0), 0) / (TOTAL || 1) * 100, aiA = AI_THEMES().reduce((s, t) => s + (f[t] || 0), 0) / T2 * 100, cap = P().aiCap;
  $("expo").innerHTML = `<div class="expo-sum${aiB > cap ? " over" : ""}"><span>AI·반도체 연동 <span class="mut" style="font-weight:400">상한 ${cap}%</span></span><span class="num">${aiB.toFixed(1)}% → ${aiA.toFixed(1)}%</span></div>` +
    rows.map(([t, x, y]) => `<div class="row${AI_THEMES().includes(t) ? " ai" : ""}"><span><i class="dot" style="background:${themeColor(t)}"></i>${esc(t)}</span><span class="duo"><i style="width:${Math.min(x * 2, 100)}%;background:${themeColor(t)}"></i><b style="width:${Math.min(y * 2, 100)}%;background:${themeColor(t)}"></b></span><span class="num" style="text-align:right">${x.toFixed(1)} → <b>${y.toFixed(1)}%</b></span></div>`).join("") +
    `<p class="fine">막대는 50%를 꽉 찬 길이로 표시했습니다. 위쪽 연한 막대가 현재, 아래쪽 진한 막대가 주문표대로 리밸런싱한 뒤입니다.</p>`;
}

/* ============ 이슈·제안 ============ */
function renderNews() {
  $("notesAt").textContent = D.notes_at ? `${D.notes_at} 작성` : "";
  $("briefBtn").disabled = !STATUS.ai;
  $("briefBtn").title = STATUS.ai ? "ChatGPT가 웹 검색으로 최신 기사를 확인해 다시 씁니다(30초~1분)" : "서버에 OpenAI 키가 없습니다";
  const link = l => { const t = Array.isArray(l) ? l[0] : l.title, u = okUrl(Array.isArray(l) ? l[1] : l.url); return u ? `<a href="${esc(u)}" target="_blank" rel="noopener">${esc(t)} ↗</a>` : ""; };
  $("issues").innerHTML = (D.market || []).map((i, k) => `<article class="issue${i.hot ? " hot" : ""}"><h3 class="t">${safeB(i.title)}${i.tag ? `<span class="chip">${esc(i.tag)}</span>` : ""}</h3><p>${safeB(i.body)}</p>
    ${i.impact ? `<div class="impact"><b>내 계좌 영향</b> ${safeB(String(i.impact).replace(/^\s*내 계좌 영향\s*[:·]\s*/, ""))}</div>` : ""}
    <div class="links">${(i.links || []).map(link).join("")}<button class="aibtn" type="button" data-iss="${k}">이 이슈 더 묻기</button></div></article>`).join("") || `<p class="empty">아직 브리핑이 없습니다. ‘브리핑 새로 쓰기’를 눌러 보세요.</p>`;
  $$("#issues [data-iss]").forEach(b => b.onclick = () => { const i = D.market[+b.dataset.iss]; openChat(`다음 시장 이슈가 내 포트폴리오에 주는 의미와 대응 방안을 설명해 주세요: "${plain(i.title)}"\n\n${plain(i.body)}`); });
  const label = { high: "높음", mid: "중간", info: "참고" };
  $("recs").innerHTML = `<h3>포트폴리오 제안</h3>` + ((D.recs || []).map(r => `<div class="rec"><div class="rt"><span class="prio ${esc(r.priority)}">${label[r.priority] || "참고"}</span><span>${safeB(r.title)}</span></div><p>${safeB(r.body)}</p></div>`).join("") || `<p class="mut">제안이 없습니다.</p>`);
}
async function regenBriefing() {
  if (!STATUS.ai) { toast("서버에 OpenAI 키가 설정되어 있지 않습니다"); return; }
  const b = $("briefBtn"); if (b.classList.contains("busy")) return;
  b.classList.add("busy"); b.disabled = true; $("notesAt").textContent = "ChatGPT가 최신 기사를 찾아 쓰는 중…";
  try {
    const j = await api("/api/briefing", { method: "POST", body: { context: buildContext() } });
    Object.assign(D, j); renderNews(); toast("브리핑을 새로 썼습니다");
  } catch (e) { toast("브리핑 실패: " + e.message, 5000); renderNews(); }
  finally { b.classList.remove("busy"); b.disabled = !STATUS.ai; }
}
$("briefBtn").onclick = regenBriefing;

/* ============ 종목 추세·위험 ============ */
function spark(vals) {
  if (!vals || vals.length < 2) return "";
  const w = 96, h = 28, mn = Math.min(...vals), mx = Math.max(...vals), rg = mx - mn || 1;
  const pts = vals.map((v, i) => `${(i / (vals.length - 1) * w).toFixed(1)},${(h - 2 - (v - mn) / rg * (h - 4)).toFixed(1)}`);
  const c = vals[vals.length - 1] >= vals[0] ? css("--up") : css("--down"), last = pts[pts.length - 1].split(",");
  return `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" aria-hidden="true"><polyline fill="none" stroke="${c}" stroke-width="1.6" points="${pts.join(" ")}"/><circle cx="${last[0]}" cy="${last[1]}" r="2.4" fill="${c}"/></svg>`;
}
let stockSort = local.get("pf-ssort", "eval");
function renderStocks() {
  const r = D.risk || {}, f = (v, d = 1) => v == null ? "–" : (+v).toFixed(d);
  $("risk").innerHTML = [
    ["연환산 변동성", `${f(r.vol)}%`, r.vol > 30 ? "주식형 평균(15~25%)보다 높음" : "주식형 평균 수준"],
    ["최대 낙폭(6개월)", `${f(r.mdd)}%`, `내 감내 낙폭 ${P().maxDD}%`],
    ["베타 · 나스닥100", f(r.beta_ndx, 2), r.beta_ndx > 1.2 ? "나스닥보다 크게 출렁임" : "나스닥과 비슷하거나 작음"],
    ["베타 · S&P500", f(r.beta_spx, 2), "원화 기준"],
    ["베타 · KOSPI200", f(r.beta_kospi, 2), `상관 ${f(r.corr_kospi, 2)}`],
    ["실질 종목 수", r.eff_n ? `${f(r.eff_n)}개` : "–", `보유 ${r.n || "–"}개 · 상위 5개 ${f(r.top5)}%`],
  ].map(([k, v, d]) => `<div class="rk"><span class="k">${k}</span><span class="v num">${v}</span><span class="d">${d}</span></div>`).join("");
  const m = {};
  ACCTS.forEach(a => a.holdings.forEach(h => { const x = m[h.code] = m[h.code] || { code: h.code, name: h.name, eval: 0, buy: 0, pl: 0, accts: [] }; x.eval += h.eval; x.buy += h.buy || 0; x.pl += h.pl || 0; x.accts.push(a.name); }));
  const K = c => (D.metrics || {})[c] || {};
  const keyF = { eval: x => x.eval, ret: x => x.pl / (x.buy || 1), r20: x => K(x.code).r20 ?? -999, r120: x => K(x.code).r120 ?? -999, dd: x => K(x.code).dd ?? -999 };
  const rows = Object.values(m).sort((x, y) => keyF[stockSort](y) - keyF[stockSort](x));
  const sig = k => k.above60 == null ? `<span class="sig mid">–</span>` : k.above60 && k.above120 ? `<span class="sig good">상승</span>` : !k.above60 && !k.above120 ? `<span class="sig bad">하락</span>` : `<span class="sig mid">혼조</span>`;
  const th = (k, t) => `<th><button class="sortbtn" type="button" data-sort="${k}" aria-pressed="${stockSort === k}">${t}${stockSort === k ? " ▾" : ""}</button></th>`;
  $("trendTbl").innerHTML = `<thead><tr><th class="name">종목</th>${th("eval", "평가액")}<th>비중</th>${th("ret", "수익률")}<th>1주</th>${th("r20", "1개월")}<th>3개월</th>${th("r120", "6개월")}${th("dd", "고점 대비")}<th>추세</th><th>최근 60일</th><th class="name" style="min-width:150px">보유 계좌</th></tr></thead><tbody>` +
    rows.map(x => { const k = K(x.code);
      return `<tr class="click" data-code="${esc(x.code)}" tabindex="0"><td class="name"><b>${esc(x.name)}</b><div class="sub">${esc(x.code)} · <a href="https://finance.naver.com/item/main.naver?code=${encodeURIComponent(x.code)}" target="_blank" rel="noopener" data-stop>네이버 차트 ↗</a></div></td>
      <td class="num">${won(x.eval)}</td><td class="num">${(x.eval / TOTAL * 100).toFixed(1)}%</td><td class="num ${cls(x.pl)}">${pct(x.pl / (x.buy || 1) * 100)}</td>
      <td class="num ${cls(k.r5)}">${pct(k.r5)}</td><td class="num ${cls(k.r20)}">${pct(k.r20)}</td><td class="num ${cls(k.r60)}">${pct(k.r60)}</td><td class="num ${cls(k.r120)}">${pct(k.r120)}</td>
      <td class="num ${cls(k.dd)}">${pct(k.dd)}</td><td>${sig(k)}</td><td>${spark(k.spark)}</td><td class="name sub">${x.accts.map(esc).join(", ")}</td></tr>`; }).join("") + `</tbody>`;
  $$("#trendTbl tr.click").forEach(tr => { tr.onclick = e => { if (e.target.closest("[data-stop]")) return; openStock(tr.dataset.code); }; tr.onkeydown = e => { if (e.key === "Enter") openStock(tr.dataset.code); }; });
  $$("#trendTbl [data-sort]").forEach(b => b.onclick = () => { stockSort = b.dataset.sort; local.set("pf-ssort", stockSort); renderStocks(); });
  const c = D.corr || {};
  $("pairs").innerHTML = c.high ? `<div><h3>함께 움직이는 쌍 (상관 높음)</h3>${c.high.map(([a, b, v]) => `<div class="pr"><span>${esc(nm(a))} ↔ ${esc(nm(b))}</span><b class="num">${v.toFixed(2)}</b></div>`).join("")}</div>
    <div><h3>따로 움직이는 쌍 (분산 효과)</h3>${(c.low || []).map(([a, b, v]) => `<div class="pr"><span>${esc(nm(a))} ↔ ${esc(nm(b))}</span><b class="num">${v.toFixed(2)}</b></div>`).join("")}<p class="fine">보유 종목 간 평균 상관계수 ${f(c.avg, 2)}. 1에 가까울수록 같이 오르내립니다(최근 120거래일).</p></div>` : "";
}
