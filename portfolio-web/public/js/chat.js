"use strict";
/* ============ ChatGPT 서랍 ============ */
let convo = [], streaming = null, lastFocus = null;
$("webToggle").checked = local.get("pf-web", false);
$("webToggle").onchange = e => local.set("pf-web", e.target.checked);
function openDrawer(title, sub) {
  if (streaming) streaming.abort();
  lastFocus = document.activeElement;
  $("drTitle").textContent = title; $("drSub").textContent = sub || "";
  $("drBody").innerHTML = ""; convo = [];
  $("drawer").classList.add("open"); $("drawer").setAttribute("aria-hidden", "false"); $("drawer").inert = false; $("scrim").hidden = false;
  document.body.style.overflow = "hidden";
  renderSuggest();
  setTimeout(() => $("drClose").focus(), 60);
}
function closeDrawer() {
  if (streaming) streaming.abort();
  $("drawer").classList.remove("open"); $("drawer").setAttribute("aria-hidden", "true"); $("drawer").inert = true; $("scrim").hidden = true;
  document.body.style.overflow = "";
  lastFocus && lastFocus.focus && lastFocus.focus();
}
$("drawer").inert = true;
$("drClose").onclick = closeDrawer; $("scrim").onclick = closeDrawer;
document.addEventListener("keydown", e => { if (e.key === "Escape" && $("drawer").classList.contains("open") && !document.querySelector("dialog[open]")) closeDrawer(); });
function suggestions() {
  const qs = [], tv = themeValues(true), ai = AI_THEMES().reduce((s, t) => s + (tv[t] || 0), 0) / (TOTAL || 1) * 100;
  if (ai > 20) qs.push(`AI·반도체 ${ai.toFixed(0)}%, 내 원칙에 비춰 적당한가?`);
  if (ACCTS.some(isRet)) qs.push("IRP·DC 위험자산 한도 안에서 바꿀 점은?");
  let worst = null; ACCTS.forEach(a => a.holdings.forEach(h => { const r = h.buy ? h.pl / h.buy : 0; if (!worst || r < worst.r) worst = { r, h, a }; }));
  if (worst && worst.r < -0.15) qs.push(`${worst.a.name} ${worst.h.name} 손실, 어떻게 정리하는 게 좋을까?`);
  const tx = taxInfo(); if (tx.room > 0) qs.push(`연금 세액공제 남은 ${man(tx.room)}원, 어디에 넣는 게 좋을까?`);
  qs.push("환율이 오르면 어떤 계좌가 가장 영향받아?");
  return qs.slice(0, 4);
}
function renderSuggest() {
  $("suggest").innerHTML = convo.length ? "" : suggestions().map(q => `<button type="button">${esc(q)}</button>`).join("");
  $$("#suggest button").forEach(b => b.onclick = () => ask(b.textContent));
}
function addMsg(role, html) { const d = document.createElement("div"); d.className = "msg " + role; d.innerHTML = html; $("drBody").appendChild(d); d.scrollIntoView({ block: "end" }); return d; }

function openStock(code) {
  const h = heldByCode().find(x => x.code === code) || { code, name: nm(code), eval: 0 };
  openDrawer(h.name, `${code} · ${themeOf(code)} · 전체 ${man(h.eval)}원 (${(h.eval / (TOTAL || 1) * 100).toFixed(1)}%)`);
  stream({ mode: "stock", code, name: h.name }, null);
}
function openChat(q) {
  if (!$("drawer").classList.contains("open")) openDrawer("ChatGPT에게 묻기", "내 포트폴리오와 투자 원칙을 알고 답합니다");
  if (q) ask(q);
  else if (!convo.length && !$("drBody").children.length) { addMsg("ai", `<p class="dr-welcome">${ACCTS.length}개 계좌의 보유 종목·비중·추세·목표 비중과 <b>내가 정한 투자 원칙</b>을 함께 보내 드리니, 내 포트폴리오 기준으로 무엇이든 물어보세요. 아래 예시를 눌러도 됩니다.</p>`); setTimeout(() => $("askInput").focus(), 80); }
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
  if (!STATUS.ai) { addMsg("ai", `<div class="err">서버에 OpenAI API 키가 설정되어 있지 않아 분석할 수 없습니다. 서버의 <code>.env</code>에 <code>OPENAI_API_KEY</code>를 넣고 다시 시작하세요.</div>`); return; }
  body.web = $("webToggle").checked; body.context = buildContext();
  const box = addMsg("ai", `<div class="status">${body.web ? "ChatGPT가 웹 검색과 함께 분석하는 중…" : "ChatGPT가 분석하는 중…"}</div>`);
  const ctrl = new AbortController(); streaming = ctrl; $("askBtn").disabled = true;
  let text = "", sources = [], raf = 0;
  const paint = () => { raf = 0; box.innerHTML = mdToHtml(text) + (sources.length ? `<div class="sources">${sources.map(s => okUrl(s.url) ? `<a href="${esc(okUrl(s.url))}" target="_blank" rel="noopener" title="${esc(s.title)}">${esc(s.title)}</a>` : "").join("")}</div>` : ""); $("drBody").scrollTop = $("drBody").scrollHeight; };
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
    else box.insertAdjacentHTML("beforeend", `<div class="msg-act"><button class="linkbtn" type="button">복사</button></div>`), box.querySelector(".msg-act button").onclick = () => navigator.clipboard.writeText(text).then(() => toast("답변을 복사했습니다"));
    if (userQ) convo.push({ role: "user", content: userQ });
    convo.push({ role: "assistant", content: text });
  } catch (e) {
    if (e.name !== "AbortError") box.innerHTML = (text ? mdToHtml(text) : "") + `<div class="err">${esc(e.message || e)}</div>`;
  } finally { streaming = null; $("askBtn").disabled = false; renderSuggest(); }
}

/* 포트폴리오 요약(모델에 보낼 맥락) */
function buildContext() {
  const L = [], pr = P(), kind = { taxable: "종합(과세)", isa: "ISA(비과세·분리과세)", pension: "연금저축(과세이연, 레버리지·파생형 불가)", irp: "IRP(위험자산 70% 한도)", dc: "DC형 퇴직연금(위험자산 70% 한도)" };
  L.push(`기준: ${D.generated_at} · 총 평가자산 ${won(TOTAL)}원 · 계좌 ${ACCTS.length}개${D.sample ? " · (샘플 데이터)" : ""}`);
  L.push(`\n[내 투자 원칙] 감내 낙폭 ${pr.maxDD}% · AI·반도체 테마 상한 ${pr.aiCap}% · 단일 종목(ETF 속 포함) 상한 ${pr.singleCap}% · 현금 상한 ${pr.cashMax}%` +
    (pr.goal ? ` · 목표 ${eok(pr.goal)}원(${pr.goalYear}년) · 기대수익률 연 ${pr.expRet}%` : "") + (pr.note ? `\n메모: ${pr.note}` : ""));
  const tv = themeValues(true);
  L.push("테마 비중: " + themeList().filter(t => tv[t]).map(t => `${t} ${(tv[t] / TOTAL * 100).toFixed(1)}%`).join(", "));
  ACCTS.forEach(a => {
    L.push(`\n[${a.name}] ${kind[a.kind] || a.kind} · 평가 ${won(a.total)}원 · 현금 ${won(a.cash)}원${a.monthly ? ` · 월 적립 ${won(a.monthly)}원` : ""}`);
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
  const tx = taxInfo();
  L.push(`\n[세제] 올해 연금 세액공제 대상 납입 ${won(tx.base)}원/900만(남은 한도 ${won(tx.room)}원, 공제율 ${(tx.rate * 100).toFixed(1)}%, 연말까지 ${tx.daysLeft}일)` + (tx.isa ? ` · ISA 평가손익 ${won(tx.isaGain)}원(비과세 한도 ${man(tx.isaLimit)})` : ""));
  const cs = checks().filter(c => c.level === "bad" || c.level === "warn");
  if (cs.length) L.push("\n[오늘의 점검에서 걸린 항목] " + cs.map(c => c.title).join(" / "));
  if (D.market && D.market.length) L.push("\n최근 시장 이슈: " + D.market.map(i => plain(i.title)).join(" / "));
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
