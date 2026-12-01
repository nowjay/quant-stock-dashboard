/* =============================================================
   watchboard.js — 홈 최상단 '내 관심종목 한눈에'
     · 관심종목 + 평단가를 넣은 보유 종목을 한 표로: 현재가 · 오늘 등락 · 30일 추이
     · 알고리즘 신호를 종목 화면과 같은 계산으로 함께 표시
         AI 분석 의견  = 차트 종합 의견 A (scoring.js · 일봉, 장중에는 진행 중인 봉 포함) — 신규 매수 보류 · 판단 보류 규칙도 종목 화면과 같다
         종합 매수 신호 = B 기술 50 + 재무 50 (signal.js — 한쪽만 있으면 그 점수)
         SEPA          = core/sepa.js 판정 (마감 일봉)
         내 포지션      = 평단가 기준 손절 · 익절 · 추가 매수 · 보유 (position.js, app.js posOf)
     · 위에는 매수 · 매도 신호 수와 보유 종목 경고(손절선 이탈 · 익절선 도달)를 요약
     · 홈이 보일 때만 3초마다 다시 그린다. 공공데이터 일봉이 없는 국내 종목은 받아 온 뒤 다시 계산
   ============================================================= */
window.QT = window.QT || {};
(function (QT) {
  'use strict';
  const M = QT.Market, S = QT.Signal, SC = QT.Scoring;
  const $ = function (s, r) { return (r || document).querySelector(s); };
  const GRADE_KEY = { 2:'sbuy', 1:'buy', 0:'neut', '-1':'sell', '-2':'ssell' };
  let ctx = { codes:function () { return []; }, held:function () { return {}; }, select:function () {}, openPanel:null, posOf:null, tip:function () { return ''; } };
  const cache = {};
  let last = 0, loading = false;

  function fin(v){ return v != null && isFinite(v); }
  function icons(){ if (window.lucide && window.lucide.createIcons) window.lucide.createIcons(); }
  function price(v, cur){ return !fin(v) ? '—' : cur === 'USD' ? '$' + v.toFixed(2) : Math.round(v).toLocaleString('ko-KR') + '원'; }
  function pct(v){ return !fin(v) ? '—' : (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(2) + '%'; }
  function pct1(v){ return !fin(v) ? '—' : (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(1) + '%'; }
  function cls(v){ return v > 0 ? 'up' : v < 0 ? 'down' : 'flat'; }
  function esc(s){ return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;' }[c]; }); }
  function spark(vals){
    if (!vals || vals.length < 2) return '<span class="wb-spk"></span>';
    let min = Infinity, max = -Infinity;
    vals.forEach(function (v) { if (v < min) min = v; if (v > max) max = v; });
    const w = 72, h = 26, pad = 3, span = (max - min) || 1, up = vals[vals.length - 1] >= vals[0];
    const pts = vals.map(function (v, i) { return ((i / (vals.length - 1)) * w).toFixed(1) + ',' + (h - pad - ((v - min) / span) * (h - pad * 2)).toFixed(1); }).join(' ');
    return '<svg class="wb-spk" viewBox="0 0 ' + w + ' ' + h + '" preserveAspectRatio="none" aria-hidden="true"><polyline points="' + pts + '" fill="none" stroke="' +
      (up ? 'var(--up)' : 'var(--down)') + '" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round"/></svg>';
  }

  /* ---------------- 종목 하나 계산 ---------------- */
  /** 차트 의견(A)은 비싸지 않지만 3초마다 전 종목을 다시 하지 않도록 마지막 봉 · 지수가 그대로면 이전 값을 쓴다 */
  function chartOf(st, daily){
    const real = M.isReal(st.code), live = M.liveState && M.liveState(st.code);
    if (!real || (live && live.mode === 'mock') || daily.length < 60) return { hold:true, why:!real ? '실제 일봉 없음' : daily.length < 60 ? '일봉 부족' : '모의 시세' };
    const open = M.barOpen(st.code, '1D'), mk = QT.Markets && QT.Markets.benchmark ? QT.Markets.benchmark(st) : null, b = daily[daily.length - 1];
    const key = daily.length + '|' + b.t + '|' + b.c + '|' + b.h + '|' + b.l + '|' + b.v + '|' + open + '|' + (mk ? mk.day + ':' + mk.r + ':' + mk.h.length : '') + '|' + Math.floor(Date.now() / 60000);
    const c = cache[st.code];
    if (c && c.key === key) return c.v;
    const d = QT.Analysis.core(daily, st.cur, { open:open, market:mk });
    const q = QT.Analysis.quality(daily, { real:true, now:Date.now(), stock:st.type !== 'index' });
    const v = { d:d, a:{ daily:d, quality:q }, hold:q.level === 'low', why:q.level === 'low' && q.notes[0] ? q.notes[0].text : '' };
    cache[st.code] = { key:key, v:v };
    return v;
  }
  function rowOf(code){
    const st = M.BY_CODE[code];
    if (!st) return null;
    const q = M.lightQuote(code) || {};
    const needs = M.needsDaily(code), daily = needs ? [] : M.daily(code);
    const snap = !needs && daily.length ? M.snapshot(code) : null;
    const ch = needs ? { hold:true, why:'일봉 받는 중', wait:true } : chartOf(st, daily);
    const entry = ch.d ? S.entry(st, daily, ch.d.market) : null;
    const ev = S.evaluate(code);
    const pos = ch.a && ctx.posOf ? ctx.posOf(st, ch.a) : null;
    /* A — 종목 화면 상단 의견과 같은 표시 규칙 (판단 보류 > 신규 매수 보류 > 등급) */
    let a;
    if (ch.hold) a = { key:'none', label:ch.wait ? '불러오는 중' : '판단 보류', why:ch.why, kind:'hold' };
    else {
      const cl = SC.classOf(ch.d.score);
      a = !entry.allowed && ch.d.score >= 18 ? { key:'hold', label:'신규 매수 보류', score:ch.d.score, why:entry.reasons.join(' · '), kind:'blocked' }
        : { key:GRADE_KEY[cl], label:ch.d.verdict, score:ch.d.score, kind:cl > 0 ? 'buy' : cl < 0 ? 'sell' : 'neut', open:ch.d.open };
    }
    const c = ev ? ev.combo : null;
    const b = !c ? null : c.total != null ? { g:c.grade, v:c.total, tag:'' } : c.tech != null ? { g:c.techGrade, v:c.tech, tag:'기술만' } : c.fund != null ? { g:c.fundGrade, v:c.fund, tag:'재무만' } : null;
    return { st:st, code:code, price:fin(q.price) ? q.price : null, rate:q.rate, diff:q.diff, spark:snap ? snap.spark : null,
      a:a, b:b, sepa:ev ? ev.sepa : null, pos:pos, held:!!ctx.held()[code], needs:needs };
  }

  /* ---------------- 그리기 ---------------- */
  function aCell(r){
    const a = r.a;
    const badge = a.kind === 'hold' ? '<span class="gbadge sm none">' + a.label + '</span>'
      : a.kind === 'blocked' ? '<span class="gbadge sm wb-blocked">' + a.label + '</span>'
      : '<span class="gbadge sm ' + a.key + '">' + a.label + ' <b class="num">' + (a.score > 0 ? '+' : a.score < 0 ? '−' : '') + Math.abs(a.score) + '</b></span>';
    return '<div class="wb-c wb-a" data-go="analysis" title="' + esc(a.why || '') + '"><span class="wb-l">AI 분석</span>' + badge + '</div>';
  }
  function bCell(r){
    const b = r.b;
    return '<div class="wb-c wb-b" data-go="value"><span class="wb-l">종합 신호</span>' + (b && b.g ? QT.Value.badge(b.g, b.v, true) + (b.tag ? '<small class="wb-tag">' + b.tag + '</small>' : '') : '<span class="wb-none">—</span>') + '</div>';
  }
  function sCell(r){
    const s = r.sepa;
    return '<div class="wb-c wb-s" data-go="sepa"><span class="wb-l">SEPA</span>' + (s ? '<span class="sp-badge sm ' + s.verdict.tone + '">' + s.verdict.label + '</span>' : '<span class="wb-none">—</span>') + '</div>';
  }
  function pCell(r){
    const p = r.pos;
    return '<div class="wb-c wb-p" data-go="analysis"><span class="wb-l">내 포지션</span>' + (p ? '<span class="pchip sm ' + p.tone + '">' + p.label + '</span><small class="wb-tag num ' + cls(p.pnl) + '">' + pct1(p.pnl) + '</small>'
      : r.held ? '<span class="wb-none">판단 보류</span>' : '<span class="wb-none">—</span>') + '</div>';
  }
  function rowHtml(r){
    const alert = r.pos && (r.pos.action === 'cut' || r.pos.action === 'take') ? ' alert-' + r.pos.action : '';
    return '<div class="wb-row' + alert + '" data-code="' + r.code + '" role="button" tabindex="0" aria-label="' + esc(r.st.name) + ' 종목 분석 열기">' +
      '<div class="wb-nm"><b>' + esc(r.st.name) + '</b><span><em class="code">' + r.code + '</em>' + (r.held ? '<i class="wb-held">보유</i>' : '') + '</span></div>' +
      '<div class="wb-px"><b class="num">' + price(r.price, r.st.cur) + '</b><span class="num ' + cls(r.rate) + '">' + pct(r.rate) + '</span></div>' +
      '<div class="wb-sp">' + spark(r.spark) + '</div>' +
      aCell(r) + bCell(r) + sCell(r) + pCell(r) +
    '</div>';
  }
  function summary(rows){
    const n = function (f) { return rows.filter(f).length; };
    const buy = n(function (r) { return r.a.kind === 'buy'; }), sell = n(function (r) { return r.a.kind === 'sell'; });
    const blocked = n(function (r) { return r.a.kind === 'blocked'; });
    const cut = n(function (r) { return r.pos && r.pos.action === 'cut'; }), take = n(function (r) { return r.pos && r.pos.action === 'take'; });
    const add = n(function (r) { return r.pos && r.pos.action === 'add'; }), sbuy = n(function (r) { return r.sepa && r.sepa.key === 'buy'; });
    const up = n(function (r) { return r.rate > 0; }), down = n(function (r) { return r.rate < 0; });
    const chip = function (k, label, v, always) { return v || always ? '<span class="wb-sum ' + k + '">' + label + ' <b class="num">' + v + '</b></span>' : ''; };
    return chip('buy', '매수 신호', buy, true) + chip('sell', '매도 신호', sell, true) + chip('blocked', '신규 매수 보류', blocked) +
      chip('cut', '손절선 이탈', cut) + chip('take', '익절선 도달', take) + chip('add', '추가 매수 가능', add) + chip('sepa', 'SEPA 매수 시점', sbuy) +
      '<span class="wb-sum mv">오늘 <b class="num up">▲' + up + '</b> <b class="num down">▼' + down + '</b></span>';
  }
  function render(){
    const el = $('#wb'); if (!el) return;
    last = Date.now();
    const codes = ctx.codes().filter(function (c) { return M.BY_CODE[c]; });
    const head = '<div class="card-hd"><i data-lucide="star"></i><h2>내 관심종목 한눈에</h2><span class="sub">' + codes.length + '종목 · 일봉 기준' + ctx.tip('watchboard') + '</span></div>';
    if (!codes.length){
      el.innerHTML = head + '<div class="empty">관심종목이 비어 있습니다.<br>종목 분석 화면에서 검색한 뒤 ★을 눌러 추가하면 여기서 매수 · 매도 신호를 한눈에 봅니다.</div>';
      icons(); return;
    }
    /* 공공데이터 일봉이 없는 국내 종목은 받아 온 뒤 다시 그린다 (한 번에 4개씩) */
    const need = codes.filter(function (c) { return M.needsDaily(c); });
    if (need.length && !loading){
      loading = true;
      M.ensureMany(need, 4).then(function () { loading = false; if (document.body.dataset.view === 'home') render(); }, function () { loading = false; });
    }
    const rows = codes.map(function (c) { try { return rowOf(c); } catch (e) { console.warn('[QT] 관심종목 요약', c, e); return null; } }).filter(Boolean);
    el.innerHTML = head +
      '<div class="wb-summary">' + summary(rows) + '</div>' +
      '<div class="wb-table" role="list">' +
        '<div class="wb-row wb-head" aria-hidden="true"><div>종목</div><div>현재가 · 오늘</div><div class="wb-sp">30일</div><div>AI 분석 의견</div><div>종합 매수 신호</div><div>SEPA</div><div>내 포지션</div></div>' +
        rows.map(rowHtml).join('') +
      '</div>' +
      '<p class="wb-foot">종목 화면과 같은 계산입니다. AI 분석 의견은 장중 실시간 가격을 반영하고, 종합 매수 신호 · SEPA는 마감 일봉 기준입니다. 행을 누르면 해당 분석 탭으로 이동합니다. 점수는 조건 충족 정도이며 상승 확률이 아닙니다.</p>';
    icons();
  }
  /** app.js 700ms 주기에서 호출 — 홈이 보일 때만 3초마다 */
  function tick(){
    if (document.hidden || document.body.dataset.view !== 'home' || Date.now() - last < 3000) return;
    render();
  }
  function open(row, cell){
    const code = row.dataset.code;
    ctx.select(code);
    const go = cell && cell.dataset.go;
    if (go && ctx.openPanel) ctx.openPanel(go);
  }
  function init(c){
    ctx = Object.assign(ctx, c || {});
    const el = $('#wb'); if (!el) return;
    el.addEventListener('click', function (e) {
      if (e.target.closest('.tip')) return;
      const row = e.target.closest('.wb-row[data-code]'); if (!row) return;
      open(row, e.target.closest('[data-go]'));
    });
    el.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const row = e.target.closest('.wb-row[data-code]'); if (!row) return;
      e.preventDefault(); open(row, null);
    });
  }

  QT.WatchBoard = { init:init, render:render, tick:tick };
})(window.QT);
