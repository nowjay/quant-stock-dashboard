#!/usr/bin/env node
/* =============================================================
   backtest_sepa.js — 앱 규칙과 SEPA(기술 조건)를 국내 과거 일봉으로 비교

   node tools/backtest_sepa.js                  국내 — 기본 설정으로 실행하고 결과 표를 출력 (약 30초)
   node tools/backtest_sepa.js --market us      미국 — S&P500 · NASDAQ-100 5년 일봉 (tools/build_us_daily.py 가 만든 assets/data/us)
   node tools/backtest_sepa.js --json <파일>    결과를 JSON 으로도 저장
   옵션  --min-value <n>     유동성 하한, 20일 평균 거래대금 — 국내 억원(기본 10) · 미국 백만 달러(기본 20)
         --slots <n>         포트폴리오 최대 보유 종목 수 (기본 10)
         --buy-cost <%>      매수 비용 (기본 0.05)   --sell-cost <%>  매도 비용·세금 (기본 국내 0.25 · 미국 0.05)
         --mc <n>            무작위 선택 포트폴리오 반복 횟수 (기본 200, 0 이면 생략)
         --sample <규칙|청산> 그 조합의 표본 거래를 날짜·가격과 함께 출력 (예: TT|sepa, B65|app)

   데이터
     · assets/data/krx/d     공공데이터 일봉 (주식만 사용, ETF 제외). 현재 상장 종목만 있으므로 생존 편향이 있다
     · 지수 대용             KOSPI 종목 = KODEX 200(069500), KOSDAQ 종목 = KODEX 코스닥150(229200)
                             미국: NASDAQ-100 종목 = QQQ, 그 밖(S&P500 · 대표 종목) = SPY
     · 미국은 현재 S&P500 · NASDAQ-100 구성 종목만이라 지수 편입 생존 편향이 크다
     · 재무는 과거 시점 값이 없어 쓰지 않는다 — 앱 B 의 재무 50%, SEPA 의 실적 조건은 모두 빠진다

   비교하는 규칙 (신호는 그날 종가로 판정, 다음 날 시가에 매수)
     앱 B65 / B80   Signal.tech() 기술점수 65·80 이상 (마감 일봉, 시장 급락 상한 포함)
     앱 A18         Scoring.at() 차트 종합 의견 18 이상 ('매수' 이상)
     SEPA TT        Trend Template 8개 조건 모두 충족 (RS 는 IBD 방식 근사: 63·126·189·252일 수익률 가중, 전 종목 백분위)
     SEPA BO        TT + 돌파 진입 (VCP 근사: 직전 30일 고점 돌파, 베이스 깊이 25% 이하,
                    직전 10일 변동폭 10% 이하, 거래량 50일 평균의 1.4배 이상)
     공통           20일 평균 거래대금 하한, 앱 데이터 품질 low 제외,
                    시장 필터: 지수 대용이 급락(당일 −2%·3일 −3%) 또는 지속 하락(scoring.js marketAt)이면 신규 매수 안 함

   청산
     앱             C 규칙 그대로 — 손절 = 매수가 − 2 ATR, 익절 = 매수가 + 3 ATR (신호일 ATR 로 고정)
     SEPA           손절 −7%, 종가가 +14%(2R) 이상이면 손절선을 매수가로, 종가가 50일선 아래면 다음 날 시가 매도
     SEPA 10%       위와 같고 손절만 −10% (본전 이동은 +20%)
   포트폴리오        최대 SLOTS 종목 같은 비중. 후보 순서 = 규칙 순위 / 거래대금 / 무작위(MC 회 반복, 분위로 요약)
     장중 체결      저가 ≤ 손절 → 손절가, 고가 ≥ 익절 → 익절가, 시가가 이미 넘었으면 시가. 같은 날 둘 다면 손절 먼저
   ============================================================= */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');

const ROOT = path.join(__dirname, '..');
const CORE = ['market-data', 'indicators', 'candles', 'scoring', 'position', 'patterns', 'targets', 'analysis', 'backtest', 'signal'];

const args = process.argv.slice(2);
function opt(name, def){ const k = args.indexOf(name); return k >= 0 && args[k + 1] != null ? args[k + 1] : def; }
const US = opt('--market', 'kr') === 'us';
const DIR = US ? 'assets/data/us' : 'assets/data/krx';
const MIN_VALUE = US ? +opt('--min-value', 20) * 1e6 : +opt('--min-value', 10) * 1e8;
const SLOTS = +opt('--slots', 10);
const BUY_COST = +opt('--buy-cost', 0.05) / 100, SELL_COST = +opt('--sell-cost', US ? 0.05 : 0.25) / 100;
const JSON_OUT = opt('--json', null);
const MC = +opt('--mc', 200);                           // 무작위 선택 포트폴리오 반복 횟수
const SAMPLE = opt('--sample', null);                   // 예: --sample TT|sepa  → 그 조합의 거래 몇 건을 날짜·가격과 함께 출력

const LOOK = 252;                                       // 52주 고저 · RS 12개월
/* 지수 대용 두 개 — A(대표 지수) · B(성장 · 중소형) 와 종목 → 지수 대용 매핑 */
const PROXY = US ? { A:'SPY', B:'QQQ' } : { A:'069500', B:'229200' };
const PROXY_NAME = US ? { A:'SPY (S&P500)', B:'QQQ (NASDAQ-100)' } : { A:'KODEX 200', B:'KODEX 코스닥150' };
function proxyKey(market){ return US ? (market === 'NASDAQ100' ? 'B' : 'A') : (market === 'KOSDAQ' ? 'B' : 'A'); }
const APP_EXIT = { stopK:2, takeK:3 };
const SEPA_EXIT = { stop:0.07, beR:2 };                 // 'sepa10' 은 손절만 10% (미너비니가 말하는 최대 손실 폭)
const BO = { base:30, depth:0.25, tight:10, tightMax:0.10, volLen:50, volK:1.4 };
const HORIZONS = [20, 60];
const COOLDOWN = 5;                                     // 포트폴리오: 청산 뒤 같은 종목 재매수 금지 기간 (거래일)

function loadCore(root){
  const win = { QT:{} };
  const ctx = vm.createContext({ window:win, console:console, Intl:Intl, Date:Date, Math:Math, isFinite:isFinite,
    fetch:function () { return Promise.reject(new Error('fetch 없음')); } });
  CORE.forEach(function (m) { vm.runInContext(fs.readFileSync(path.join(root, 'assets/core', m + '.js'), 'utf8'), ctx, { filename:m + '.js' }); });
  return win.QT;
}
function readJson(p){ try { return JSON.parse(fs.readFileSync(path.join(ROOT, p), 'utf8')); } catch (e) { return null; } }
function toBars(rows){ return rows.map(function (r) { return { t:r[0], o:r[1], h:r[2], l:r[3], c:r[4], v:r[5] }; }).filter(function (b) { return b.c > 0 && b.o > 0 && b.h > 0 && b.l > 0; }); }
function ymd(t){ const d = new Date(t); return d.getUTCFullYear() * 10000 + (d.getUTCMonth() + 1) * 100 + d.getUTCDate(); }
function nanArr(n){ return new Float64Array(n).fill(NaN); }
function mean(a){ return a.length ? a.reduce(function (s, x) { return s + x; }, 0) / a.length : NaN; }
function median(a){ if (!a.length) return NaN; const b = a.slice().sort(function (x, y) { return x - y; }), m = b.length >> 1; return b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2; }
function sd(a){ if (a.length < 2) return NaN; const m = mean(a); return Math.sqrt(a.reduce(function (s, x) { return s + (x - m) * (x - m); }, 0) / (a.length - 1)); }

const QT = loadCore(ROOT), I = QT.Indicators;
const started = Date.now();

/* ---------- 달력 · 지수 대용 ---------- */
const calRows = readJson(DIR + '/d/' + PROXY.A + '.json');
const CAL = calRows.map(function (r) { return ymd(r[0]); }), G = CAL.length;
const calIdx = new Map(CAL.map(function (d, g) { return [d, g]; }));
const proxy = {};
Object.keys(PROXY).forEach(function (m) {
  const rows = readJson(DIR + '/d/' + PROXY[m] + '.json'), O = nanArr(G), C = nanArr(G);
  rows.forEach(function (r) { const g = calIdx.get(ymd(r[0])); if (g != null){ O[g] = r[1]; C[g] = r[4]; } });
  const mk = { key:m, name:m + ' 대용', h:[] };
  for (let g = 0; g < G; g++) if (C[g] > 0) mk.h.push([CAL[g], C[g]]);
  const state = [], blocked = new Uint8Array(G);
  for (let g = 0; g < G; g++){
    const s = QT.Scoring.marketAt(mk, CAL[g], false);
    state.push(s);
    blocked[g] = !s || s.risk || s.downtrend ? 1 : 0;
  }
  proxy[m] = { code:PROXY[m], mk:mk, O:O, C:C, state:state, blocked:blocked };
});

/* ---------- 종목별 계산 ---------- */
const quotes = readJson(DIR + '/quotes.json').items;
const codes = Object.keys(quotes).filter(function (c) { const q = quotes[c]; return q.t === 'stock' && (US || q.m === 'KOSPI' || q.m === 'KOSDAQ'); }).sort();
const stocks = [];
let skippedShort = 0, gFirst = G;
codes.forEach(function (code, n) {
  const rows = readJson(DIR + '/d/' + code + '.json');
  if (!rows) return;
  const raw = toBars(rows).filter(function (b) { return calIdx.has(ymd(b.t)); });
  if (raw.length < LOOK + 2){ skippedShort++; return; }
  const bars = raw, n0 = bars.length, ind = I.set(bars), c = bars.map(function (b) { return b.c; });
  const ma150 = I.sma(c, 150), market = quotes[code].m, px = proxy[proxyKey(market)];
  const s = { code:code, name:quotes[code].n, market:market, pk:proxyKey(market),
    O:nanArr(G), H:nanArr(G), L:nanArr(G), C:nanArr(G), MA50:nanArr(G), ATR:nanArr(G), VAL:nanArr(G),
    A:nanArr(G), B:nanArr(G), RSRAW:nanArr(G), RS:nanArr(G), TT7:new Uint8Array(G), BO:new Uint8Array(G), LIQ:new Uint8Array(G), QOK:new Uint8Array(G) };
  const gi = bars.map(function (b) { return calIdx.get(ymd(b.t)); });
  for (let i = 0; i < n0; i++){
    const g = gi[i], b = bars[i];
    s.O[g] = b.o; s.H[g] = b.h; s.L[g] = b.l; s.C[g] = b.c;
    if (ind.sma50[i] != null) s.MA50[g] = ind.sma50[i];
    if (ind.atr[i] != null) s.ATR[g] = ind.atr[i];
  }
  for (let i = LOOK; i < n0; i++){
    const g = gi[i], p = c[i];
    let val = 0; for (let k = i - 19; k <= i; k++) val += bars[k].c * bars[k].v;
    val /= 20; s.VAL[g] = val;
    const liq = val >= MIN_VALUE; s.LIQ[g] = liq ? 1 : 0;
    s.RSRAW[g] = 0.4 * (p / c[i - 63] - 1) + 0.2 * (p / c[i - 126] - 1) + 0.2 * (p / c[i - 189] - 1) + 0.2 * (p / c[i - 252] - 1);
    if (g < gFirst) gFirst = g;
    if (!liq) continue;
    /* Trend Template 1~7 (8번 RS 는 전 종목 순위 뒤에) */
    const m50 = ind.sma50[i], m150 = ma150[i], m200 = ind.sma200[i], m200p = ind.sma200[i - 22];
    let hi = -Infinity, lo = Infinity;
    for (let k = i - LOOK + 1; k <= i; k++){ if (bars[k].h > hi) hi = bars[k].h; if (bars[k].l < lo) lo = bars[k].l; }
    const tt7 = m50 != null && m150 != null && m200 != null && m200p != null &&
      p > m150 && p > m200 && m150 > m200 && m200 > m200p && m50 > m150 && m50 > m200 && p > m50 && p >= 1.3 * lo && p >= 0.75 * hi;
    s.TT7[g] = tt7 ? 1 : 0;
    if (tt7){
      let ph = -Infinity, pl = Infinity, th = -Infinity, tl = Infinity, vs = 0;
      for (let k = i - BO.base; k < i; k++){ if (bars[k].h > ph) ph = bars[k].h; if (bars[k].l < pl) pl = bars[k].l; }
      for (let k = i - BO.tight; k < i; k++){ if (bars[k].h > th) th = bars[k].h; if (bars[k].l < tl) tl = bars[k].l; }
      for (let k = i - BO.volLen; k < i; k++) vs += bars[k].v;
      s.BO[g] = p > ph && (ph - pl) / ph <= BO.depth && (th - tl) / th <= BO.tightMax && bars[i].v >= BO.volK * vs / BO.volLen ? 1 : 0;
    }
    /* 앱 A · B */
    const a = QT.Scoring.at(bars, ind, i, { market:px.mk });
    s.A[g] = a.score;
    const t = QT.Signal.tech(bars.slice(0, i + 1), ind, px.state[g], { open:false });
    if (t) s.B[g] = t.score;
    if (a.score >= 18 || (t && t.score >= 65) || tt7)
      s.QOK[g] = QT.Analysis.quality(bars.slice(0, i + 1), { real:true, stock:true }).level !== 'low' ? 1 : 0;
  }
  stocks.push(s);
  if ((n + 1) % 500 === 0) process.stderr.write('  ' + (n + 1) + '/' + codes.length + ' 종목 · ' + Math.round((Date.now() - started) / 1000) + '초\n');
});

/* ---------- RS 백분위 (같은 날 전 종목) ---------- */
for (let g = 0; g < G; g++){
  const vals = [];
  stocks.forEach(function (s) { if (isFinite(s.RSRAW[g])) vals.push(s.RSRAW[g]); });
  if (!vals.length) continue;
  vals.sort(function (x, y) { return x - y; });
  stocks.forEach(function (s) {
    const v = s.RSRAW[g];
    if (!isFinite(v)) return;
    let lo = 0, hi = vals.length;
    while (lo < hi){ const m = (lo + hi) >> 1; if (vals[m] < v) lo = m + 1; else hi = m; }
    let eq = lo; while (eq < vals.length && vals[eq] === v) eq++;
    s.RS[g] = (lo + (eq - lo) / 2) / vals.length * 100;
  });
}

/* ---------- 신호 ---------- */
const STRATS = {
  B65:  { label:'앱 B 기술 65+', test:function (s, g) { return s.B[g] >= 65; }, rank:function (s, g) { return s.B[g]; } },
  B80:  { label:'앱 B 기술 80+', test:function (s, g) { return s.B[g] >= 80; }, rank:function (s, g) { return s.B[g]; } },
  A18:  { label:'앱 A 의견 매수+', test:function (s, g) { return s.A[g] >= 18; }, rank:function (s, g) { return s.A[g]; } },
  TT:   { label:'SEPA Trend Template', test:function (s, g) { return s.TT7[g] && s.RS[g] >= 70; }, rank:function (s, g) { return s.RS[g]; } },
  BO:   { label:'SEPA TT+돌파', test:function (s, g) { return s.TT7[g] && s.RS[g] >= 70 && s.BO[g]; }, rank:function (s, g) { return s.RS[g]; } }
};
function sigOn(key, s, g, gate){
  if (g < gFirst || !s.LIQ[g] || !s.QOK[g]) return false;
  if (gate && proxy[s.pk].blocked[g]) return false;
  return !!STRATS[key].test(s, g);
}

/* ---------- 청산 시뮬레이션 ---------- */
function openPos(s, g, exitType){
  const entry = s.O[g], atr = s.ATR[g - 1];
  if (!(entry > 0)) return null;
  if (exitType === 'app'){
    if (!(atr > 0)) return null;
    const stop = entry - APP_EXIT.stopK * atr;
    if (!(stop > 0)) return null;
    return { s:s, entryG:g, entry:entry, stop:stop, take:entry + APP_EXIT.takeK * atr, exitType:exitType, flag:false };
  }
  const risk = exitType === 'sepa10' ? 0.10 : SEPA_EXIT.stop;
  return { s:s, entryG:g, entry:entry, risk:risk, stop:entry * (1 - risk), take:null, exitType:exitType, flag:false };
}
/** g 일 하루를 처리. 청산되면 {price, reason}, 아니면 null */
function stepDay(p, g){
  const s = p.s, o = s.O[g], h = s.H[g], l = s.L[g], c = s.C[g];
  if (!(o > 0)) return null;                                     // 거래 없음 (정지 등)
  if (g > p.entryG){
    if (p.flag) return { price:o, reason:'50일선 이탈' };
    if (o <= p.stop) return { price:o, reason:p.stop >= p.entry ? '본전 손절' : '손절' };
    if (p.take && o >= p.take) return { price:o, reason:'익절' };
  }
  if (l <= p.stop) return { price:p.stop, reason:p.stop >= p.entry ? '본전 손절' : '손절' };
  if (p.take && h >= p.take) return { price:p.take, reason:'익절' };
  if (p.exitType !== 'app'){
    if (c >= p.entry * (1 + p.risk * SEPA_EXIT.beR)) p.stop = Math.max(p.stop, p.entry);
    if (s.MA50[g] > 0 && c < s.MA50[g]) p.flag = true;
  }
  return null;
}
function lastClose(s, g){ for (let k = g; k >= 0; k--) if (s.C[k] > 0) return s.C[k]; return NaN; }
function netRet(entry, exit){ return exit * (1 - SELL_COST) / (entry * (1 + BUY_COST)) - 1; }

/* ---------- ① 신호 이후 수익률 (신호가 새로 켜진 날) ---------- */
const uniAvg = {};
HORIZONS.forEach(function (h) {
  uniAvg[h] = nanArr(G);
  for (let g = gFirst; g + h < G; g++){
    const r = [];
    stocks.forEach(function (s) { if (s.LIQ[g] && s.O[g + 1] > 0 && s.C[g + h] > 0) r.push(s.C[g + h] / s.O[g + 1] - 1); });
    uniAvg[h][g] = mean(r);
  }
});
function events(key, gate){
  const ev = [];
  stocks.forEach(function (s) {
    for (let g = gFirst; g < G - 1; g++)
      if (sigOn(key, s, g, gate) && !(g > gFirst && sigOn(key, s, g - 1, gate))) ev.push({ s:s, g:g });
  });
  return ev;
}
function forward(ev){
  const out = { n:ev.length };
  HORIZONS.forEach(function (h) {
    const r = [], x = [];
    ev.forEach(function (e) {
      const s = e.s, g = e.g;
      if (g + h < G && s.O[g + 1] > 0 && s.C[g + h] > 0){ const v = s.C[g + h] / s.O[g + 1] - 1; r.push(v); x.push(v - uniAvg[h][g]); }
    });
    out['h' + h] = { n:r.length, mean:mean(r), median:median(r), win:r.filter(function (v) { return v > 0; }).length / r.length, excess:mean(x), excessSe:sd(x) / Math.sqrt(x.length) };
  });
  return out;
}

/* ---------- ② 거래 단위 (신호마다 독립된 1회 매매, 자금 제약 없음) ---------- */
function tradeLevel(key, exitType, gate){
  const ev = events(key, gate), trades = [];
  ev.forEach(function (e) {
    if (e.g + 1 >= G) return;
    const p = openPos(e.s, e.g + 1, exitType);
    if (!p) return;
    let out = null, g = p.entryG;
    for (; g < G && !out; g++) out = stepDay(p, g);
    g--;
    if (!out) out = { price:lastClose(p.s, G - 1), reason:'기간 종료' };
    trades.push({ code:p.s.code, name:p.s.name, market:p.s.market, ret:netRet(p.entry, out.price), days:g - p.entryG + 1, reason:out.reason,
      signal:CAL[e.g], year:Math.floor(CAL[e.g] / 10000), buy:CAL[p.entryG], sell:CAL[g], entry:p.entry, exit:out.price, stop0:p.exitType === 'app' ? p.entry - APP_EXIT.stopK * p.s.ATR[e.g] : p.entry * (1 - p.risk) });
  });
  if (SAMPLE === key + '|' + exitType && gate){
    const step = Math.max(1, Math.floor(trades.length / 6));
    console.log('\n[표본 거래] ' + SAMPLE);
    for (let k = 0; k < trades.length; k += step) console.log('  ' + JSON.stringify(trades[k]));
  }
  return summarizeTrades(trades);
}
function summarizeTrades(trades){
  const r = trades.map(function (t) { return t.ret; }), win = r.filter(function (v) { return v > 0; }), loss = r.filter(function (v) { return v <= 0; });
  const reasons = {};
  trades.forEach(function (t) { reasons[t.reason] = (reasons[t.reason] || 0) + 1; });
  const gw = win.reduce(function (a, v) { return a + v; }, 0), gl = -loss.reduce(function (a, v) { return a + v; }, 0);
  return { n:r.length, mean:mean(r), se:sd(r) / Math.sqrt(r.length), median:median(r), win:win.length / r.length, avgWin:mean(win), avgLoss:mean(loss),
    pf:gl > 0 ? gw / gl : null, days:mean(trades.map(function (t) { return t.days; })), kospi:trades.filter(function (t) { return t.market === 'KOSPI'; }).length / trades.length, reasons:reasons,
    years:byYear(trades) };
}
/** 신호가 난 해별 거래 성적 — 국면에 따라 얼마나 달라지는가 */
function byYear(trades){
  const out = {};
  trades.forEach(function (t) { if (t.year) (out[t.year] = out[t.year] || []).push(t.ret); });
  Object.keys(out).forEach(function (y) {
    const r = out[y];
    out[y] = { n:r.length, mean:mean(r), win:r.filter(function (v) { return v > 0; }).length / r.length };
  });
  return out;
}

/* ---------- ③ 포트폴리오 (최대 SLOTS 종목, 같은 비중) ----------
   order 'rank'  규칙의 순위(앱 = 점수, SEPA = RS)가 높은 순
         'value' 20일 평균 거래대금이 큰 순 (대형주 우선)
         함수    무작위 — 난수 함수를 받아 후보를 섞는다 (순위 규칙의 우연을 걷어내기 위한 반복 실험) */
const candCache = {};
function candidates(key, gate){
  const id = key + '|' + gate;
  if (!candCache[id]){
    candCache[id] = [];
    for (let g = 0; g < G; g++){
      const list = [];
      if (g >= gFirst) stocks.forEach(function (s, k) { if (sigOn(key, s, g, gate)) list.push(k); });
      candCache[id].push(list);
    }
  }
  return candCache[id];
}
function rng(seed){ let x = seed >>> 0 || 1; return function () { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return x / 4294967296; }; }
function portfolio(key, exitType, gate, order){
  order = order || 'rank';
  let cash = 1, eqPrev = 1;
  const pos = [], curve = [], trades = [], cool = new Map(), invested = [], cand = candidates(key, gate);
  const g0 = gFirst + 1;
  for (let g = g0; g < G; g++){
    for (let k = pos.length - 1; k >= 0; k--){
      const p = pos[k];
      if (p.entryG === g) continue;
      const out = stepDay(p, g);
      if (out){ close(p, k, out, g); }
    }
    const held = new Set(pos.map(function (p) { return p.s.code; }));
    let cands = cand[g - 1].map(function (k) { return stocks[k]; }).filter(function (s) { return !held.has(s.code) && !(cool.get(s.code) > g) && s.O[g] > 0; });
    if (typeof order === 'function'){
      for (let k = cands.length - 1; k > 0; k--){ const j = Math.floor(order() * (k + 1)), t = cands[k]; cands[k] = cands[j]; cands[j] = t; }
    } else if (order === 'value') cands.sort(function (a, b) { return b.VAL[g - 1] - a.VAL[g - 1]; });
    else cands.sort(function (a, b) { return STRATS[key].rank(b, g - 1) - STRATS[key].rank(a, g - 1) || b.VAL[g - 1] - a.VAL[g - 1]; });
    for (let k = 0; k < cands.length && pos.length < SLOTS; k++){
      const alloc = Math.min(cash, eqPrev / SLOTS);
      if (alloc < eqPrev / SLOTS * 0.5) break;
      const p = openPos(cands[k], g, exitType);
      if (!p) continue;
      p.shares = alloc * (1 - BUY_COST) / p.entry; p.cost = alloc;
      cash -= alloc;
      const out = stepDay(p, g);
      if (out){ cash += p.shares * out.price * (1 - SELL_COST); trades.push({ ret:netRet(p.entry, out.price), days:1, reason:out.reason, market:p.s.market }); cool.set(p.s.code, g + COOLDOWN); }
      else pos.push(p);
    }
    let mv = 0;
    pos.forEach(function (p) { mv += p.shares * lastClose(p.s, g); });
    const eq = cash + mv;
    curve.push({ g:g, eq:eq }); invested.push(mv / eq); eqPrev = eq;
  }
  for (let k = pos.length - 1; k >= 0; k--) close(pos[k], k, { price:lastClose(pos[k].s, G - 1), reason:'기간 종료' }, G - 1);
  function close(p, k, out, g){
    cash += p.shares * out.price * (1 - SELL_COST);
    trades.push({ ret:netRet(p.entry, out.price), days:g - p.entryG + 1, reason:out.reason, market:p.s.market });
    cool.set(p.s.code, g + COOLDOWN);
    pos.splice(k, 1);
  }
  return Object.assign(curveStats(curve), { exposure:mean(invested), trades:summarizeTrades(trades), monthly:monthly(curve) });
}
function curveStats(curve){
  const eq = curve.map(function (x) { return x.eq; }), d = [];
  for (let k = 1; k < eq.length; k++) d.push(eq[k] / eq[k - 1] - 1);
  d.unshift(eq[0] - 1);
  let peak = 1, mdd = 0;
  eq.forEach(function (v) { peak = Math.max(peak, v); mdd = Math.min(mdd, v / peak - 1); });
  const total = eq[eq.length - 1] - 1, years = eq.length / 252;
  return { days:eq.length, total:total, cagr:Math.pow(1 + total, 1 / years) - 1, mdd:mdd, vol:sd(d) * Math.sqrt(252), sharpe:mean(d) / sd(d) * Math.sqrt(252) };
}
function monthly(curve){
  const out = {}; let prev = 1, cur = null;
  curve.forEach(function (x) {
    const m = Math.floor(CAL[x.g] / 100);
    if (cur !== null && m !== cur){ out[cur] = out[cur]; prev = out[cur].end; }
    if (m !== cur){ cur = m; out[m] = { start:prev }; }
    out[m].end = x.eq;
  });
  const r = {};
  Object.keys(out).forEach(function (m) { r[m] = out[m].end / out[m].start - 1; });
  return r;
}

/* ---------- 비교 기준 ---------- */
function benchProxy(m){
  const px = proxy[m], g0 = gFirst + 1, curve = [];
  const base = px.O[g0];
  for (let g = g0; g < G; g++) curve.push({ g:g, eq:px.C[g] / base });
  return Object.assign(curveStats(curve), { monthly:monthly(curve) });
}
function benchEqual(){
  const g0 = gFirst + 1, curve = []; let eq = 1;
  for (let g = g0; g < G; g++){
    const r = [];
    stocks.forEach(function (s) {
      if (!s.LIQ[g - 1]) return;
      if (g === g0){ if (s.O[g] > 0 && s.C[g] > 0) r.push(s.C[g] / s.O[g] - 1); }
      else if (s.C[g] > 0 && s.C[g - 1] > 0) r.push(s.C[g] / s.C[g - 1] - 1);
    });
    eq *= 1 + (r.length ? mean(r) : 0);
    curve.push({ g:g, eq:eq });
  }
  return Object.assign(curveStats(curve), { monthly:monthly(curve) });
}

/* ---------- 겹침: 같은 종목·같은 날 두 규칙이 함께 켜지는 비율 ---------- */
function overlap(){
  let b65 = 0, tt = 0, both = 0, bo = 0, boB = 0, days = 0;
  for (let g = gFirst; g < G; g++){
    days++;
    stocks.forEach(function (s) {
      const x = sigOn('B65', s, g, false), y = sigOn('TT', s, g, false), z = sigOn('BO', s, g, false);
      if (x) b65++; if (y) tt++; if (x && y) both++; if (z){ bo++; if (x) boB++; }
    });
  }
  return { b65PerDay:b65 / days, ttPerDay:tt / days, ttInB65:both / b65, b65InTT:both / tt, boPerDay:bo / days, b65InBO:boB / bo };
}

/* ---------- 변동성 참고: 유동성 통과 종목의 ATR / 가격 ---------- */
function atrShare(){
  const v = [];
  stocks.forEach(function (s) { for (let g = gFirst; g < G; g++) if (s.LIQ[g] && s.ATR[g] > 0 && s.C[g] > 0) v.push(s.ATR[g] / s.C[g]); });
  return { median:pctile(v, 0.5), p25:pctile(v, 0.25), p75:pctile(v, 0.75) };
}
function pctile(a, q){ const b = Float64Array.from(a).sort(); const k = (b.length - 1) * q, lo = Math.floor(k), hi = Math.ceil(k); return b[lo] + (b[hi] - b[lo]) * (k - lo); }
function monteCarlo(key, exitType, gate, eqTotal, k200Total){
  const tot = [], mdd = [], sh = [];
  for (let r = 0; r < MC; r++){
    const p = portfolio(key, exitType, gate, rng(1000 + r * 7919));
    tot.push(p.total); mdd.push(p.mdd); sh.push(p.sharpe);
  }
  return { runs:MC, p10:pctile(tot, 0.1), p50:pctile(tot, 0.5), p90:pctile(tot, 0.9), mean:mean(tot), mddP50:pctile(mdd, 0.5), mddP10:pctile(mdd, 0.1), sharpeP50:pctile(sh, 0.5),
    beatEqual:tot.filter(function (v) { return v > eqTotal; }).length / MC, beatK200:tot.filter(function (v) { return v > k200Total; }).length / MC, positive:tot.filter(function (v) { return v > 0; }).length / MC };
}

/* ---------- 실행 ---------- */
const result = {
  meta:{ from:CAL[gFirst], to:CAL[G - 1], days:G - gFirst, stocks:stocks.length, skippedShort:skippedShort, minValue:MIN_VALUE, slots:SLOTS, buyCost:BUY_COST, sellCost:SELL_COST, mc:MC,
    market:US ? 'us' : 'kr', blockedShare:{ A:mean(Array.from(proxy.A.blocked.slice(gFirst))), B:mean(Array.from(proxy.B.blocked.slice(gFirst))) }, atr:atrShare() },
  overlap:overlap(), forward:{}, trade:{}, portfolio:{}, byValue:{}, mc:{}, bench:{ idxA:benchProxy('A'), idxB:benchProxy('B'), equal:benchEqual() }
};
Object.keys(STRATS).forEach(function (k) { result.forward[k] = forward(events(k, true)); });
const COMBOS = [
  ['B65', 'app', true], ['B80', 'app', true], ['A18', 'app', true], ['TT', 'sepa', true], ['BO', 'sepa', true], ['TT', 'sepa10', true], ['BO', 'sepa10', true],
  ['B65', 'sepa', true], ['TT', 'app', true], ['BO', 'app', true],
  ['B65', 'app', false], ['TT', 'sepa', false], ['BO', 'sepa', false]
];
COMBOS.forEach(function (c) {
  const id = c[0] + '|' + c[1] + '|' + (c[2] ? 'gate' : 'nogate');
  result.trade[id] = tradeLevel(c[0], c[1], c[2]);
  result.portfolio[id] = portfolio(c[0], c[1], c[2], 'rank');
  result.byValue[id] = portfolio(c[0], c[1], c[2], 'value');
  if (MC > 0) result.mc[id] = monteCarlo(c[0], c[1], c[2], result.bench.equal.total, result.bench.idxA.total);
  process.stderr.write('  ' + id + ' 완료 · ' + Math.round((Date.now() - started) / 1000) + '초\n');
});
result.meta.seconds = Math.round((Date.now() - started) / 1000);

/* ---------- 출력 ---------- */
function pc(v, d){ return isFinite(v) ? (v * 100).toFixed(d == null ? 1 : d) + '%' : '—'; }
const EXIT_NAME = { app:'앱 청산', sepa:'SEPA 청산 7%', sepa10:'SEPA 청산 10%' };
function nm(id){ const c = id.split('|'); return STRATS[c[0]].label + ' / ' + EXIT_NAME[c[1]] + (c[2] === 'gate' ? '' : ' / 필터 없음'); }
function pline(p){ return pc(p.total) + ' ' + pc(p.cagr) + ' ' + pc(p.mdd) + ' ' + pc(p.vol) + ' ' + p.sharpe.toFixed(2); }
const R = result;
console.log('\n기간 ' + R.meta.from + ' ~ ' + R.meta.to + ' (' + R.meta.days + '거래일) · 주식 ' + R.meta.stocks + '종목 · 이력 부족 제외 ' + R.meta.skippedShort +
  ' · 시장필터로 막힌 날 ' + PROXY_NAME.A + ' ' + pc(R.meta.blockedShare.A) + ' · ' + PROXY_NAME.B + ' ' + pc(R.meta.blockedShare.B) +
  ' · ATR/가격 중앙 ' + pc(R.meta.atr.median, 2) + ' (사분위 ' + pc(R.meta.atr.p25, 2) + '~' + pc(R.meta.atr.p75, 2) + ')');
console.log('\n[겹침] 하루 평균 B65 ' + R.overlap.b65PerDay.toFixed(1) + '종목 · TT ' + R.overlap.ttPerDay.toFixed(1) + '종목 · BO ' + R.overlap.boPerDay.toFixed(2) +
  ' | TT 중 B65 ' + pc(R.overlap.ttInB65) + ' · B65 중 TT ' + pc(R.overlap.b65InTT) + ' · BO 중 B65 ' + pc(R.overlap.b65InBO));
console.log('\n[신호 이후 수익률] 신호 n · 20일 평균/중앙/상승비율/초과(±SE) · 60일 평균/초과');
Object.keys(R.forward).forEach(function (k) {
  const f = R.forward[k], a = f.h20, b = f.h60;
  console.log('  ' + STRATS[k].label.padEnd(20) + String(f.n).padStart(6) + ' | ' + pc(a.mean) + ' ' + pc(a.median) + ' ' + pc(a.win, 0) + ' ' + pc(a.excess) + '±' + pc(a.excessSe) +
    ' | ' + pc(b.mean) + ' ' + pc(b.excess) + '±' + pc(b.excessSe));
});
console.log('\n[거래 단위] n · 평균(±SE) · 중앙 · 승률 · 평균익/평균손 · PF · 보유일 · ' + (US ? '(지수 구분 없음)' : 'KOSPI 비중'));
Object.keys(R.trade).forEach(function (id) {
  const t = R.trade[id];
  console.log('  ' + nm(id).padEnd(40) + String(t.n).padStart(6) + ' | ' + pc(t.mean, 2) + '±' + pc(t.se, 2) + ' ' + pc(t.median, 2) + ' ' + pc(t.win, 0) + ' ' + pc(t.avgWin) + '/' + pc(t.avgLoss) +
    ' ' + (t.pf ? t.pf.toFixed(2) : '—') + ' ' + t.days.toFixed(1) + '일 ' + pc(t.kospi, 0) + ' ' + JSON.stringify(t.reasons));
});
console.log('\n[신호 해별 거래 평균 (승률)] — 주요 조합');
['B65|app|gate', 'B80|app|gate', 'TT|sepa|gate', 'TT|sepa10|gate', 'BO|sepa10|gate', 'BO|app|gate'].forEach(function (id) {
  const y = R.trade[id] && R.trade[id].years; if (!y) return;
  console.log('  ' + nm(id).padEnd(40) + Object.keys(y).sort().map(function (k) { return k + ' ' + pc(y[k].mean, 2) + '(' + pc(y[k].win, 0) + ', ' + y[k].n + ')'; }).join(' · '));
});
console.log('\n[포트폴리오 ' + SLOTS + '종목] 순위순 | 거래대금순 — 총수익 · 연환산 · MDD · 변동성 · 샤프');
Object.keys(R.portfolio).forEach(function (id) { console.log('  ' + nm(id).padEnd(40) + pline(R.portfolio[id]) + ' | ' + pline(R.byValue[id])); });
['idxA', 'idxB', 'equal'].forEach(function (k) {
  console.log('  ' + ({ idxA:PROXY_NAME.A + ' 보유', idxB:PROXY_NAME.B + ' 보유', equal:'유동성 통과 종목 동일가중' })[k].padEnd(40) + pline(R.bench[k]));
});
if (MC > 0){
  console.log('\n[무작위 선택 ' + MC + '회] 총수익 10%·50%·90% 분위 · MDD 중앙(나쁜 10%) · 샤프 중앙 · 플러스 비율 · 동일가중 초과 비율 · ' + PROXY_NAME.A + ' 초과 비율');
  Object.keys(R.mc).forEach(function (id) {
    const m = R.mc[id];
    console.log('  ' + nm(id).padEnd(40) + pc(m.p10) + ' ' + pc(m.p50) + ' ' + pc(m.p90) + ' | ' + pc(m.mddP50) + '(' + pc(m.mddP10) + ') ' + m.sharpeP50.toFixed(2) + ' | ' + pc(m.positive, 0) + ' ' + pc(m.beatEqual, 0) + ' ' + pc(m.beatK200, 0));
  });
}
console.log('\n(' + R.meta.seconds + '초)');
if (JSON_OUT) fs.writeFileSync(JSON_OUT, JSON.stringify(R, null, 1));
