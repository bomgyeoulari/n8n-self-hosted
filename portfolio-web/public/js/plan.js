"use strict";
/* ============ 리밸런싱 (원본 계산 방식 이식) ============ */
const RISK_CAP = 70, RISK_BUF = 1;
const isRet = a => ["irp", "dc"].includes(a.kind);
const SAFE_RX = /국채|국고채|단기채|회사채|물가채|종합채권|채권혼합|통안채|머니마켓|TDF.*적격|적격.*TDF/;
const isSafe = c => (D.safe_codes || []).includes(c) || (!/선물|레버리지|인버스/.test(nm(c)) && SAFE_RX.test(nm(c)));
let saved = {}, targets = {}, cur = 0, done = {};
const S = k => { const all = ST.settings = ST.settings || {}; const o = all[k] = all[k] || {}; if (o.mode == null) o.mode = "full"; if (o.deposit == null) o.deposit = 0; if (o.band == null) o.band = 2; return o; };
function initRebalance(first) {
  saved = clone(ST.targets || D.default_targets || {});
  if (first || !Object.keys(targets).length) targets = clone(saved);
  done = local.get("pf-done-" + D.generated_at, {});
  cur = Math.max(0, Math.min(local.get("pf-rbtab", 0), ACCTS.length - 1));
}
const priceOf = c => (D.prices && D.prices[c]) || 0;
function plan(a, tg, st) {
  const tmap = tg[a.key] || {}, held = Object.fromEntries(a.holdings.map(h => [h.code, h]));
  const codes = [...new Set([...a.holdings.map(h => h.code), ...Object.keys(tmap)])];
  const dep = Math.max(0, +st.deposit || 0), T = a.total + dep;
  const rows = codes.map(c => {
    const h = held[c], price = (h && h.price) || priceOf(c), curV = h ? h.eval : 0, t = tmap[c] == null ? null : +tmap[c];
    return { code: c, name: (h && h.name) || nm(c), theme: themeOf(c), price, qty: h ? h.qty : 0, cur: curV, rate: h ? (h.buy ? h.pl / h.buy * 100 : h.rate) : null, t, curPct: a.total ? curV / a.total * 100 : 0, orderQty: 0 };
  });
  const band = +st.band || 0;
  rows.forEach(r => { r.gap = r.t == null ? null : r.cur / T * 100 - r.t; r.off = r.t != null && (Math.abs(r.gap) > band || (r.t === 0 && r.qty > 0)); });
  let avail = (a.cash || 0) + dep;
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
  const sellSum = -sells.reduce((s, r) => s + r.amount, 0) || 0, buySum = buys.reduce((s, r) => s + r.amount, 0);
  return { rows, sells, buys, sellSum, buySum, dep, T, capCut, cashAfter: (a.cash || 0) + dep + sellSum - buySum,
    maxGap: Math.max(0, ...rows.filter(r => r.t != null).map(r => Math.abs(r.curPct - r.t))),
    tsum: Object.values(tmap).reduce((s, v) => s + (+v || 0), 0), offCount: rows.filter(r => r.off).length, noTarget: rows.filter(r => r.t == null && r.qty > 0) };
}
function renderBench() {
  if (!ACCTS.length) { $("todo").innerHTML = ""; $("rbTabs").innerHTML = ""; $("editor").innerHTML = ""; $("ticket").innerHTML = ""; return; }
  const Ps = ACCTS.map(a => plan(a, targets, S(a.key)));
  $("todo").innerHTML = ACCTS.map((a, i) => { const p = Ps[i], n = p.sells.length + p.buys.length;
    return `<button class="todo-item" type="button" data-i="${i}"><span class="t">${esc(a.name)} ${n ? `<span class="pill warn">${n}건 조정</span>` : `<span class="pill ok">양호</span>`}</span>
      <span class="m"><span>매도 <b class="num down">${p.sells.length ? man(p.sellSum) : "–"}</b></span><span>매수 <b class="num up">${p.buys.length ? man(p.buySum) : "–"}</b></span><span>최대 이탈 ${p.maxGap.toFixed(1)}%p</span></span></button>`; }).join("");
  $$("#todo [data-i]").forEach(b => b.onclick = () => selectTab(+b.dataset.i));
  $("rbTabs").innerHTML = ACCTS.map((a, i) => { const n = Ps[i].sells.length + Ps[i].buys.length;
    return `<button class="tab" role="tab" type="button" aria-selected="${i === cur}" data-i="${i}">${esc(a.name)}${n ? `<span class="badge">${n}</span>` : ""}</button>`; }).join("");
  $$("#rbTabs .tab").forEach(b => b.onclick = () => selectTab(+b.dataset.i));
  const a = ACCTS[cur], st = S(a.key);
  $("modeFull").setAttribute("aria-pressed", st.mode === "full"); $("modeBuy").setAttribute("aria-pressed", st.mode === "buy");
  if (document.activeElement !== $("deposit")) $("deposit").value = (st.deposit || 0).toLocaleString("ko-KR");
  $("band").value = String(st.band);
  $("aiTgtBtn").disabled = !STATUS.ai;
  renderAiTargets();
  renderEditor(); updateViews();
}
function selectTab(i) { cur = i; local.set("pf-rbtab", i); renderBench(); }
function renderEditor() {
  const a = ACCTS[cur], p = plan(a, targets, S(a.key)), sv = saved[a.key] || {};
  const rows = [...p.rows].sort((x, y) => (y.cur - x.cur) || ((y.t || 0) - (x.t || 0)));
  $("editor").innerHTML = `<thead><tr><th class="name">종목</th><th>현재</th><th>목표</th><th>이탈</th><th>주문</th></tr></thead><tbody>` +
    rows.map(r => `<tr id="r-${esc(r.code)}" class="${r.qty ? "" : "zero"}"><td class="name"><b>${esc(r.name)}</b><div class="sub">${r.qty ? `${r.qty.toLocaleString()}주 · ${man(r.cur)}원 · <span class="${cls(r.rate)}">${pct(r.rate)}</span>` : "미보유"} · ${esc(r.theme)}${isRet(a) && isSafe(r.code) ? " · 안전자산" : ""}</div></td>
      <td class="num">${r.curPct.toFixed(1)}%</td>
      <td><span class="wt"><button type="button" data-step="-0.5" data-c="${esc(r.code)}" aria-label="${esc(r.name)} 목표 0.5%p 낮추기">−</button><input id="w-${esc(r.code)}" data-c="${esc(r.code)}" inputmode="decimal" value="${r.t ?? ""}" placeholder="–" class="${(sv[r.code] ?? null) !== (r.t ?? null) ? "changed" : ""}" aria-label="${esc(r.name)} 목표 비중"><button type="button" data-step="0.5" data-c="${esc(r.code)}" aria-label="${esc(r.name)} 목표 0.5%p 높이기">+</button></span></td>
      <td class="num gapcell"></td><td class="num ordcell"></td></tr>`).join("") + `</tbody>`;
  $$("#editor input[data-c]").forEach(inp => inp.addEventListener("input", () => {
    const v = inp.value.trim(), t = targets[a.key] = targets[a.key] || {};
    if (v === "") delete t[inp.dataset.c]; else if (!isNaN(+v)) t[inp.dataset.c] = Math.max(0, Math.min(100, +v));
    inp.classList.toggle("changed", (sv[inp.dataset.c] ?? null) !== (t[inp.dataset.c] ?? null)); updateViews();
  }));
  $$("#editor button[data-step]").forEach(b => b.onclick = () => {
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
  $("saveState").textContent = dirty ? "저장하지 않은 변경이 있습니다" : ST.targets ? "저장된 목표 사용 중" : "기본 목표 사용 중";
}
function renderTicket(a, p) {
  const line = (r, side) => { const id = `${a.key}:${r.code}:${side}:${Math.abs(r.orderQty)}`;
    return `<label class="oline ${done[id] ? "done" : ""}"><input type="checkbox" data-done="${esc(id)}" ${done[id] ? "checked" : ""}>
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
  $$("#ticket [data-done]").forEach(cb => cb.onchange = () => { done[cb.dataset.done] = cb.checked; local.set("pf-done-" + D.generated_at, done); cb.closest(".oline").classList.toggle("done", cb.checked); });
  const txt = [`[${a.name}] 리밸런싱 주문 (${D.generated_at} 시세 기준)`, ...p.sells.map(r => `매도 ${r.name}(${r.code}) ${Math.abs(r.orderQty)}주 ≈${won(-r.amount)}원`), ...p.buys.map(r => `매수 ${r.name}(${r.code}) ${r.orderQty}주 ≈${won(r.amount)}원`)].join("\n");
  $("copyBtn").onclick = () => navigator.clipboard.writeText(txt).then(() => toast("주문표를 복사했습니다"), () => toast("이 브라우저에서는 복사를 쓸 수 없습니다"));
  $("ticketAsk").onclick = () => openChat(`${a.name}의 리밸런싱 주문표를 검토해 주세요. 계좌 성격(${KIND[a.kind] || a.kind})과 세금·수수료, 중복 노출, 매매 순서 측면에서 고칠 점이 있는지 봐 주세요.\n\n${txt}\n\n목표 비중: ${Object.entries(targets[a.key] || {}).map(([c, v]) => `${nm(c)} ${v}%`).join(", ")}`);
}
const rerender = () => { renderBench(); renderExpo(); renderCheckup(); };
$("modeFull").onclick = () => { S(ACCTS[cur].key).mode = "full"; saveState(); rerender(); };
$("modeBuy").onclick = () => { S(ACCTS[cur].key).mode = "buy"; saveState(); rerender(); };
$("band").onchange = () => { S(ACCTS[cur].key).band = +$("band").value; saveState(); rerender(); };
$("deposit").addEventListener("input", () => { S(ACCTS[cur].key).deposit = num($("deposit").value); saveState(); updateViews(); renderExpo(); });
$("deposit").addEventListener("blur", () => { $("deposit").value = (S(ACCTS[cur].key).deposit || 0).toLocaleString("ko-KR"); renderBench(); });
$("saveBtn").onclick = () => { ST.targets = clone(targets); saved = clone(targets); saveState(true); rerender(); toast("목표 비중을 저장했습니다"); };
$("resetBtn").onclick = () => { const a = ACCTS[cur]; targets[a.key] = clone((D.default_targets || {})[a.key] || {}); rerender(); toast(`${a.name} 목표를 기본값으로 되돌렸습니다(저장 전)`); };

/* ============ ChatGPT 목표 비중 제안 ============ */
let aiTgt = null;   // {key, rationale, targets:[{code,name,weight,why}]}
$("aiTgtBtn").onclick = async () => {
  if (!STATUS.ai) { toast("서버에 OpenAI 키가 설정되어 있지 않습니다"); return; }
  const a = ACCTS[cur], q = prompt(`${a.name} 목표 비중을 ChatGPT에게 제안받습니다.\n덧붙일 요청이 있으면 적어 주세요(예: 반도체 줄이고 배당 늘리기). 비워 두어도 됩니다.`, "");
  if (q === null) return;
  const b = $("aiTgtBtn"); b.disabled = true; b.classList.add("busy");
  aiTgt = { key: a.key, loading: true }; renderAiTargets();
  try {
    const j = await api("/api/ai", { method: "POST", body: { mode: "targets", account: `${a.name}(${KIND[a.kind] || a.kind})`, question: q, web: $("webToggle").checked, context: buildContext() } });
    const list = (j.targets || []).filter(t => /^[0-9A-Z]{6}$/.test(String(t.code)) && +t.weight > 0);
    const sum = list.reduce((s, t) => s + +t.weight, 0) || 1;
    list.forEach(t => { t.weight = Math.round(+t.weight / sum * 1000) / 10; });
    aiTgt = { key: a.key, rationale: j.rationale, targets: list };
  } catch (e) { aiTgt = { key: a.key, error: e.message }; }
  finally { b.disabled = !STATUS.ai; b.classList.remove("busy"); renderAiTargets(); }
};
function renderAiTargets() {
  const el = $("aiTgt"), a = ACCTS[cur];
  if (!aiTgt || aiTgt.key !== a.key) { el.hidden = true; return; }
  el.hidden = false;
  if (aiTgt.loading) { el.innerHTML = `<div class="status">ChatGPT가 ${esc(a.name)}의 목표 비중을 고민하는 중…</div>`; return; }
  if (aiTgt.error) { el.innerHTML = `<div class="err">${esc(aiTgt.error)}</div><button class="btn ghost" type="button" data-x>닫기</button>`; el.querySelector("[data-x]").onclick = () => { aiTgt = null; renderAiTargets(); }; return; }
  const curT = targets[a.key] || {};
  el.innerHTML = `<div class="ait-head"><h3>ChatGPT가 제안한 ${esc(a.name)} 목표</h3><span class="fine" style="margin:0">초안입니다. 불러온 뒤 고치고 ‘목표 저장’을 눌러야 반영됩니다.</span></div>
    <p>${esc(aiTgt.rationale)}</p>
    <div class="ait-list">${aiTgt.targets.map(t => `<div class="ait-row"><span><b>${esc(nm(t.code) !== t.code ? nm(t.code) : t.name)}</b> <span class="sub">${esc(t.code)}</span><br><span class="sub">${esc(t.why)}</span></span><span class="num">${curT[t.code] != null ? `${curT[t.code]}% → ` : "신규 "}<b>${t.weight}%</b></span></div>`).join("")}</div>
    <div class="ait-act"><button class="btn primary" type="button" data-load>작업대에 불러오기</button><button class="btn ghost" type="button" data-x>닫기</button></div>`;
  el.querySelector("[data-x]").onclick = () => { aiTgt = null; renderAiTargets(); };
  el.querySelector("[data-load]").onclick = async () => {
    const miss = aiTgt.targets.filter(t => !priceOf(t.code) && !a.holdings.some(h => h.code === t.code));
    for (const t of miss) { try { const j = await api(`/api/lookup?code=${t.code}`); D.prices[t.code] = j.price; D.names[t.code] = j.name; } catch (e) { D.names[t.code] = D.names[t.code] || t.name; } }
    aiTgt.targets.forEach(t => { if (!D.names[t.code]) D.names[t.code] = t.name; });
    const m = {}; a.holdings.forEach(h => { m[h.code] = 0; }); aiTgt.targets.forEach(t => { m[t.code] = t.weight; });
    targets[a.key] = m; aiTgt = null; rerender();
    toast(miss.some(t => !D.prices[t.code]) ? "불러왔습니다. 시세가 없는 종목은 새로고침 후 주문 수량이 계산됩니다" : "제안을 작업대에 불러왔습니다(저장 전)");
  };
}
