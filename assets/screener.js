/* =============================================================
   screener.js — '추천 종목만 보기' 스크리너 (사이드바 관심종목 · 시가총액 상위 탭)
     · 등급   : 강력 매수만(80점↑) / 매수 이상 전체(65점↑)
     · 기준   : 기술적 분석 / 재무 가치분석 / 종합(기술 50 + 재무 50) / SEPA (마크 미너비니 Trend Template — 매수 시점만 · 통과 전체)
     · 기술 · 종합 기준은 실제 일봉이 있는 종목만, 재무 · 종합 기준은 재무 데이터가 있는 종목만 평가
     · 국내 종목은 공공데이터(금융위원회) 일봉 — 배포 때 전 종목 기술 점수를 미리 계산해 둔 krx/screen.json 을 받아
       일봉 파일 없이 전 종목(주식 · ETF)을 평가한다. 이 파일이 없으면 예전처럼 시가총액 상위 종목만 일봉을 받아 평가
     · 결과가 많으면 PAGE 개씩 나눠 그린다 ('더 보기')
     · 종목별 평가는 signal.js 에 캐시되고, 가격이 바뀐 종목만 다시 계산합니다
     · 소속 지수가 급락 중이면 기술 · 종합 기준의 강력 매수를 매수로 낮춥니다 (signal.js) — 낮춘 종목 수를 목록 위에 표시
     · 신규 매수 보류(signal.js entry — 시장 지속 하락 등) 종목은 기본으로 빼고, '보류 종목 포함'을 켜면 사유와 함께 보여 줍니다.
       시장 전체가 지속 하락이면 모든 국내 종목이 보류라 목록이 비므로, 조건 통과 종목을 찾을 수 있게 한다
   ============================================================= */
window.QT = window.QT || {};
(function (QT) {
  'use strict';
  const M = QT.Market, S = QT.Signal, F = QT.Fund;
  const KEY = 'qt.screen.v1';
  const BASIS = { tech:'기술적', fund:'재무 가치', combo:'종합', sepa:'SEPA' };
  const SP = QT.Sepa;
  const $ = function (s, r) { return (r || document).querySelector(s); };

  const cfg = (function () {
    const d = { on:false, grade:'buy', basis:'combo', held:false };
    try { const s = JSON.parse(localStorage.getItem(KEY)); if (s) return Object.assign(d, s); } catch (e) {}
    return d;
  })();
  function save(){ try { localStorage.setItem(KEY, JSON.stringify({ on:cfg.on, grade:cfg.grade, basis:cfg.basis, held:cfg.held })); } catch (e) {} }

  function fin(v){ return v != null && isFinite(v); }
  function icons(){ if (window.lucide && window.lucide.createIcons) window.lucide.createIcons(); }
  function price(v, cur){ return !fin(v) ? '—' : cur === 'USD' ? '$' + v.toFixed(2) : Math.round(v).toLocaleString('ko-KR') + '원'; }
  function pct(v){ return (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(2) + '%'; }
  function pct1(v){ return (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(1) + '%'; }
  function cls(v){ return v > 0 ? 'up' : v < 0 ? 'down' : 'flat'; }

  const PAGE = 100;
  let ctx = { select:null, current:function () { return null; } };
  let job = { id:0, done:false, list:null, key:null };
  let lastHtml = '', lastRun = 0, fetching = 0, shown = PAGE;

  /* ---------------- 대상 종목 ---------------- */
  /** 전 종목 사전 계산을 쓰는가 — 기술 · 종합 기준이고 screen.json 을 받았을 때 */
  function usePre(){ return cfg.basis !== 'fund' && M.screenMeta && M.screenMeta().state === 'ready'; }
  function pool(tab, mkt, watchlist){
    if (tab === 'watch') return watchlist.map(function (c) { return M.BY_CODE[c]; }).filter(Boolean);
    const pre = usePre();
    return M.UNIVERSE.filter(function (s) {
      /* 사전 계산이 있으면 그 전 종목, 없으면 시가총액 상위 — 재무 데이터 · 이미 받은 일봉이 있는 종목은 언제나 포함 */
      if (!(F && F.has(s.code)) && !M.isReal(s.code) && !(pre ? M.screenOf(s.code) : M.isKrxTop(s.code))) return false;
      if (mkt === 'ALL') return true;
      if (mkt === 'US') return s.cur === 'USD';
      if (mkt === 'ETF') return s.type === 'etf';
      return s.market === mkt;
    });
  }
  /* 소속 지수의 지금 상태 — 종목 평가는 캐시되므로 목록 위에 쓰는 지수 등락은 여기서 새로 읽는다 */
  function marketNow(st){
    const mk = QT.Markets && QT.Markets.benchmark ? QT.Markets.benchmark(st) : null;
    return mk ? QT.Scoring.marketAt(mk, null, true) : null;
  }
  function scoreOf(ev){
    if (!ev) return null;
    if (cfg.basis === 'sepa') return ev.sepa ? (ev.sepa.rs && fin(ev.sepa.rs.v) ? ev.sepa.rs.v : 0) : null;   // 정렬 · 표시용 RS (판정은 sepaPass)
    if (cfg.basis === 'tech') return ev.tech ? ev.tech.score : null;
    if (cfg.basis === 'fund') return ev.fund ? ev.fund.score : null;
    return ev.combo.total;
  }
  /** SEPA 기준 통과 — 매수 시점만: 최근 돌파 + 매수 구간 / 통과 전체: Trend Template 8개 충족 */
  function sepaPass(ev){
    const k = ev.sepa && ev.sepa.key;
    return !!(k && SP && SP.PASSED[k] && (cfg.grade !== 'sbuy' || k === 'buy'));
  }
  function upsideOf(ev){
    if (cfg.basis === 'sepa') return ev.sepa && fin(ev.sepa.dist) ? { v:ev.sepa.dist, by:'피봇 대비' } : null;
    const fv = ev.fund && ev.fund.fv && fin(ev.fund.fv.upside) ? ev.fund.fv.upside : null;
    const tg = ev.target ? ev.target.pct : null;
    if (cfg.basis === 'tech') return tg != null ? { v:tg, by:'기술적 목표가' } : null;
    if (fv != null) return { v:fv, by:'적정주가' };
    return tg != null ? { v:tg, by:'기술적 목표가' } : null;
  }
  function tagsOf(ev){
    if (cfg.basis === 'sepa'){
      const sp = ev.sepa, out = [];
      if (sp && sp.breakout && fin(sp.breakout.ago)) out.push({ text:'#돌파 ' + (sp.breakout.ago ? sp.breakout.ago + '거래일 전' : '오늘'), tone:'good' });
      if (sp && sp.rs && sp.rs.v >= 90) out.push({ text:'#RS상위10%', tone:'good' });
      return out;
    }
    const ft = ev.fund ? ev.fund.tags.filter(function (t) { return t.tone === 'good'; }) : [];
    const tt = ev.tech ? ev.tech.tags.filter(function (t) { return t.tone === 'good'; }) : [];
    const list = cfg.basis === 'tech' ? tt : cfg.basis === 'fund' ? ft : interleave(ft, tt);
    return list.slice(0, 4);
  }
  function interleave(a, b){
    const out = [];
    for (let i = 0; i < Math.max(a.length, b.length); i++){ if (a[i]) out.push(a[i]); if (b[i]) out.push(b[i]); }
    return out;
  }

  /* ---------------- 평가 (여러 프레임에 나눠 실행) ---------------- */
  function run(list, onDone, onProgress){
    const id = ++job.id, out = [];
    let i = 0;
    (function step(){
      if (id !== job.id) return;
      const t0 = performance.now();
      while (i < list.length && performance.now() - t0 < 14){
        try { out.push(S.evaluate(list[i].code)); } catch (e) { console.warn('[QT] 스크리너', list[i].code, e); }
        i++;
      }
      if (i < list.length){ if (onProgress) onProgress(i, list.length); setTimeout(step, 0); }
      else onDone(out.filter(Boolean));
    })();
  }

  function cardHtml(ev, sc, cur){
    const g = S.grade(sc), up = upsideOf(ev), tags = tagsOf(ev), sp = cfg.basis === 'sepa' ? ev.sepa : null;
    const sub = [];
    if (sp) sub.push('TT ' + sp.count + '/8', sp.rs && fin(sp.rs.v) ? 'RS ' + sp.rs.v : sp.rs ? (sp.rs.ok ? '지수보다 강함' : '지수보다 약함') : 'RS —');
    else {
    if (ev.tech) sub.push('기술 ' + (ev.tech.marketCut ? ev.tech.raw + '→' : '') + ev.tech.score);      // 시장 급락으로 제한된 점수는 '합계→제한 값'
    if (ev.fund) sub.push('재무 ' + ev.fund.score);
    }
    const badgeHtml = sp ? '<span class="sp-badge sm ' + sp.verdict.tone + '">' + sp.verdict.label + '</span>' : QT.Value.badge(g, sc, true);
    const hold = ev.entry && !ev.entry.allowed ? '<div class="sc-hold">신규 매수 보류 · ' + ev.entry.reasons.join(' · ') + '</div>' : '';
    return '<div class="scr-card' + (ev.code === cur ? ' on' : '') + (hold ? ' held' : '') + '" data-code="' + ev.code + '" role="button" tabindex="0">' +
      '<div class="sc-top"><div class="sc-nm"><b>' + ev.st.name + '</b><span class="code">' + ev.code + '</span></div>' + badgeHtml + '</div>' +
      '<div class="sc-mid"><span class="sc-px num" data-f="px">' + price(ev.price, ev.st.cur) + '</span><span class="sc-ch num ' + cls(ev.rate) + '" data-f="ch">' + pct(ev.rate || 0) + '</span>' +
        '<span class="sc-up">' + (up ? '<small>' + up.by + '</small><b class="num ' + cls(up.v) + '">' + pct1(up.v) + '</b>' : '<small>상승 여력</small><b>—</b>') + '</span></div>' +
      (tags.length ? '<div class="sc-tags">' + tags.map(function (t) { return '<span>' + t.text + '</span>'; }).join('') + '</div>' : '') +
      '<div class="sc-sub">' + sub.join(' · ') + '</div>' + hold +
    '</div>';
  }

  function paint(el, evs, total){
    const min = cfg.grade === 'sbuy' ? 80 : 65;
    const scored = evs.map(function (ev) { return { ev:ev, sc:scoreOf(ev) }; });
    const valid = scored.filter(function (x) { return fin(x.sc); });
    const sepa = cfg.basis === 'sepa';
    const pass = valid.filter(function (x) { return sepa ? sepaPass(x.ev) : x.sc >= min; });
    const heldPass = pass.filter(function (x) { return !x.ev.entry.allowed; }).length;      // 조건은 통과했지만 신규 매수 보류
    /* 보류 포함이면 매수 가능한 종목을 먼저, 같은 묶음 안에서는 원래 순서 */
    const hits = pass.filter(function (x) { return cfg.held || x.ev.entry.allowed; }).sort(function (a, b) {
      return (b.ev.entry.allowed ? 1 : 0) - (a.ev.entry.allowed ? 1 : 0) || (sepa
        ? a.ev.sepa.verdict.rank - b.ev.sepa.verdict.rank || b.sc - a.sc
        : b.sc - a.sc || (b.ev.combo.total || 0) - (a.ev.combo.total || 0));
    });
    const skipped = total - valid.length;
    const why = cfg.basis === 'tech' ? '실제 일봉이 없는' : cfg.basis === 'fund' ? '재무 데이터가 없는' : sepa ? '일봉이 1년 미만이거나 실제 일봉이 없는 (ETF 포함)' : '일봉 또는 재무 데이터가 없는';
    /* 시장 급락으로 강력 매수에서 내려온 종목 — 강력 매수 목록이 비거나 줄어든 이유 */
    const idx = {};
    const cut = cfg.basis === 'fund' || sepa ? 0 : evs.filter(function (ev) {
      const hit = cfg.basis === 'tech' ? !!ev.tech && ev.tech.marketCut > 0 : ev.combo.own >= 80 && ev.combo.total < 80;
      if (hit){ const m = marketNow(ev.st) || ev.tech.market; idx[m.key] = m.name + ' ' + pct1(m.d1); }
      return hit;
    }).length;
    const blocked = valid.filter(function (x) { return !x.ev.entry.allowed; }).length;
    /* 보류 사유별 종목 수 (조건 통과 종목 기준) — 시장 지속 하락처럼 한 사유가 전부를 막는 경우를 보여 준다 */
    const why2 = {};
    pass.forEach(function (x) { if (!x.ev.entry.allowed) x.ev.entry.reasons.forEach(function (r) { why2[r] = (why2[r] || 0) + 1; }); });
    const whyText = Object.keys(why2).sort(function (a, b) { return why2[b] - why2[a]; }).slice(0, 3).map(function (r) { return r + ' ' + why2[r]; }).join(' · ');
    /* 사전 계산 점수로 평가한 종목이 있으면 그 기준일을 알린다 */
    const preN = cfg.basis === 'fund' ? 0 : valid.filter(function (x) { return sepa ? x.ev.sepa && x.ev.sepa.pre : x.ev.tech && x.ev.tech.pre; }).length;
    const sm = M.screenMeta ? M.screenMeta() : null;
    const head = (blocked ? '<div class="scr-skip">시장·시세 상태로 신규 매수 보류 ' + blocked + '종목' +
        (heldPass ? ' — 이 중 조건 통과 ' + heldPass + '종목' + (cfg.held ? '은 목록에 함께 표시 (' + whyText + ')' : '') : '') + '</div>' : '') +
      (heldPass && !cfg.held ? '<button type="button" class="scr-held-btn" data-held="1">조건 통과 · 보류 중 ' + heldPass + '종목도 보기</button>' : '') + (fetching ? '<div class="scr-skip">공공데이터 일봉 ' + fetching + '종목을 받는 중 — 받는 대로 다시 평가합니다.</div>' : '') +
      (preN && sm && (sm.basDt || sm.usBasDt) ? '<div class="scr-skip">' + preN + '종목의 ' + (sepa ? 'SEPA 판정' : '기술 점수') + '은 ' + [sm.basDt ? '국내 ' + sm.basDt : '', sm.usBasDt ? '미국 ' + sm.usBasDt : ''].filter(Boolean).join(' · ') + ' 종가 기준 사전 계산 값입니다 — 종목을 열면 최신 시세로 다시 계산합니다.</div>' : '') +
      '<div class="scr-head"><b>' + BASIS[cfg.basis] + ' 기준 · ' + gradeName() + '</b>' +
      '<span><em class="num">' + hits.length + '</em>종목' + (cfg.held && heldPass ? ' (보류 ' + heldPass + ')' : '') + ' / 분석 ' + valid.length + '종목</span></div>' +
      (skipped ? '<div class="scr-skip">' + why + ' ' + skipped + '종목은 제외했습니다.</div>' : '') +
      (cut ? '<div class="scr-skip mk">시장 급락 중(' + Object.keys(idx).map(function (k) { return idx[k]; }).join(' · ') + ') — ' + cut + '종목의 강력 매수를 매수로 낮췄습니다.</div>' : '');
    const cur = ctx.current();
    const more = hits.length > shown ? '<button type="button" class="scr-more">더 보기 <span class="num">' + shown + ' / ' + hits.length + '</span></button>' : '';
    const body = hits.length ? hits.slice(0, shown).map(function (x) { return cardHtml(x.ev, x.sc, cur); }).join('') + more
      : '<div class="empty">조건에 맞는 종목이 없습니다.<br>' + (cfg.grade === 'sbuy' ? '<b>' + (sepa ? 'TT 통과 전체' : '매수 이상 전체') + '</b>로 넓히거나 ' : '') + '분석 기준을 바꿔 보세요.' +
        (!valid.length ? '' : sepa ? '<br><span class="muted">Trend Template 통과 ' + valid.filter(function (x) { return SP.PASSED[x.ev.sepa.key]; }).length + '종목 (신규 매수 보류 포함)' + (heldPass && !cfg.held ? ' — 위 버튼으로 보류 종목을 함께 볼 수 있습니다' : '') + '</span>'
          : '<br><span class="muted">현재 최고 점수: ' + Math.max.apply(null, valid.map(function (x) { return x.sc; })) + '점</span>') + '</div>';
    const html = head + body;
    if (html !== lastHtml){ el.innerHTML = html; lastHtml = html; }
  }

  /** 목록 그리기 — app.js renderList() 에서 호출. 대상 · 조건이 같으면 로딩 표시 없이 조용히 다시 그린다 */
  function render(el, tab, mkt, watchlist){
    /* 시장 탭의 기술 · 종합 기준은 전 종목 사전 계산을 먼저 받는다 (한 번만, 수십 KB). 없으면 시가총액 상위로 대신한다 */
    if (tab !== 'watch' && cfg.basis !== 'fund' && M.screenMeta){
      const sm = M.screenMeta().state;
      if (sm === 'idle' || sm === 'loading'){
        if (sm === 'idle') M.loadScreen().then(function () { job.key = null; lastHtml = ''; if (cfg.on) ctx.refresh(); });
        job.id++; job.key = null;
        el.innerHTML = lastHtml = '<div class="loading scr-loading">전 종목 점수를 받는 중…</div>';
        return;
      }
    }
    const list = pool(tab, mkt, watchlist);
    const key = tab + '|' + mkt + '|' + list.map(function (s) { return s.code; }).join(',') + '|' + cfg.basis + '|' + cfg.grade + '|' + cfg.held;
    if (key !== job.key) shown = PAGE;
    if (!list.length){
      job.id++; job.key = key;
      el.innerHTML = lastHtml = '<div class="empty">' + (tab === 'watch' ? '관심종목이 비어 있습니다.<br>검색 후 별을 눌러 추가하세요.' : '분석할 종목이 없습니다.') + '</div>';
      return;
    }
    /* 공공데이터 일봉을 아직 안 받은 종목은 받아 온 뒤 다시 평가 (기술 · 종합 기준) */
    if (cfg.basis !== 'fund' && !fetching){
      /* 사전 계산 점수가 있는 종목은 받지 않는다 — 관심종목 탭은 몇 개뿐이라 받아서 최신 시세로 직접 계산 */
      const need = list.filter(function (s) { return M.needsDaily(s.code) && (tab === 'watch' || !M.screenOf(s.code)); }).map(function (s) { return s.code; });
      if (need.length){
        fetching = need.length;
        M.ensureMany(need, 6).then(function () { fetching = 0; job.key = null; lastHtml = ''; if (cfg.on) ctx.refresh(); });
      }
    }
    const fresh = key !== job.key || !el.firstChild;
    if (fresh){
      lastHtml = '';
      el.innerHTML = '<div class="loading scr-loading">추천 종목을 분석하는 중… <span class="num" id="scr-prog">0 / ' + list.length + '</span></div>';
    }
    job.key = key;
    run(list, function (evs) { paint(el, evs, list.length); lastRun = Date.now(); },
      fresh ? function (i, n) { const p = $('#scr-prog'); if (p) p.textContent = i + ' / ' + n; } : null);
  }
  /** 실시간 — 가격이 바뀐 종목만 다시 평가해 순서 · 등급을 갱신 (3초 간격) */
  function tick(el, tab, mkt, watchlist){
    if (!cfg.on || Date.now() - lastRun < 3000) return;
    lastRun = Date.now();
    render(el, tab, mkt, watchlist);
  }

  /* ---------------- 필터 막대 ---------------- */
  function gradeName(){ return cfg.basis === 'sepa' ? (cfg.grade === 'sbuy' ? '매수 시점' : 'TT 통과') : cfg.grade === 'sbuy' ? '강력 매수' : '매수 이상'; }
  function syncBar(){
    const on = $('#scr-on'); if (!on) return;
    on.checked = cfg.on;
    const sepa = cfg.basis === 'sepa';
    $('#scr-sum').textContent = BASIS[cfg.basis] + ' · ' + (sepa ? gradeName() : cfg.grade === 'sbuy' ? '강력 매수' : '매수↑');
    const gb = document.querySelectorAll('#scr-grade button');
    if (gb.length === 2){ gb[0].textContent = sepa ? '매수 시점만' : '강력 매수만'; gb[1].textContent = sepa ? 'TT 통과 전체' : '매수 이상 전체'; }
    const help = $('.scr-help');
    if (help) help.textContent = sepa ? 'SEPA = Trend Template 8개 충족 · 매수 시점 = 최근 5거래일 안 피봇 돌파 + 피봇 ~ +5%'
      : '종합 = 기술 50% + 재무 50% · 80점↑ 강력 매수 · 65점↑ 매수';
    $('#scr-btn').classList.toggle('on', cfg.on);
    document.querySelectorAll('#scr-held button').forEach(function (b) { b.classList.toggle('on', (b.dataset.v === '1') === !!cfg.held); });
    /* 추천 보기에서는 이 탭이 전 종목(사전 계산)을 평가한다 — 이름이 '시가총액 상위'면 일부만 보는 것으로 오해한다 */
    const all = $('[data-tab="all"]');
    if (all) all.textContent = cfg.on ? '전체 종목' : '시가총액 상위';
    document.querySelectorAll('#scr-grade button').forEach(function (b) { b.classList.toggle('on', b.dataset.v === cfg.grade); });
    document.querySelectorAll('#scr-basis button').forEach(function (b) { b.classList.toggle('on', b.dataset.v === cfg.basis); });
  }
  function setOpen(open){
    const p = $('#scr-panel'), b = $('#scr-btn');
    if (!p) return;
    p.hidden = !open;
    b.setAttribute('aria-expanded', open ? 'true' : 'false');
  }
  function init(c){
    ctx = Object.assign(ctx, c || {});
    syncBar();
    setOpen(cfg.on);
    $('#scr-on').addEventListener('change', function (e) {
      cfg.on = e.target.checked; save(); syncBar();
      if (cfg.on) setOpen(true);
      ctx.refresh();
    });
    $('#scr-btn').addEventListener('click', function () {
      const open = $('#scr-panel').hidden;
      setOpen(open);
    });
    $('#scr-panel').addEventListener('click', function (e) {
      const b = e.target.closest('button[data-v]'); if (!b) return;
      if (b.closest('#scr-grade')) cfg.grade = b.dataset.v;
      else if (b.closest('#scr-held')) cfg.held = b.dataset.v === '1';
      else cfg.basis = b.dataset.v;
      cfg.on = true; save(); syncBar(); ctx.refresh();
    });
    $('#wl').addEventListener('click', function (e) {
      if (e.target.closest('.scr-held-btn')){ cfg.held = true; save(); syncBar(); lastHtml = ''; ctx.refresh(); return; }
      if (!e.target.closest('.scr-more')) return;
      shown += PAGE; lastHtml = ''; ctx.refresh();
    });
    $('#wl').addEventListener('keydown', function (e) {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const card = e.target.closest('.scr-card'); if (!card) return;
      e.preventDefault(); ctx.select(card.dataset.code);
    });
  }

  QT.Screener = { init:init, render:render, tick:tick, cfg:cfg, invalidate:function () { job.key = null; lastHtml = ''; } };
})(window.QT);
