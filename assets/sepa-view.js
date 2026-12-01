/* =============================================================
   sepa-view.js — 분석 패널의 'SEPA' 탭 (마크 미너비니 방식 판정)
     · 판정 · Trend Template 8개 · 매수 시점(피봇 · 베이스) · 손절 기준 · 실적 조건(참고) · 시장 상황
     · 계산은 core/sepa.js — 마감 일봉 기준이라 장중 가격으로 바뀌지 않는다 (시장 · 시세 상태만 실시간)
     · 국내 주식의 RS 는 배포 때 전 종목으로 만든 분위표(krx/screen.json)를 이 탭을 열 때 받아 매긴다
   ============================================================= */
window.QT = window.QT || {};
(function (QT) {
  'use strict';
  const M = QT.Market, S = QT.Signal, F = QT.Fund, SP = QT.Sepa;
  const $ = function (s, r) { return (r || document).querySelector(s); };
  const view = { visible:false, st:null, a:null, code:null, last:0 };
  let ctx = { tip:function () { return ''; }, openPanel:null };

  /* 과거 검증 요약 (SEPA_비교_백테스트.md · tools/backtest_sepa.js) — 종목 시장에 맞춰 보여 준다 */
  const VALID = {
    kr:'국내 일봉 약 11개월(2025-10 ~ 2026-09) 검증에서 Trend Template 통과 종목은 이후 60거래일 동안 시장 평균보다 +5.0%p 더 올랐지만, 거래 승률은 16~19%였고 같은 기간 지수 보유를 이기지 못했습니다.',
    us:'미국 S&P500 · NASDAQ-100 약 4년(2022-11 ~ 2026-11) 검증에서 Trend Template 통과 종목의 60거래일 초과수익은 +0.5%p로 작았고, SEPA 청산 기준 거래당 평균 +1.1% · 승률 29% · 손익비 1.40이었습니다. 돌파 진입 근사는 성과를 더하지 못했고, 현재 지수 구성 종목만 쓴 검증이라 생존 편향이 있습니다.'
  };
  function fin(v){ return v != null && isFinite(v); }
  function icons(){ if (window.lucide && window.lucide.createIcons) window.lucide.createIcons(); }
  function price(v, cur){ return !fin(v) ? '—' : cur === 'USD' ? '$' + v.toFixed(2) : Math.round(v).toLocaleString('ko-KR') + '원'; }
  function pct1(v){ return !fin(v) ? '—' : (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(1) + '%'; }
  function esc(s){ return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;' }[c]; }); }
  function mark(ok){ return ok === true ? '<i data-lucide="check" class="sp-ok"></i>' : ok === false ? '<i data-lucide="x" class="sp-no"></i>' : '<i data-lucide="minus" class="sp-na"></i>'; }
  function badge(v){ return '<span class="sp-badge ' + v.tone + '">' + v.label + '</span>'; }

  /* ---------------- 계산 ---------------- */
  function compute(st, a){
    if (!a || !a.daily) return { empty:'시세 데이터가 없어 SEPA를 판정할 수 없습니다.' };
    if (st.type === 'etf' || st.type === 'index') return { empty:'SEPA는 실적이 늘고 주가가 강한 <b>개별 종목</b>을 고르는 방법이라 ETF · 지수는 판정하지 않습니다.' };
    if (!M.isReal(st.code)) return { empty:'실제 일봉이 없어 판정하지 않습니다. 차트의 과거 경로는 표시용 시뮬레이션입니다.' };
    if (a.quality && a.quality.level === 'low') return { empty:'일봉 데이터를 믿기 어려워 판정을 보류합니다.<br><span class="muted">' + esc(a.quality.notes && a.quality.notes[0] ? a.quality.notes[0].text : '') + '</span>' };
    const daily = M.daily(st.code), bars = a.daily.open ? daily.slice(0, -1) : daily;
    const rq = M.screenRsq ? M.screenRsq(st.cur) : null, mk = QT.Markets && QT.Markets.benchmark ? QT.Markets.benchmark(st) : null;
    const r = SP.analyze(bars, rq ? { rsq:rq.q, rsBasDt:rq.basDt } : { bench:mk && mk.h });
    const snap = M.lightQuote(st.code), fa = F && snap && snap.price ? F.analyze(st.code, snap.price) : null;
    return { r:r, rq:rq, mk:mk, earn:fa ? SP.earnings(fa.f, fa.v && fa.v.roe) : (F && F.raw(st.code) ? SP.earnings(F.raw(st.code), null) : null),
      entry:S.entry(st, daily, a.daily.market), market:a.daily.market };
  }

  /* ---------------- 카드 ---------------- */
  function heroCard(st, a, c){
    const r = c.r, tip = ctx.tip;
    if (r.key === 'na'){
      return '<div class="card-hd"><i data-lucide="mountain"></i><h2>SEPA 판정</h2><span class="sub">마크 미너비니 방식' + tip('sepa') + '</span></div>' +
        '<div class="sp-hero">' + badge(r.verdict) + '<p>52주 고저 · 1년 상대강도를 계산하려면 마감 일봉이 <b>' + r.need + '개</b> 필요합니다 (지금 ' + r.n + '개).</p></div>';
    }
    const why = {
      buy:(r.breakout && r.breakout.ago ? r.breakout.ago + '거래일 전' : '오늘') + ' 거래량 ' + (r.breakout ? r.breakout.volX.toFixed(1) : '—') + '배로 피봇(<b>' + price(r.breakout && r.breakout.pivot, st.cur) + '</b>)을 넘어 마감했고, 지금 가격이 매수 구간(피봇 ~ +5%) 안입니다.' +
        (r.breakout && r.breakout.dipped ? ' <b>다만 돌파 뒤 피봇 아래로 마감한 날이 있었습니다</b> — 새 돌파 없이 다시 올라온 회복 구간이라, 처음 돌파 때와 같은 신호로 보기 어렵습니다(별도 검증 전).' : ''),
      extended:'피봇(<b>' + price(r.pivot, st.cur) + '</b>)보다 ' + pct1(r.dist) + ' 올라 매수 구간(+5%)을 지났습니다. 따라 사지 않고 다음 베이스를 기다리는 구간입니다.',
      failed:'돌파 뒤 다시 피봇(<b>' + price(r.pivot, st.cur) + '</b>) 아래로 내려왔습니다. 돌파 실패는 경고 신호로 봅니다.',
      setup:'추세 조건을 모두 갖췄고 베이스가 얕고 좁습니다. 현재가보다 ' + pct1(-r.dist).replace('+', '') + ' 위에 있는 피봇(<b>' + price(r.pivot, st.cur) + '</b>)을 거래량을 동반해 넘으면 매수 시점입니다.',
      watch:'추세 조건은 모두 갖췄지만 베이스가 아직 넓습니다 (깊이 ' + (r.base.depth * 100).toFixed(0) + '% · 10일 변동폭 ' + (r.base.tight * 100).toFixed(0) + '%). 변동이 줄어들기를 기다립니다.',
      rs:'추세 조건 1~7번은 충족했지만 상대강도를 비교할 자료가 없습니다.',
      avoid:'Trend Template ' + r.count + ' / 8 — 빠진 조건: ' + r.tt.filter(function (x) { return x.ok !== true; }).map(function (x) { return x.label; }).join(', ') + '.'
    }[r.key];
    const rsChip = !r.rs ? '<span class="sp-chip">RS —</span>'
      : r.rs.basis === 'universe' ? '<span class="sp-chip' + (r.rs.ok ? ' on' : '') + '">RS <b class="num">' + r.rs.v + '</b></span>'
      : '<span class="sp-chip' + (r.rs.ok ? ' on' : '') + '">지수 대비 <b class="num">' + pct1(r.rs.gap) + 'p</b></span>';
    const hold = !c.entry.allowed && (r.key === 'buy' || r.key === 'setup')
      ? '<div class="sp-hold"><i data-lucide="octagon-pause"></i><span><b>신규 매수 보류</b> · ' + c.entry.reasons.join(' · ') + '</span></div>' : '';
    const app = a.daily && a.quality.level !== 'low' ? '<div class="sp-app">기본 분석 의견 <b>' + esc(a.daily.verdict) + '</b> <span class="num">(' + (a.daily.score > 0 ? '+' : a.daily.score < 0 ? '−' : '') + Math.abs(a.daily.score) + ')</span>' +
      (ctx.openPanel ? ' <button type="button" class="sp-link" data-go="analysis">AI 분석 보기</button>' : '') + '</div>' : '';
    return '<div class="card-hd"><i data-lucide="mountain"></i><h2>SEPA 판정</h2><span class="sub">마크 미너비니 방식 · 마감 일봉' + tip('sepa') + '</span></div>' +
      '<div class="sp-hero">' + badge(r.verdict) + '<p>' + why + '</p>' +
      '<div class="sp-chips"><span class="sp-chip' + (r.count === 8 ? ' on' : '') + '">Trend Template <b class="num">' + r.count + '/8</b></span>' + rsChip +
      '<span class="sp-chip' + (r.stage.n === 2 ? ' on' : '') + '">' + r.stage.label + '</span></div>' + hold + app + '</div>';
  }
  function ttCard(st, c){
    const r = c.r, rsNote = r.rs && r.rs.basis === 'universe' ? (c.rq ? c.rq.label : '전 종목') + ' ' + (c.rq && c.rq.n ? c.rq.n.toLocaleString('ko-KR') + '종목' : '') + ' 대비 · ' + (r.rs.basDt || '') + ' 기준'
      : r.rs && r.rs.basis === 'index' ? (c.mk ? c.mk.name : '소속 지수') + '와 같은 식(1년 가중 수익률)으로 비교한 근사' : '';
    return '<div class="card-hd"><i data-lucide="list-checks"></i><h2>Trend Template</h2><span class="sub">' + r.count + ' / 8 충족' + ctx.tip('tt') + '</span></div>' +
      '<div class="sp-list">' + r.tt.map(function (x, k) {
        return '<div class="spr ' + (x.ok === true ? 'on' : x.ok === false ? 'off' : 'na') + '">' + mark(x.ok) + '<span class="spr-l"><em class="num">' + (k + 1) + '</em>' + x.label + '</span><span class="spr-v num">' + esc(x.note) + '</span></div>';
      }).join('') + '</div>' +
      (rsNote ? '<p class="sp-foot">RS ' + ctx.tip('rs') + ' 63 · 126 · 189 · 252거래일 수익률을 40 · 20 · 20 · 20%로 가중 — ' + rsNote + '</p>' : '');
  }
  function entryCard(st, c){
    const r = c.r, cur = st.cur, b = r.base, bo = r.breakout;
    const rows = [
      ['피봇 (기준 고점)', price(r.pivot, cur), bo ? bo.ago + '거래일 전 돌파' : '최근 30거래일 최고가'],
      ['피봇 대비 현재가', pct1(r.dist), r.dist >= 0 ? (r.dist > 5 ? '매수 구간 지남' : '매수 구간 안') : '피봇 아래'],
      ['매수 구간', price(r.zone[0], cur) + ' ~ ' + price(r.zone[1], cur), '피봇 ~ +5%'],
      ['베이스 깊이 (30일)', (b.depth * 100).toFixed(1) + '%', b.depth <= SP.RULE.depth ? '25% 이하 ✓' : '25% 초과'],
      ['10일 변동폭', (b.tight * 100).toFixed(1) + '%', b.tight <= SP.RULE.tightMax ? '10% 이하 ✓' : '10% 초과'],
      ['거래량 (10일 / 50일 평균)', fin(b.dry) ? b.dry.toFixed(2) + '배' : '—', fin(b.dry) && b.dry < 1 ? '줄어드는 중' : '줄지 않음'],
      ['돌파 신호', bo ? '거래량 ' + bo.volX.toFixed(1) + '배' : '아직 없음', bo ? (bo.ago ? bo.ago + '거래일 전' : '오늘') : '종가 > 피봇 · 거래량 1.4배↑']
    ];
    const stopAtr = fin(r.atrPct) && r.atrPct > 0 ? SP.RULE.stop * 100 / r.atrPct : null;
    const refName = r.key === 'buy' || r.key === 'extended' || r.key === 'failed' ? '현재가' : '피봇';
    return '<div class="card-hd"><i data-lucide="crosshair"></i><h2>매수 시점 · 손절 기준</h2><span class="sub">피봇 · VCP 근사' + ctx.tip('vcp') + '</span></div>' +
      '<div class="sp-kv">' + rows.map(function (x) { return '<div><span>' + x[0] + '</span><b class="num">' + x[1] + '</b><small>' + x[2] + '</small></div>'; }).join('') + '</div>' +
      '<div class="sp-stop"><div><span>손절 −7% (' + refName + ' 기준)</span><b class="num">' + price(r.stop.s7, cur) + '</b></div>' +
      '<div><span>최대 −10%</span><b class="num">' + price(r.stop.s10, cur) + '</b></div>' +
      '<div class="trail"><span>추적 매도선 (50일선)</span><b class="num">' + price(r.ma && r.ma.m50, cur) + '</b><small>종가가 아래로 내려가면 매도</small></div></div>' +
      (fin(stopAtr) ? '<p class="sp-foot' + (stopAtr < 1.5 ? ' warn' : '') + '">하루 변동폭(ATR 14)이 주가의 ' + r.atrPct.toFixed(1) + '%라 7% 손절은 약 ' + stopAtr.toFixed(1) + ' ATR입니다.' +
        (stopAtr < 1.5 ? ' 변동성이 커서 7% 손절은 흔들림에 걸리기 쉽습니다 — 과거 검증에서는 10%가 나았습니다.' : '') + ctx.tip('sepaStop') + '</p>' : '');
  }
  function earnCard(st, c){
    const e = c.earn;
    if (!e) return '<div class="card-hd"><i data-lucide="file-bar-chart"></i><h2>실적 조건</h2><span class="sub">참고</span></div>' +
      '<div class="empty">이 종목은 재무 데이터가 수집되지 않았습니다. SEPA의 실적 조건(이익 · 매출 성장)은 직접 확인하세요.</div>';
    const ok = e.filter(function (x) { return x.ok === true; }).length, known = e.filter(function (x) { return x.ok != null; }).length;
    return '<div class="card-hd"><i data-lucide="file-bar-chart"></i><h2>실적 조건</h2><span class="sub">' + ok + ' / ' + known + ' 충족 · 판정에는 미반영' + ctx.tip('sepaEarn') + '</span></div>' +
      '<div class="sp-list">' + e.map(function (x) {
        return '<div class="spr ' + (x.ok === true ? 'on' : x.ok === false ? 'off' : 'na') + '">' + mark(x.ok) + '<span class="spr-l">' + x.label + '</span><span class="spr-v num">' + esc(x.note) + '</span></div>';
      }).join('') + '</div>';
  }
  function marketCard(st, c){
    const m = c.market, e = c.entry;
    const line = !m ? '소속 지수 정보가 없습니다' + (st.cur === 'USD' ? '' : ' — 신규 매수를 보류합니다') + '.'
      : (m.risk ? '<b class="down">급락</b> (당일 ' + pct1(m.d1) + (fin(m.d3) ? ' · 3일 ' + pct1(m.d3) : '') + ')' : m.downtrend ? '<b class="down">지속 하락</b> (20거래일 ' + pct1(m.r20) + ')' : '<b>정상</b> (당일 ' + pct1(m.d1) + (fin(m.r20) ? ' · 20거래일 ' + pct1(m.r20) : '') + ')');
    return '<div class="card-hd"><i data-lucide="landmark"></i><h2>시장 상황</h2><span class="sub">' + esc(m ? m.name : '소속 지수') + '</span></div>' +
      '<div class="sp-mkt"><p>' + line + '</p>' +
      (e.allowed ? '<p class="muted">신규 매수 제한 없음 — 미너비니는 시장이 약할 때 새로 사지 않습니다.</p>'
        : '<p><b>신규 매수 보류</b> · ' + e.reasons.join(' · ') + '</p>') + '</div>';
  }

  /* ---------------- 그리기 ---------------- */
  function render(){
    const el = $('#panel-sepa'), st = view.st, a = view.a;
    if (!el || !st) return;
    /* RS 분위표(국내 krx/screen.json · 미국 us/screen.json)를 한 번 받는다 — 오면 다시 그린다 */
    if (M.screenMeta && M.screenMeta().state === 'idle') M.loadScreen().then(function () { if (view.visible) render(); });
    const c = compute(st, a);
    if (c.empty){
      el.innerHTML = '<section class="card"><div class="card-hd"><i data-lucide="mountain"></i><h2>SEPA 판정</h2><span class="sub">마크 미너비니 방식' + ctx.tip('sepa') + '</span></div><div class="empty">' + c.empty + '</div></section>';
    } else if (c.r.key === 'na'){
      el.innerHTML = '<section class="card sp-card">' + heroCard(st, a, c) + '</section>';
    } else {
      el.innerHTML =
        '<section class="card sp-card">' + heroCard(st, a, c) + '</section>' +
        '<section class="card">' + ttCard(st, c) + '</section>' +
        '<section class="card">' + entryCard(st, c) + '</section>' +
        '<section class="card">' + earnCard(st, c) + '</section>' +
        '<section class="card">' + marketCard(st, c) + '</section>' +
        '<div class="note">SEPA(Specific Entry Point Analysis)는 마크 미너비니의 성장주 매매 방법을 단순한 규칙으로 옮긴 참고 판정입니다. ' +
        '베이스 · 돌파는 VCP를 기계적으로 근사했고, 실적 조건은 판정에 넣지 않았습니다. ' + VALID[st.cur === 'USD' ? 'us' : 'kr'] +
        ' 두 시장 모두 수익의 대부분은 −7% 손절과 50일선 이탈 청산(손실은 짧게, 이익은 길게)에서 나왔습니다. 주문을 내지 않으며 투자 판단의 책임은 이용자에게 있습니다.</div>';
    }
    view.code = st.code; view.last = Date.now();
    icons();
  }
  /** app.js 에서 분석이 갱신될 때마다 호출 — 탭이 보일 때만, 같은 종목은 3초에 한 번 */
  function update(st, a, opts){
    view.st = st; view.a = a;
    if (!view.visible) return;
    if (!(opts && opts.force) && view.code === st.code && Date.now() - view.last < 3000) return;
    render();
  }
  function setVisible(on){
    view.visible = on;
    if (on && view.st) render();
  }
  function init(c){
    ctx = Object.assign(ctx, c || {});
    const el = $('#panel-sepa');
    if (!el) return;
    el.addEventListener('click', function (e) {
      const b = e.target.closest('[data-go]');
      if (b && ctx.openPanel) ctx.openPanel(b.dataset.go);
    });
    if (F) F.onLoad(function () { if (view.visible && view.st) render(); });
  }

  QT.SepaView = { init:init, update:update, setVisible:setVisible };
})(window.QT);
