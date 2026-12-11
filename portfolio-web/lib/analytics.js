"use strict";
/* 일별 종가로 종목 지표·6개월 추이·위험 지표·상관관계를 다시 계산한다.
   hist: { code: { dates:["20261201",...], closes:[...] } } (오름차순) */
const BENCH = { kospi: "069500", sp500: "379800", nasdaq: "379810" };

const mean = a => a.reduce((s, v) => s + v, 0) / (a.length || 1);
const std = a => { const m = mean(a); return Math.sqrt(a.reduce((s, v) => s + (v - m) ** 2, 0) / Math.max(1, a.length - 1)); };
const r2 = v => Math.round(v * 100) / 100;
function cov(a, b) { const ma = mean(a), mb = mean(b); let s = 0; for (let i = 0; i < a.length; i++) s += (a[i] - ma) * (b[i] - mb); return s / Math.max(1, a.length - 1); }
const corr = (a, b) => { const d = std(a) * std(b); return d ? cov(a, b) / d : 0; };
const rets = v => v.slice(1).map((x, i) => (v[i] ? x / v[i] - 1 : 0));

function metricsOf(c) {
  const L = c.length, last = c[L - 1], ret = k => (L > k ? (last / c[L - 1 - k] - 1) * 100 : null);
  const yr = c.slice(-250), ma = k => (L >= k ? mean(c.slice(-k)) : null);
  return {
    r5: r2(ret(5)), r20: r2(ret(20)), r60: r2(ret(60)), r120: r2(ret(120)),
    dd: r2((last / Math.max(...yr) - 1) * 100),
    above60: ma(60) == null ? null : last > ma(60), above120: ma(120) == null ? null : last > ma(120),
    spark: c.slice(-60),
  };
}

/* 날짜 달력(벤치마크 기준)에 맞춰 종가를 앞 값으로 채운다. 상장 전 구간은 첫 종가로 채운다(추정). */
function align(series, cal) {
  const out = []; let j = 0, lastV = series.closes[0];
  for (const d of cal) {
    while (j < series.dates.length && series.dates[j] <= d) { lastV = series.closes[j]; j++; }
    out.push(lastV);
  }
  return out;
}

function compute(data, hist) {
  const codes = Object.keys(hist).filter(c => hist[c] && hist[c].closes.length);
  const metrics = Object.assign({}, data.metrics || {});
  codes.forEach(c => { metrics[c] = metricsOf(hist[c].closes); });

  const calSrc = hist[BENCH.kospi] || hist[codes.sort((a, b) => hist[b].dates.length - hist[a].dates.length)[0]];
  if (!calSrc) return { metrics };
  const cal = calSrc.dates.slice(-130);

  // 현재 보유 수량 합계(코드별)와 현금
  const qty = {}, evalBy = {};
  let cash = 0;
  data.accounts.forEach(a => {
    cash += a.cash || 0;
    a.holdings.forEach(h => { qty[h.code] = (qty[h.code] || 0) + h.qty; evalBy[h.code] = (evalBy[h.code] || 0) + h.eval; });
  });
  const aligned = {};
  codes.forEach(c => { aligned[c] = align(hist[c], cal); });
  const value = cal.map((_, i) => Math.round(Object.keys(qty).reduce((s, c) => s + qty[c] * (aligned[c] ? aligned[c][i] : (data.prices[c] || 0)), 0) + cash));
  const idx = arr => arr ? arr.map(v => r2(v / arr[0] * 100)) : cal.map(() => null);
  const trend = {
    dates: cal.map(d => `${d.slice(4, 6)}/${d.slice(6)}`),
    value, portfolio: idx(value),
    kospi: idx(aligned[BENCH.kospi]), sp500: idx(aligned[BENCH.sp500]), nasdaq: idx(aligned[BENCH.nasdaq]),
  };

  // 위험 지표
  const rp = rets(value);
  let peak = -Infinity, mdd = 0;
  value.forEach(v => { peak = Math.max(peak, v); mdd = Math.min(mdd, v / peak - 1); });
  const beta = code => { const b = aligned[code] ? rets(aligned[code]) : null; if (!b) return [null, null]; const vb = std(b) ** 2; return [vb ? cov(rp, b) / vb : null, corr(rp, b)]; };
  const [bk, ck] = beta(BENCH.kospi), [bn, cn] = beta(BENCH.nasdaq), [bs, cs] = beta(BENCH.sp500);
  const stockTot = Object.values(evalBy).reduce((s, v) => s + v, 0) || 1;
  const w = Object.values(evalBy).map(v => v / stockTot).sort((a, b) => b - a);
  const risk = {
    vol: r2(std(rp) * Math.sqrt(252) * 100), mdd: r2(mdd * 100),
    beta_kospi: bk == null ? null : r2(bk), corr_kospi: ck == null ? null : r2(ck),
    beta_ndx: bn == null ? null : r2(bn), corr_ndx: cn == null ? null : r2(cn),
    beta_spx: bs == null ? null : r2(bs), corr_spx: cs == null ? null : r2(cs),
    eff_n: r2(1 / w.reduce((s, x) => s + x * x, 0)), top5: r2(w.slice(0, 5).reduce((s, x) => s + x, 0) * 100), n: w.length,
  };

  // 상관관계: 평가액 상위 18개 종목, 최근 120거래일
  const top = Object.keys(evalBy).filter(c => aligned[c]).sort((a, b) => evalBy[b] - evalBy[a]).slice(0, 18);
  const R = {}; top.forEach(c => { R[c] = rets(aligned[c].slice(-121)); });
  const pairs = [];
  for (let i = 0; i < top.length; i++) for (let j = i + 1; j < top.length; j++) pairs.push([top[i], top[j], r2(corr(R[top[i]], R[top[j]]))]);
  pairs.sort((a, b) => b[2] - a[2]);
  const corrOut = pairs.length ? { high: pairs.slice(0, 8), low: pairs.slice(-5).reverse(), avg: r2(mean(pairs.map(p => p[2]))) } : data.corr;

  return { metrics, trend, risk, corr: corrOut };
}

module.exports = { compute, metricsOf, BENCH };
