"use strict";
/* 새로고침: (KIS 잔고) → 일별 시세 → 계좌 재계산 → 지표 재계산 → live.json 저장 → 일별 자산 기록 */
const store = require("./store");
const market = require("./market");
const analytics = require("./analytics");

const round2 = v => Math.round(v * 100) / 100;

function recalc(a, d) {
  const prev = d.prev || {};
  a.holdings = (a.holdings || []).filter(h => +h.qty > 0).map(h => {
    const qty = +h.qty, price = (d.prices && d.prices[h.code]) || +h.price || 0;
    const avg = +h.avg || (qty && h.buy ? h.buy / qty : 0);
    const ev = qty * price, buy = Math.round(qty * avg);
    return Object.assign({}, h, { name: h.name || (d.names || {})[h.code] || h.code, qty, price, eval: ev, avg: round2(avg), buy, pl: ev - buy, rate: buy ? round2((ev / buy - 1) * 100) : 0 });
  });
  a.cash = +a.cash || 0;
  if (a.cash_d0 == null) a.cash_d0 = a.cash;
  a.stock = a.holdings.reduce((s, h) => s + h.eval, 0);
  a.total = a.stock + a.cash;
  a.day = Math.round(a.holdings.reduce((s, h) => s + (prev[h.code] ? h.qty * (h.price - prev[h.code]) : 0), 0));
  return a;
}

let running = null;
async function refresh({ metrics = true } = {}) {
  if (running) return running;
  running = (async () => {
    const d = store.loadPortfolio();
    if (!d) throw new Error("포트폴리오 데이터 파일이 없습니다");
    const state = store.loadState();
    d.prices = d.prices || {}; d.prev = d.prev || {}; d.names = d.names || {};
    const log = [];
    let synced = 0;

    if (market.kisConfigured()) {
      const accs = market.kisAccounts();
      if (!accs.length) log.push({ level: "warn", text: "KIS_ACCOUNTS가 비어 있어 잔고는 가져오지 않았습니다" });
      for (const acc of accs) {
        try {
          const b = await market.kisBalance(acc);
          let a = d.accounts.find(x => x.key === acc.key);
          if (!a) { a = { key: acc.key, name: acc.name || `계좌 ${acc.key}`, slug: acc.key, kind: market.kindOf(acc.prdt), broker: "한국투자증권", monthly: 0, holdings: [] }; d.accounts.push(a); }
          if (acc.name) a.name = acc.name;
          a.holdings = b.holdings; a.cash = b.cash; a.cash_d0 = b.cash_d0; a.synced = "kis";
          b.holdings.forEach(h => { if (h.name) d.names[h.code] = h.name; if (h.price) d.prices[h.code] = h.price; });
          synced++;
        } catch (e) { log.push({ level: "err", text: `${acc.name || acc.key} 잔고: ${e.message}` }); }
      }
      if (synced) { d.sample = false; log.push({ level: "ok", text: `한국투자증권 ${synced}개 계좌 잔고를 가져왔습니다` }); }
    }

    const codes = new Set(Object.values(analytics.BENCH));
    d.accounts.forEach(a => a.holdings.forEach(h => codes.add(h.code)));
    [d.default_targets || {}, state.targets || {}].forEach(t => Object.values(t).forEach(m => Object.keys(m || {}).forEach(c => codes.add(c))));
    const hist = {}, fail = [];
    let src = "";
    for (const c of codes) {
      if (!/^[0-9A-Z]{6}$/.test(c)) continue;
      try {
        const s = await market.history(c, metrics ? 280 : 5);
        hist[c] = s; src = src || s.source;
        const L = s.closes.length;
        d.prices[c] = s.closes[L - 1];
        if (L > 1) d.prev[c] = s.closes[L - 2];
        if (s.name && !d.names[c]) d.names[c] = s.name;
      } catch (e) { fail.push(c); }
    }
    const ok = Object.keys(hist).length;
    if (ok) log.push({ level: "ok", text: `${ok}개 종목 시세를 ${src === "kis" ? "한국투자증권" : "네이버 금융"}에서 가져왔습니다` });
    if (fail.length) log.push({ level: fail.length === codes.size ? "err" : "warn", text: `시세를 못 가져온 종목 ${fail.length}개: ${fail.slice(0, 8).map(c => d.names[c] || c).join(", ")}${fail.length > 8 ? " 외" : ""}` });

    d.accounts.forEach(a => recalc(a, d));
    if (metrics && ok) Object.assign(d, analytics.compute(d, hist));
    if (ok || synced) d.generated_at = store.kstNow() + " KST";
    d.refresh = { at: store.kstNow() + " KST", ok, synced, fail: fail.length, log };
    store.savePortfolio(d);
    if ((ok || synced) && !d.sample) store.addSnapshot(d);
    return d.refresh;
  })();
  try { return await running; } finally { running = null; }
}

/* 보유 직접 편집 저장 */
async function saveHoldings(input) {
  const d = store.loadPortfolio();
  if (!Array.isArray(input.accounts)) throw new Error("accounts가 필요합니다");
  d.prices = d.prices || {}; d.names = d.names || {};
  const clean = input.accounts.slice(0, 20).map((a, i) => {
    const old = d.accounts.find(x => x.key === a.key) || {};
    const key = String(a.key || `M${Date.now().toString(36)}${i}`).slice(0, 20);
    return Object.assign({}, old, {
      key, name: String(a.name || old.name || "새 계좌").slice(0, 30), slug: old.slug || key.toLowerCase(),
      kind: ["taxable", "isa", "pension", "irp", "dc"].includes(a.kind) ? a.kind : old.kind || "taxable",
      broker: String(a.broker || old.broker || "").slice(0, 30), monthly: Math.max(0, +a.monthly || 0),
      cash: Math.max(0, +a.cash || 0), cash_d0: Math.max(0, +a.cash || 0),
      holdings: (a.holdings || []).filter(h => /^[0-9A-Z]{6}$/.test(String(h.code)) && +h.qty > 0).slice(0, 80)
        .map(h => ({ code: String(h.code), name: String(h.name || d.names[h.code] || h.code).slice(0, 60), qty: Math.round(+h.qty), avg: Math.max(0, +h.avg || 0) })),
    });
  });
  for (const a of clean) for (const h of a.holdings) {
    if (h.name && h.name !== h.code) d.names[h.code] = h.name;
    if (!d.prices[h.code]) {
      try { const s = await market.history(h.code, 5); d.prices[h.code] = s.closes[s.closes.length - 1]; if (s.closes.length > 1) (d.prev = d.prev || {})[h.code] = s.closes[s.closes.length - 2]; if (s.name) { d.names[h.code] = s.name; if (h.name === h.code) h.name = s.name; } } catch (e) { /* 다음 새로고침 때 반영 */ }
    }
  }
  d.accounts = clean.map(a => recalc(a, d));
  d.sample = false;
  d.generated_at = d.generated_at || store.kstNow() + " KST";
  store.savePortfolio(d);
  return d;
}

module.exports = { refresh, saveHoldings, recalc, isRunning: () => !!running };
