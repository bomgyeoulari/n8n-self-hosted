"use strict";
/* 데이터 파일: data/live.json(갱신 결과) → data/portfolio.json(내 원본) → data/sample.json(공개 샘플) 순서로 읽는다.
   쓰기는 항상 live.json에만 하므로 원본·샘플은 바뀌지 않는다. 내 데이터 파일은 모두 .gitignore 대상. */
const fs = require("fs");
const path = require("path");

const DIR = process.env.DATA_DIR || path.join(__dirname, "..", "data");
const f = n => path.join(DIR, n);

function readJSON(name, fallback) {
  try { return JSON.parse(fs.readFileSync(f(name), "utf8")); } catch (e) { return fallback; }
}
function writeJSON(name, obj) {
  fs.mkdirSync(DIR, { recursive: true });
  const tmp = f(name + "." + process.pid + ".tmp");
  fs.writeFileSync(tmp, JSON.stringify(obj));
  fs.renameSync(tmp, f(name));
}
function portfolioSource() {
  if (process.env.PORTFOLIO_DATA) return process.env.PORTFOLIO_DATA;
  return ["live.json", "portfolio.json", "sample.json"].map(f).find(p => fs.existsSync(p)) || null;
}
function loadPortfolio() {
  const src = portfolioSource();
  if (!src) return null;
  try { return JSON.parse(fs.readFileSync(src, "utf8")); } catch (e) { return null; }
}
const savePortfolio = d => writeJSON("live.json", d);

const loadState = () => readJSON("state.json", {});
function saveState(patch) {
  const allowed = ["targets", "profile", "tax", "names", "themes", "settings"];
  const cur = loadState();
  for (const k of allowed) if (patch[k] !== undefined) cur[k] = patch[k];
  cur.updatedAt = new Date().toISOString();
  writeJSON("state.json", cur);
  return cur;
}

const loadHistory = () => readJSON("history.json", { snapshots: [] });
function addSnapshot(d) {
  const h = loadHistory(), date = kstNow().slice(0, 10);
  const snap = { date, total: Math.round(d.accounts.reduce((s, a) => s + (a.total || 0), 0)), accounts: {} };
  d.accounts.forEach(a => { snap.accounts[a.key] = Math.round(a.total || 0); });
  h.snapshots = h.snapshots.filter(s => s.date !== date).concat(snap).sort((a, b) => a.date.localeCompare(b.date)).slice(-2000);
  writeJSON("history.json", h);
}

function kstNow() {  // "2026-12-11 16:10"
  return new Date(Date.now() + 9 * 3600e3).toISOString().replace("T", " ").slice(0, 16);
}

module.exports = { DIR, readJSON, writeJSON, loadPortfolio, savePortfolio, portfolioSource, loadState, saveState, loadHistory, addSnapshot, kstNow };
