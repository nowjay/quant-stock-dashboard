#!/usr/bin/env node
/* =============================================================
   build_screen.js — 스크리너용 전 종목 기술 점수 사전 계산 (배포 때 build_krx.py 다음에 실행)

   node tools/build_screen.js                 assets/data/krx/ → krx/screen.json, assets/data/us/ → us/screen.json (있는 쪽만)
   node tools/build_screen.js --dir <폴더>     다른 국내(krx) 폴더만 (검증용)
   node tools/build_screen.js --us-dir <폴더>  다른 미국(us) 폴더만 (검증용) — 미국 일봉은 tools/build_us_daily.py 가 만든다

   왜 미리 계산하나
     브라우저 스크리너가 전 종목을 평가하려면 종목마다 일봉 파일(약 20KB)을 받아야 한다 — 주식 · ETF 약 3,900개,
     압축해도 수십 MB · 수천 건의 요청이라 시가총액 상위 150종목(ETF 40)으로 대상을 줄여 왔다.
     계산 자체는 빠르다(종목당 약 2ms). 그래서 배포할 때 전 종목을 한 번 계산해 결과만 작은 파일 하나로 내려보낸다.

   계산 방법
     · 브라우저와 똑같은 assets/core 코드를 vm 으로 불러 그대로 실행한다 — 채점 로직이 한 곳에만 있다
     · 스크리너(signal.js evaluate)와 같은 순서: 데이터 품질(low 면 점수 없음) → Analysis.core → Signal.tech → Targets.build
     · 시장(소속 지수) 급락 상한은 저장하지 않는다. 원점수(raw)만 저장하고, 상한은 브라우저가 '지금' 지수로 적용한다
   SEPA (assets/core/sepa.js)
     · 주식만 — 먼저 전 종목 RS 원점수(63 · 126 · 189 · 252거래일 수익률 가중)로 1~99% 분위표(rsq)를 만들고,
       종목마다 Trend Template · 베이스 · 돌파를 판정해 요약(sp)을 저장한다. 브라우저는 이 분위표로 직접 계산한 종목의 RS 도 매긴다
   결과 (krx/screen.json)
     { updated, basDt, count, skipped, rsq:[99개] | null, rsN:분위표 표본 수,
       items:{ 코드:{ s:스크리너 원점수, ta:일봉 기술적 분석 원점수, t:마지막 봉 시각, q:'high'|'mid', g:목표가 상승여력(%), tg:[좋은 태그],
                      sp:{ k:SEPA 판정, n:TT 충족 수, r:RS, pv:피봇, d:피봇 대비(%), b:돌파 후 거래일 } } } }
   배포 시 market_close.py 가 점수와 마감일을 검증한다
   ============================================================= */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');

const ROOT = path.join(__dirname, '..');
const CORE = ['market-data', 'indicators', 'candles', 'scoring', 'position', 'patterns', 'targets', 'analysis', 'backtest', 'signal', 'sepa'];
const MAX_TAGS = 4;

/** assets/core 를 브라우저와 같은 모습(window.QT)으로 불러온다 */
function loadCore(root){
  const win = { QT:{} };
  const ctx = vm.createContext({ window:win, console:console, Intl:Intl, Date:Date, Math:Math, isFinite:isFinite,
    fetch:function () { return Promise.reject(new Error('fetch 없음')); } });
  CORE.forEach(function (m) {
    vm.runInContext(fs.readFileSync(path.join(root, 'assets/core', m + '.js'), 'utf8'), ctx, { filename:m + '.js' });
  });
  return win.QT;
}

function toBars(rows){ return rows.map(function (r) { return { t:r[0], o:r[1], h:r[2], l:r[3], c:r[4], v:r[5] }; }); }
function r2(v){ return Math.round(v * 100) / 100; }

/**
 * 한 종목 — signal.js evaluate() 의 기술 점수 부분과 같은 계산
 * @returns 저장할 행 또는 null (일봉 60개 미만 · 품질 low)
 */
function scoreOne(QT, st, rows, rsq){
  if (!Array.isArray(rows) || rows.length < 60) return null;
  const bars = toBars(rows);
  /* '일봉이 5일 이상 지연' 판정은 여기서 하지 않는다 — 연휴 뒤 배포 시점과 보는 시점이 다르므로,
     브라우저가 보는 순간의 시각과 마지막 봉 시각(t)으로 같은 기준을 적용한다 (signal.js preTech) */
  const ql = QT.Analysis.quality(bars, { real:true, stock:st.type !== 'index' });
  if (ql.level === 'low') return null;
  const core = QT.Analysis.core(bars, st.cur, {});
  const t = QT.Signal.tech(bars, core.ind, null, { open:false });
  if (!t) return null;
  const T = QT.Targets && QT.Targets.build(bars, core, st);
  // Store the daily chart score separately from the 0–100 screener grade.
  const row = { s:t.raw, ta:core.ownScore, buy:core.buy, signals:core.rows.length,
    close:core.price, change:r2((core.price/core.prevClose-1)*100), t:bars[bars.length - 1].t, q:ql.level };
  if (T && T.mid && T.mid.base && isFinite(T.mid.base.pct)) row.g = r2(T.mid.base.pct);
  const tg = t.tags.filter(function (x) { return x.tone === 'good'; }).slice(0, MAX_TAGS).map(function (x) { return x.text; });
  if (tg.length) row.tg = tg;
  if (st.type === 'stock' && QT.Sepa){
    const sp = QT.Sepa.toRow(QT.Sepa.analyze(bars, { rsq:rsq }));
    if (sp) row.sp = sp;
  }
  return row;
}

function build(dir, now, cur){
  const quotes = JSON.parse(fs.readFileSync(path.join(dir, 'quotes.json'), 'utf8'));
  const QT = loadCore(ROOT);
  const items = {}, files = {};
  let skipped = 0, failed = 0;
  function rowsOf(code){
    if (!(code in files)){
      try { files[code] = JSON.parse(fs.readFileSync(path.join(dir, 'd', code + '.json'), 'utf8')); } catch (e) { files[code] = null; }
    }
    return files[code];
  }
  /* SEPA 상대강도 분위표 — 주식 전 종목의 RS 원점수 */
  // Keep stale candles in the chart archive, out of scores and RS percentiles.
  const current = it => !it.dt || it.dt === quotes.basDt;
  const raws = [];
  Object.keys(quotes.items).forEach(function (code) {
    if (!current(quotes.items[code]) || quotes.items[code].t !== 'stock') return;
    const rows = rowsOf(code);
    if (Array.isArray(rows)){ const r = QT.Sepa.rsRaw(rows.map(function (x) { return x[4]; })); if (r != null) raws.push(r); }
  });
  const rsq = QT.Sepa.quantiles(raws);
  Object.keys(quotes.items).sort().forEach(function (code) {
    const it = quotes.items[code];
    if (!current(it)){ skipped++; return; }
    const st = { code:code, name:it.n, market:it.m, type:it.t, cur:cur || 'KRW' };
    const rows = rowsOf(code);
    delete files[code];
    if (!rows){ skipped++; return; }
    try {
      const row = scoreOne(QT, st, rows, rsq);
      if (row) items[code] = row; else skipped++;
    } catch (e) {
      failed++;
      if (failed <= 5) console.log('::warning::' + code + ' 점수 계산 실패 — ' + e.message);
    }
  });
  return { updated:new Date(now).toISOString(), basDt:quotes.basDt, count:Object.keys(items).length, skipped:skipped, failed:failed, rsq:rsq, rsN:raws.length, items:items };
}

/** 한 시장 — quotes.json 이 없으면 건너뛰고(0), 계산 결과가 비면 실패(1) */
function runOne(job){
  const dir = job.dir, rel = path.relative(ROOT, dir) || dir;
  if (!fs.existsSync(path.join(dir, 'quotes.json'))){
    console.log('::warning::' + rel + '/quotes.json 이 없어 ' + job.name + ' 스크리너 사전 계산을 건너뜁니다' + (job.cur === 'KRW' ? ' (스크리너는 시가총액 상위만 평가)' : ''));
    return 0;
  }
  const t0 = Date.now();
  const out = build(dir, Date.now(), job.cur);
  const total = out.count + out.skipped + out.failed;
  if (!out.count){
    console.log('::error::' + job.name + ' 스크리너 사전 계산 결과가 비었습니다 (' + total + '종목 중 0)');
    return 1;
  }
  const file = path.join(dir, 'screen.json');
  fs.writeFileSync(file + '.tmp', JSON.stringify(out));
  fs.renameSync(file + '.tmp', file);
  const sepaN = Object.keys(out.items).filter(function (c) { return out.items[c].sp && /^(buy|setup|watch|extended|failed)$/.test(out.items[c].sp.k); }).length;
  console.log(job.name + ' 스크리너 사전 계산: 기준일 ' + out.basDt + ' · ' + out.count + '종목 (제외 ' + out.skipped + ' · 실패 ' + out.failed + ') · SEPA TT 통과 ' + sepaN + ' (RS 표본 ' + out.rsN + ') · ' +
    Math.round(fs.statSync(file).size / 1024) + 'KB · ' + ((Date.now() - t0) / 1000).toFixed(1) + '초');
  if (out.failed) console.log('::warning::' + job.name + ' ' + out.failed + '종목은 계산 중 오류가 나 스크리너에서 빠졌습니다');
  return 0;
}

function main(){
  const args = process.argv.slice(2), di = args.indexOf('--dir'), ui = args.indexOf('--us-dir');
  const jobs = [];
  if (di >= 0) jobs.push({ dir:path.resolve(args[di + 1]), cur:'KRW', name:'국내' });
  if (ui >= 0) jobs.push({ dir:path.resolve(args[ui + 1]), cur:'USD', name:'미국' });
  if (!jobs.length) jobs.push({ dir:path.join(ROOT, 'assets/data/krx'), cur:'KRW', name:'국내' }, { dir:path.join(ROOT, 'assets/data/us'), cur:'USD', name:'미국' });
  return jobs.reduce(function (code, job) { return Math.max(code, runOne(job)); }, 0);
}

module.exports = { loadCore:loadCore, scoreOne:scoreOne, build:build };
if (require.main === module) process.exitCode = main();
