/* =============================================================
   app.js — 화면 조립 (사이드바 · 차트 · AI 분석 · 글로벌 매크로)
   ============================================================= */
(function (QT) {
  'use strict';
  const M = QT.Market, A = QT.Analysis, FX = QT.FX, EV = QT.Events, NEWS = QT.News, LWC = window.LightweightCharts;
  const $ = function (s, r) { return (r || document).querySelector(s); };
  const $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };

  /* ---------------- 통화 · 포맷 ---------------- */
  function won(v){ return Math.round(v).toLocaleString('ko-KR') + '원'; }
  function usd(v){ return '$' + v.toFixed(2); }
  /** 통화를 명시한 가격 (72,500원 / $182.50) */
  function price(v, cur){
    if (v == null || !isFinite(v)) return '—';
    return cur === 'USD' ? usd(v) : won(v);
  }
  /** 축·레전드용 단위 없는 숫자 */
  function plain(v, cur){
    if (v == null || !isFinite(v)) return '—';
    return cur === 'USD' ? v.toFixed(2) : Math.round(v).toLocaleString('ko-KR');
  }
  function signed(v, cur){
    if (v == null || !isFinite(v)) return '—';
    return (v > 0 ? '+' : v < 0 ? '−' : '') + price(Math.abs(v), cur);
  }
  /** 미국 주식의 원화 환산 문자열 */
  function krwOf(v, cur){
    if (cur !== 'USD' || v == null || !FX) return null;
    return '≈ ' + won(FX.toKRW(v));
  }
  function pct(v){ return (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(2) + '%'; }
  function pct1(v){ return (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(1) + '%'; }
  /** 외부(뉴스 피드) 텍스트 이스케이프 */
  function esc(v){
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c];
    });
  }
  function vol(v){
    if (v == null) return '—';
    if (v >= 100000000) return (v / 100000000).toFixed(1) + '억';
    if (v >= 10000) return Math.round(v / 10000).toLocaleString('ko-KR') + '만';
    return Math.round(v).toLocaleString('ko-KR');
  }
  function cls(v){ return v > 0 ? 'up' : v < 0 ? 'down' : 'flat'; }
  function icons(){ if (window.lucide && window.lucide.createIcons) window.lucide.createIcons(); }
  function sec(t){ return Math.floor(t / 1000); }
  function pad2(n){ return n < 10 ? '0' + n : '' + n; }
  function hhmmss(t){ const d = new Date(t); return pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds()); }
  /** RSI · MACD 같은 보조지표 값 — 원화 대형주 MACD(수천)는 정수, 작은 값은 소수까지 */
  function osc(v){
    if (v == null || !isFinite(v)) return '—';
    const a = Math.abs(v);
    return a >= 1000 ? Math.round(v).toLocaleString('ko-KR') : v.toFixed(a >= 100 ? 1 : 2);
  }

  /* ---------------- 봉 날짜 ----------------
     일 · 주 · 월봉 시각은 UTC 날짜가 곧 거래일이다 (market-data.js '거래일' 규칙 — 국내 15:30 KST, 미국 0시 UTC).
     분봉은 보는 사람의 현지 시각으로 표시한다. */
  const WD = '일월화수목금토';
  function intraday(){ return state.tf === '1m' || state.tf === '5m'; }
  function dparts(ms, utc){
    const d = new Date(ms);
    return utc
      ? { y:d.getUTCFullYear(), m:d.getUTCMonth() + 1, d:d.getUTCDate(), w:d.getUTCDay(), hh:0, mm:0 }
      : { y:d.getFullYear(), m:d.getMonth() + 1, d:d.getDate(), w:d.getDay(), hh:d.getHours(), mm:d.getMinutes() };
  }
  function ymd(p){ return p.y + '.' + pad2(p.m) + '.' + pad2(p.d); }
  /** 일봉 날짜 — 2026.09.28 (월) */
  function dayLabel(ms){ const p = dparts(ms, true); return ymd(p) + ' (' + WD[p.w] + ')'; }
  /** 봉 하나가 가리키는 기간 — 2026.09.28 (월) · 2026.09.21 ~ 09.25 · 2026년 9월 · 2026.09.28 (월) 14:05 */
  function barLabel(b){
    if (!b) return '';
    if (state.tf === '1W'){ const s = dparts(b.t, true), e = dparts(b.te || b.t, true); return ymd(s) + ' ~ ' + pad2(e.m) + '.' + pad2(e.d); }
    if (state.tf === '1M'){ const s = dparts(b.t, true); return s.y + '년 ' + s.m + '월'; }
    if (!intraday()) return dayLabel(b.t);
    const p = dparts(b.t, false);
    return ymd(p) + ' (' + WD[p.w] + ') ' + pad2(p.hh) + ':' + pad2(p.mm);
  }
  const TF_NAME = { '1m':'1분봉', '5m':'5분봉', '1D':'일봉', '1W':'주봉', '1M':'월봉' };
  const TF_PREV = { '1m':'직전 봉 대비', '5m':'직전 봉 대비', '1D':'전일 대비', '1W':'전주 대비', '1M':'전월 대비' };

  /* ---------------- 상태 ---------------- */
  const WL_KEY = 'qt.watchlist.v2', VIEW_KEY = 'qt.view.v1';
  const DEFAULT_WL = ['005930','000660','373220','035420','005380','196170','NVDA','AAPL'];
  const state = {
    code: '005930', tf:'1D', tab:'watch', mkt:'ALL', q:'', panel:'analysis',
    view: (function () {
      if (location.hash === '#ranking') return 'ranking';
      if (QT.Learn && QT.Learn.wantsView()) return 'learn';                // #learn/<주제> 링크로 들어온 경우
      try { const v = localStorage.getItem(VIEW_KEY); return v === 'stock' || v === 'learn' || v === 'ranking' ? v : 'home'; } catch (e) { return 'home'; }
    })(),
    mcCat:'', mcMore:false, earnMore:false, newsCat:'',
    watchlist: (function () {
      try { const s = JSON.parse(localStorage.getItem(WL_KEY)); if (Array.isArray(s) && s.length) return s; } catch (e) {}
      return DEFAULT_WL.slice();
    })(),
    ind: { ma:true, bb:false, rsi:true, macd:true, tgt:true, sig:true },
    ac: { open:false, items:[], sel:-1 }
  };
  function saveWL(){
    try { localStorage.setItem(WL_KEY, JSON.stringify(state.watchlist)); } catch (e) {}
    if (QT.WatchBoard && state.view === 'home') QT.WatchBoard.render();
  }

  /* ---------------- 관심종목 추가 · 해제 ----------------
     별 버튼은 세 곳에 있다: 사이드바 목록, 검색 결과, 종목 헤더(#q-star).
     검색으로 연 종목은 관심종목 목록에 없으므로 헤더 · 검색 결과의 버튼이 유일한 등록 경로다 */
  function inWL(code){ return state.watchlist.indexOf(code) >= 0; }
  function toggleWatch(code){
    const at = state.watchlist.indexOf(code), st = M.BY_CODE[code];
    if (at >= 0) state.watchlist.splice(at, 1); else state.watchlist.push(code);
    saveWL(); renderList(); subscribeAll(); syncStar();
    toast((st ? st.name : code) + (at >= 0 ? ' · 관심종목에서 뺐습니다' : ' · 관심종목에 추가했습니다'));
  }
  function syncStar(){
    const b = $('#q-star');
    if (!b) return;
    const on = inWL(state.code);
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
    b.querySelector('span').textContent = on ? '관심종목' : '관심종목 추가';
    b.title = on ? '관심종목에서 빼기' : '관심종목에 추가';
  }
  let toastTimer = 0;
  function toast(msg){
    const el = $('#toast');
    if (!el) return;
    el.textContent = msg; el.hidden = false;
    requestAnimationFrame(function () { el.classList.add('show'); });
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      el.classList.remove('show');
      toastTimer = setTimeout(function () { el.hidden = true; }, 220);
    }, 2200);
  }

  /* ---------------- 차트 ---------------- */
  const COLORS = {
    up:'#F04438', down:'#3B82F6', upFill:'rgba(240,68,56,.32)', downFill:'rgba(59,130,246,.32)',
    ma20:'#3182F6', ma50:'#12B76A', ma200:'#7A5AF8', bb:'#B0B8C1',
    rsi:'#F59E0B', macd:'#3182F6', macdSig:'#F04438', grid:'#F3F4F6', text:'#8B95A1'
  };
  const LAYOUT = { background:{ type:'solid', color:'#FFFFFF' }, textColor:COLORS.text, fontFamily:"'Gothic A1',-apple-system,sans-serif", fontSize:11 };
  const SCALE_W = 76;                     // 세 차트의 오른쪽 가격축 최소 폭 (실제 폭은 syncScaleWidths 가 맞춘다)
  /* 시간 축 눈금 — 연 · 월 · 일 · 시각 (TickMarkType 0~4) */
  function tickLabel(time, type){
    const p = dparts(time * 1000, !intraday());
    if (type === 0) return p.y + '년';
    if (type === 1) return p.m + '월';
    if (type === 2) return intraday() ? p.m + '/' + p.d : String(p.d);
    return pad2(p.hh) + ':' + pad2(p.mm);
  }
  /* 크로스헤어가 가리키는 봉의 시간 축 라벨 — 2026.09.28 (월) */
  function crossLabel(time){
    const b = bars[timeIndex.get(time)];
    return barLabel(b || { t:time * 1000 });
  }
  /* 세 차트의 시간 축 설정은 반드시 같아야 한다 — rightOffset · minBarSpacing 이 다르면
     같은 논리 범위를 넣어도 차트마다 잘려 나가는 양이 달라 날짜가 어긋난다 */
  function timeScaleOptions(visible){
    return { visible:visible, borderVisible:false, timeVisible:true, secondsVisible:false, rightOffset:3, minBarSpacing:1.5, tickMarkFormatter:tickLabel };
  }
  function baseOptions(h, scaleMargins, logo){
    return {
      height:h, layout:Object.assign({}, LAYOUT, { attributionLogo:!!logo }),
      grid:{ vertLines:{ color:COLORS.grid }, horzLines:{ color:COLORS.grid } },
      rightPriceScale:{ borderVisible:false, minimumWidth:SCALE_W, scaleMargins:scaleMargins },
      timeScale:timeScaleOptions(true),
      crosshair:{
        mode: LWC ? LWC.CrosshairMode.Normal : 0,
        vertLine:{ color:'#B0B8C1', width:1, style:2, labelBackgroundColor:'#191F28' },
        horzLine:{ color:'#B0B8C1', width:1, style:2, labelBackgroundColor:'#191F28' }
      },
      /* 휠 확대는 직접 처리(onWheel) — 평소엔 페이지 스크롤을 막지 않고, ⌘/Ctrl·핀치·전체화면에서만 확대 */
      handleScroll:{ mouseWheel:false, pressedMouseMove:true, horzTouchDrag:true, vertTouchDrag:false },
      handleScale:{ mouseWheel:false, pinch:true, axisPressedMouseMove:{ time:true, price:true }, axisDoubleClickReset:{ time:true, price:true } },
      localization:{ locale:'ko-KR', timeFormatter:crossLabel }
    };
  }
  const chart = { price:null, rsi:null, macd:null, series:{}, panes:[], ready:false };
  let tgtLines = [], tgtKey = null, tgtRange = null, markKey = null;
  /* 종목별 백테스트 결과 (종목 · 마지막 일봉 날짜가 같으면 재사용) */
  let bt = { key:null, sig:null, tgt:null, pending:false };
  let syncing = false, xSyncing = false, timeIndex = new Map(), bars = [], ind = null, analysis = null;

  function buildCharts(){
    if (!LWC){
      chart.failed = true;
      $('.chart-stack').innerHTML = '<div class="lib-fallback">차트 라이브러리를 불러오지 못했습니다.<br>네트워크 확인 후 새로고침해 주세요.</div>';
      return;
    }
    chart.price = LWC.createChart($('#pane-price'), baseOptions($('#pane-price').clientHeight, { top:0.12, bottom:0.06 }, true));
    chart.rsi = LWC.createChart($('#pane-rsi'), baseOptions($('#pane-rsi').clientHeight, { top:0.08, bottom:0.08 }));
    chart.rsi.applyOptions({ timeScale:{ visible:false } });
    chart.macd = LWC.createChart($('#pane-macd'), baseOptions($('#pane-macd').clientHeight, { top:0.18, bottom:0.18 }));
    chart.macd.applyOptions({ localization:{ priceFormatter:osc } });

    chart.series.candle = chart.price.addCandlestickSeries({
      upColor:COLORS.up, downColor:COLORS.down, borderVisible:false, wickUpColor:COLORS.up, wickDownColor:COLORS.down,
      /* 목표·손절 표시 중에는 단기 목표가/손절가가 화면 안에 들어오도록 축을 넓힌다 */
      autoscaleInfoProvider: function (orig) {
        const r = orig();
        if (!r || !r.priceRange || !tgtRange) return r;
        r.priceRange.minValue = Math.min(r.priceRange.minValue, tgtRange.min);
        r.priceRange.maxValue = Math.max(r.priceRange.maxValue, tgtRange.max);
        return r;
      }
    });
    chart.series.volume = chart.price.addHistogramSeries({ priceFormat:{ type:'volume' }, priceScaleId:'vol', lastValueVisible:false, priceLineVisible:false });
    chart.price.priceScale('vol').applyOptions({ scaleMargins:{ top:0.84, bottom:0 } });
    ['ma20','ma50','ma200'].forEach(function (k) {
      chart.series[k] = chart.price.addLineSeries({ color:COLORS[k], lineWidth:2, priceLineVisible:false, lastValueVisible:false, crosshairMarkerVisible:false });
    });
    ['bbUp','bbLow'].forEach(function (k) {
      chart.series[k] = chart.price.addLineSeries({ color:COLORS.bb, lineWidth:1, lineStyle:2, priceLineVisible:false, lastValueVisible:false, crosshairMarkerVisible:false });
    });
    chart.series.rsi = chart.rsi.addLineSeries({
      color:COLORS.rsi, lineWidth:2, priceLineVisible:false, lastValueVisible:true,
      priceFormat:{ type:'price', precision:1, minMove:0.1 },
      autoscaleInfoProvider: function () { return { priceRange:{ minValue:0, maxValue:100 } }; }
    });
    [70, 50, 30].forEach(function (lv) {
      chart.series.rsi.createPriceLine({ price:lv, color: lv === 50 ? '#F3F4F6' : '#E5E7EB', lineWidth:1, lineStyle:2, axisLabelVisible:lv !== 50, title:'' });
    });
    chart.series.macdHist = chart.macd.addHistogramSeries({ priceLineVisible:false, lastValueVisible:false });
    chart.series.macdLine = chart.macd.addLineSeries({ color:COLORS.macd, lineWidth:2, priceLineVisible:false, lastValueVisible:false, crosshairMarkerVisible:false });
    chart.series.macdSignal = chart.macd.addLineSeries({ color:COLORS.macdSig, lineWidth:1.5, priceLineVisible:false, lastValueVisible:false, crosshairMarkerVisible:false });

    /* 세 차트는 같은 봉 목록(빈 점 포함, lineData)을 가지므로 논리 인덱스 = 같은 날짜 */
    const list = [chart.price, chart.rsi, chart.macd];
    list.forEach(function (src) {
      src.timeScale().subscribeVisibleLogicalRangeChange(function (r) {
        if (!r || syncing) return;
        syncing = true;
        list.forEach(function (c) { if (c !== src) c.timeScale().setVisibleLogicalRange(r); });
        syncing = false;
        syncScaleWidths(false);
      });
    });
    /* 어느 창에 마우스를 올려도 세 창의 세로선 · 레전드 · 날짜 툴팁이 같은 봉을 가리킨다 */
    chart.panes = [
      { k:'price', c:chart.price, s:chart.series.candle, on:function () { return true; }, v:function (i) { return bars[i] && bars[i].c; } },
      { k:'rsi', c:chart.rsi, s:chart.series.rsi, on:function () { return state.ind.rsi; }, v:function (i) { return ind && ind.rsi[i]; } },
      { k:'macd', c:chart.macd, s:chart.series.macdLine, on:function () { return state.ind.macd; }, v:function (i) { return ind && ind.macd[i]; } }
    ];
    chart.panes.forEach(function (src) {
      src.c.subscribeCrosshairMove(function (param) { onCrosshair(src, param); });
    });
    chart.ready = true;

    ['price','rsi','macd'].forEach(function (k) {
      $('#pane-' + k).addEventListener('wheel', onWheel, { passive:false });
    });
    $('#pane-price').addEventListener('mouseleave', hideTip);
    chart.price.timeScale().subscribeVisibleLogicalRangeChange(zoomLabel);
    const ro = new ResizeObserver(resizeCharts);
    ['price','rsi','macd'].forEach(function (k) { ro.observe($('#pane-' + k)); });
  }
  function onCrosshair(src, param){
    if (xSyncing) return;                      // 아래에서 옮긴 크로스헤어가 되돌아오는 경우
    let t = param && param.point && param.time != null && timeIndex.has(param.time) ? param.time : null;
    const i = t != null && timeIndex.get(t) < bars.length ? timeIndex.get(t) : null;
    if (i == null) t = null;
    xSyncing = true;
    chart.panes.forEach(function (p) {
      if (p === src || !p.on()) return;
      const v = i != null ? p.v(i) : null;
      try {
        if (v != null) p.c.setCrosshairPosition(v, t, p.s);
        else p.c.clearCrosshairPosition();       // 지표가 아직 계산되지 않은 초반 봉
      } catch (e) { p.c.clearCrosshairPosition(); }
    });
    xSyncing = false;
    renderLegend(t);
    if (i == null) hideTip();
    else showTip(i, param.point, src);
  }

  /* ---------------- 날짜 툴팁 ----------------
     가격 창 안, 크로스헤어 옆에 그 봉의 날짜 · 시고저종 · 등락 · 거래량 · RSI · MACD 를 띄운다 */
  function hideTip(){ const el = $('#chart-tip'); if (el) el.hidden = true; }
  function showTip(i, pt, src){
    const el = $('#chart-tip'), b = bars[i];
    if (!el || !b || !pt) return;
    const st = M.BY_CODE[state.code], prev = bars[i - 1];
    const ch = prev && prev.c ? b.c - prev.c : null;
    const row = function (k, v, c) { return '<span>' + k + '</span><b class="num' + (c ? ' ' + c : '') + '">' + v + '</b>'; };
    let html = '<div class="ct-d"><b>' + barLabel(b) + '</b><em>' + TF_NAME[state.tf] + '</em></div><div class="ct-g">' +
      row('시가', plain(b.o, st.cur)) + row('고가', plain(b.h, st.cur), 'up') + row('저가', plain(b.l, st.cur), 'down') +
      row('종가', plain(b.c, st.cur), cls(ch || 0)) +
      row(TF_PREV[state.tf], ch == null ? '—' : signed(ch, st.cur).replace(/[원$]/g, '') + ' (' + pct(ch / prev.c * 100) + ')', cls(ch || 0)) +
      row('거래량', vol(b.v)) + '</div>';
    const extra = [];
    if (state.ind.rsi && ind && ind.rsi[i] != null) extra.push('<span style="color:' + COLORS.rsi + '">RSI <b class="num">' + ind.rsi[i].toFixed(1) + '</b></span>');
    if (state.ind.macd && ind && ind.macd[i] != null) extra.push('<span style="color:' + COLORS.macd + '">MACD <b class="num">' + osc(ind.macd[i]) + '</b></span>');
    if (extra.length) html += '<div class="ct-i">' + extra.join('') + '</div>';
    el.innerHTML = html;
    el.hidden = false;
    /* 커서 반대편으로 비켜서 띄우고, 가격 축 · 창 밖으로 나가지 않게 */
    const pane = $('#pane-price'), plotW = pane.clientWidth - chart.price.priceScale('right').width(), H = pane.clientHeight;
    const w = el.offsetWidth, h = el.offsetHeight, gap = 16;
    let left = pt.x + gap;
    if (left + w > plotW - 4) left = pt.x - w - gap;
    left = Math.max(4, Math.min(left, plotW - w - 4));
    let top = src.k === 'price' ? pt.y + gap : 34;
    if (top + h > H - 4) top = src.k === 'price' ? pt.y - h - gap : H - h - 4;
    top = Math.max(4, Math.min(top, H - h - 4));
    el.style.transform = 'translate(' + Math.round(left) + 'px,' + Math.round(top) + 'px)';
  }

  function resizeCharts(){
    if (!chart.ready) return;
    ['price','rsi','macd'].forEach(function (k) {
      const el = $('#pane-' + k);
      if (el && chart[k] && el.clientWidth) chart[k].applyOptions({ width: el.clientWidth, height: el.clientHeight });
    });
    syncScaleWidths(false);
  }
  /* 가격축 폭이 창마다 다르면(예: 1,768,000 vs 70.0) 그림 영역 폭이 달라져 같은 날짜가 다른 x 에 그려진다.
     세 창의 실제 축 폭 중 가장 넓은 값으로 모두 맞춘다. reset: 종목이 바뀌어 다시 재야 할 때 */
  let scaleRaf = 0;
  function syncScaleWidths(reset){
    if (!chart.ready) return;
    const list = [chart.price, chart.rsi, chart.macd];
    if (reset) list.forEach(function (c) { c.priceScale('right').applyOptions({ minimumWidth:SCALE_W }); });
    cancelAnimationFrame(scaleRaf);
    /* 차트는 다음 프레임에 축 폭을 다시 재므로 두 프레임 뒤에 읽는다 */
    scaleRaf = requestAnimationFrame(function () {
      scaleRaf = requestAnimationFrame(function () {
        const w = Math.max.apply(null, list.map(function (c) { return c.priceScale('right').width(); }).concat(SCALE_W));
        list.forEach(function (c) {
          if (c.priceScale('right').options().minimumWidth !== w) c.priceScale('right').applyOptions({ minimumWidth:w });
        });
      });
    });
  }

  /* ---------------- 차트 확대 · 축소 · 전체화면 ---------------- */
  const SPAN = { '1m':180, '5m':160, '1D':140, '1W':120, '1M':84 };
  const MIN_BARS = 12;
  let pendingReset = false, pendingRange = null, rangeSeq = 0;
  /* 기본 보기: 시간대별 기본 봉 수 + 가격축 자동 맞춤 */
  function defaultRange(){
    if (!chart.ready || !bars.length) return;
    if (state.view !== 'stock'){ pendingReset = true; return; }   // 숨겨진 차트는 폭이 0이라 보일 때 다시 맞춘다
    const span = SPAN[state.tf] || 140;
    const to = bars.length + 2, from = Math.max(0, bars.length - span);
    pendingRange = null; rangeSeq++;
    syncing = true;
    [chart.price, chart.rsi, chart.macd].forEach(function (c) {
      c.timeScale().setVisibleLogicalRange({ from:from, to:to });
      c.priceScale('right').applyOptions({ autoScale:true });
    });
    syncing = false;
    zoomLabel();
  }
  /* 차트는 보이는 범위를 다음 프레임에 반영하므로, 한 프레임에 휠 · 핀치 이벤트가 여러 번 오면
     직전에 요청한 범위를 기준으로 이어서 계산해야 확대가 끊기지 않는다 */
  function currentRange(){ return pendingRange || (chart.ready && chart.price.timeScale().getVisibleLogicalRange()); }
  function applyRange(from, to){
    const id = ++rangeSeq;
    pendingRange = { from:from, to:to };
    chart.price.timeScale().setVisibleLogicalRange(pendingRange);
    requestAnimationFrame(function () { requestAnimationFrame(function () { if (id === rangeSeq) pendingRange = null; }); });
  }
  function plotWidth(){ return Math.max(1, $('#pane-price').clientWidth - chart.price.priceScale('right').width()); }
  /* factor < 1 확대, > 1 축소. anchorX(px)가 있으면 그 지점을 고정, 없으면 최신 봉(오른쪽 끝) 기준 */
  function zoomBy(factor, anchorX){
    if (!chart.ready || !bars.length) return;
    const r = currentRange();
    if (!r) return;
    const span = r.to - r.from;
    const next = Math.max(MIN_BARS, Math.min(bars.length + 40, span * factor));
    if (Math.abs(next - span) < 0.01) return;
    const anchor = anchorX != null ? r.from + Math.max(0, Math.min(1, anchorX / plotWidth())) * span
      : r.to >= bars.length - 1 ? r.to : (r.from + r.to) / 2;
    const from = anchor - (anchor - r.from) / span * next;
    applyRange(from, from + next);
  }
  function panBy(px){
    if (!chart.ready) return;
    const r = currentRange();
    if (!r) return;
    const d = (r.to - r.from) * px / plotWidth();
    applyRange(r.from + d, r.to + d);
  }
  function onWheel(e){
    if (!chart.ready) return;
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
    const horizontal = Math.abs(e.deltaX) > Math.abs(e.deltaY);
    /* ⌘/Ctrl + 휠, 트랙패드 핀치(ctrlKey), 전체화면의 휠 → 커서 위치 기준 확대 · 축소 */
    if (e.ctrlKey || e.metaKey || (isFs() && !horizontal && !e.shiftKey)){
      e.preventDefault();
      const dy = Math.max(-240, Math.min(240, e.deltaY * unit));
      zoomBy(Math.exp(dy * 0.0024), e.clientX - e.currentTarget.getBoundingClientRect().left);
      return;
    }
    /* 트랙패드 좌우 스와이프 · Shift + 휠 → 과거/최근으로 이동. 세로 휠은 페이지 스크롤 */
    if (horizontal || e.shiftKey){
      e.preventDefault();
      panBy((horizontal ? e.deltaX : e.deltaY) * unit);
    }
  }
  function zoomLabel(){
    const r = chart.ready && chart.price.timeScale().getVisibleLogicalRange();
    const el = $('#zoom-lvl');
    if (!el || !r || !bars.length) return;
    const n = Math.max(0, Math.min(bars.length - 1, Math.floor(r.to)) - Math.max(0, Math.ceil(r.from)) + 1);
    el.textContent = n + '봉';
  }
  function isFs(){ return $('#chart-card').classList.contains('fs'); }
  function setFs(on){
    const card = $('#chart-card');
    if (on === isFs() || (on && !chart.ready)) return;
    card.classList.toggle('fs', on);
    document.body.classList.toggle('fs-lock', on);
    if (on){
      /* 브라우저 전체화면 — 지원하지 않으면(아이폰 사파리 등) 화면을 가득 채우는 모드로만 동작 */
      if (card.requestFullscreen && !document.fullscreenElement) card.requestFullscreen().catch(function () {});
    } else if (document.fullscreenElement){
      document.exitFullscreen().catch(function () {});
    }
    const btn = $('#fs-btn');
    btn.innerHTML = on ? '<i data-lucide="minimize"></i><span>닫기</span>' : '<i data-lucide="maximize"></i><span>전체화면</span>';
    btn.setAttribute('aria-label', on ? '전체화면 닫기' : '차트 전체화면');
    btn.title = on ? '전체화면 닫기 (Esc)' : '전체화면 (F)';
    $('#zoom-hint').textContent = on ? '휠 확대 · 드래그 이동 · +/− · 0 초기화 · Esc 닫기' : '⌘/Ctrl + 휠 · 핀치 확대 · 축 드래그 배율';
    [chart.price, chart.rsi, chart.macd].forEach(function (c) { c.applyOptions({ handleScroll:{ vertTouchDrag:on } }); });
    icons();
    resizeCharts();
  }

  /* 값이 없는 초반 구간(RSI 14봉 · MACD 26~34봉 · MA200 199봉)도 빈 점({time})으로 넣는다.
     빈 점을 빼면 RSI · MACD 창은 첫 값이 있는 봉부터 논리 인덱스 0 이 되어,
     논리 범위로 맞춘 세 창의 날짜가 그만큼(14~33봉) 어긋난다. */
  function lineData(arr){
    return bars.map(function (b, i) { return arr[i] != null ? { time:sec(b.t), value:arr[i] } : { time:sec(b.t) }; });
  }
  function paintChart(resetView){
    if (!chart.ready) return;
    const st = M.BY_CODE[state.code];
    /* 색인을 먼저 바꾼다 — 아래 applyOptions 가 크로스헤어 이벤트를 곧바로 내보내는데,
       이전 시간대(일봉 520개)의 색인이 남아 있으면 새 봉 목록(주봉 110개) 밖을 가리킨다 */
    timeIndex = new Map();
    bars.forEach(function (b, i) { timeIndex.set(sec(b.t), i); });
    chart.series.candle.applyOptions({ priceFormat:{ type:'price', precision: st.cur === 'USD' ? 2 : 0, minMove: st.cur === 'USD' ? 0.01 : 1 } });
    chart.price.applyOptions({ localization:{ locale:'ko-KR', priceFormatter: function (v) { return plain(v, st.cur); } } });
    chart.series.candle.setData(bars.map(function (b) { return { time:sec(b.t), open:b.o, high:b.h, low:b.l, close:b.c }; }));
    chart.series.volume.setData(bars.map(function (b) { return { time:sec(b.t), value:b.v, color: b.c >= b.o ? COLORS.upFill : COLORS.downFill }; }));
    chart.series.ma20.setData(state.ind.ma ? lineData(ind.sma20) : []);
    chart.series.ma50.setData(state.ind.ma ? lineData(ind.sma50) : []);
    chart.series.ma200.setData(state.ind.ma ? lineData(ind.sma200) : []);
    chart.series.bbUp.setData(state.ind.bb ? lineData(ind.bbUp) : []);
    chart.series.bbLow.setData(state.ind.bb ? lineData(ind.bbLow) : []);
    chart.series.rsi.setData(lineData(ind.rsi));
    chart.series.macdLine.setData(lineData(ind.macd));
    chart.series.macdSignal.setData(lineData(ind.macdSignal));
    chart.series.macdHist.setData(bars.map(function (b, i) {
      const v = ind.macdHist[i];
      return v != null ? { time:sec(b.t), value:v, color: v >= 0 ? COLORS.upFill : COLORS.downFill } : { time:sec(b.t) };
    }));

    const showTime = state.tf === '1m' || state.tf === '5m';
    const stack = [{ c:chart.price, on:true }, { c:chart.rsi, on:state.ind.rsi }, { c:chart.macd, on:state.ind.macd }];
    const bottom = stack.filter(function (x) { return x.on; }).pop();
    stack.forEach(function (x) { x.c.applyOptions({ timeScale:{ visible: x === bottom, timeVisible:showTime, secondsVisible:false } }); });

    if (resetView) defaultRange();
    $('#pane-rsi').style.display = state.ind.rsi ? '' : 'none';
    $('#pane-macd').style.display = state.ind.macd ? '' : 'none';
    syncScaleWidths(true);
    hideTip();
    tgtKey = null; markKey = null;
    paintTargetLines();
    paintMarkers();
  }
  /* 차트 위 기술적 신호 마커 (골든/데드크로스 · 다이버전스 · 캔들 · 돌파) — 일·주·월봉 */
  const MARK_TEXT = { cross:'크로스', div:'다이버전스', candle:'캔들', break:'돌파', volume:'거래량', macd:'MACD' };
  function paintMarkers(){
    if (!chart.ready) return;
    /* 시뮬레이션 경로에는 신호를 찍지 않는다 — 가상의 봉에서 나온 크로스 · 돌파는 의미가 없다 */
    const on = state.ind.sig && ind && M.isReal(state.code) && (state.tf === '1D' || state.tf === '1W' || state.tf === '1M');
    const evs = on ? QT.Patterns.detect(bars, ind, 150, { open:M.barOpen(state.code, state.tf) }).filter(function (e) { return e.weight >= 2; }) : [];
    const key = evs.map(function (e) { return e.i + e.kind + e.dir; }).join(',') + '|' + state.code + state.tf;
    if (key === markKey) return;
    markKey = key;
    chart.series.candle.setMarkers(evs.slice().sort(function (a, b) { return a.t - b.t; }).map(function (e) {
      const txt = e.kind === 'break' ? (e.dir > 0 ? '돌파' : '이탈') : e.kind === 'cross' ? (e.dir > 0 ? '골든' : '데드') : MARK_TEXT[e.kind];
      return { time:sec(e.t), position: e.dir < 0 ? 'aboveBar' : 'belowBar', shape: e.dir > 0 ? 'arrowUp' : e.dir < 0 ? 'arrowDown' : 'circle',
               color: e.dir > 0 ? COLORS.up : e.dir < 0 ? COLORS.down : '#8B95A1', text:txt };
    }));
  }
  /* 차트 위 목표가(단기·중장기 Base) · 단기 손절가 가이드선 */
  function paintTargetLines(){
    if (!chart.ready) return;
    const t = analysis && analysis.targets;
    const on = state.ind.tgt && t;
    /* 평단가를 넣은 종목은 평단가 · 평단 손절선 · 익절선도 함께 그린다 (축을 넓히지는 않는다 — 평단가가 멀면 차트가 납작해진다) */
    const j = state.ind.tgt && analysis ? posOf(M.BY_CODE[state.code], analysis) : null;
    const key = (on ? [t.short.base.v, t.mid.base.v, t.short.stop.v].join('|') : '') + (j ? '#' + [j.avg, j.stop.v, j.take.v].join('|') : '');
    if (key === tgtKey) return;
    tgtKey = key;
    tgtLines.forEach(function (l) { chart.series.candle.removePriceLine(l); });
    tgtLines = [];
    const daily = state.tf === '1D' || state.tf === '1W' || state.tf === '1M';
    tgtRange = on && daily ? { min:t.short.stop.v, max:t.short.base.v } : null;
    const lines = on ? [[t.short.base.v, COLORS.up, '단기 목표', 2], [t.mid.base.v, '#F97066', '중장기 목표', 2], [t.short.stop.v, COLORS.down, '손절', 2]] : [];
    if (j) lines.push([j.avg, POS_COLOR, '평단', 0], [j.take.v, POS_COLOR, '평단 익절', 1], [j.stop.v, POS_COLOR, '평단 손절', 1]);
    lines.forEach(function (d) {
      if (d[0] > 0) tgtLines.push(chart.series.candle.createPriceLine({ price:d[0], color:d[1], lineWidth:1, lineStyle:d[3], axisLabelVisible:true, title:d[2] }));
    });
  }
  function pushLastBar(){
    if (!chart.ready || !bars.length) return;
    const b = bars[bars.length - 1], t = sec(b.t);
    chart.series.candle.update({ time:t, open:b.o, high:b.h, low:b.l, close:b.c });
    chart.series.volume.update({ time:t, value:b.v, color: b.c >= b.o ? COLORS.upFill : COLORS.downFill });
  }

  /* ---------------- 레전드 ----------------
     마우스를 올린 봉(없으면 최신 봉)의 날짜와 값. 날짜 칩은 '최신' / 가리키는 중을 구분해 보여 준다.
     달력 아이콘은 SVG 를 직접 넣는다 — 마우스를 움직일 때마다 lucide 전체 스캔을 돌리지 않도록 */
  const CAL_ICON = '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/></svg>';
  function renderLegend(time){
    if (!bars.length || !ind) return;
    const st = M.BY_CODE[state.code];
    let i = bars.length - 1;
    const hover = time != null && timeIndex.get(time) < bars.length;
    if (hover) i = timeIndex.get(time);
    const b = bars[i], prev = bars[i - 1] || b;
    const ch = prev.c ? (b.c - prev.c) / prev.c * 100 : 0;
    const unit = st.cur === 'USD' ? '$' : '₩';
    const parts = [
      '<span class="lg-d' + (hover ? ' on' : '') + '">' + CAL_ICON + barLabel(b) + (hover ? '' : '<em>최신</em>') + '</span>',
      '<span><span class="k">시</span>' + plain(b.o, st.cur) + '</span>',
      '<span class="up"><span class="k">고</span>' + plain(b.h, st.cur) + '</span>',
      '<span class="down"><span class="k">저</span>' + plain(b.l, st.cur) + '</span>',
      '<span class="' + cls(b.c - b.o) + '"><span class="k">종</span>' + plain(b.c, st.cur) + ' <small>' + unit + '</small></span>',
      '<span class="' + cls(ch) + '">' + pct(ch) + '</span>',
      '<span class="opt"><span class="k">거래량</span>' + vol(b.v) + '</span>'
    ];
    if (state.ind.ma){
      if (ind.sma20[i] != null) parts.push('<span class="ma" style="color:' + COLORS.ma20 + '"><span class="k">MA20</span>' + plain(ind.sma20[i], st.cur) + '</span>');
      if (ind.sma50[i] != null) parts.push('<span class="ma" style="color:' + COLORS.ma50 + '"><span class="k">MA50</span>' + plain(ind.sma50[i], st.cur) + '</span>');
      if (ind.sma200[i] != null) parts.push('<span class="ma" style="color:' + COLORS.ma200 + '"><span class="k">MA200</span>' + plain(ind.sma200[i], st.cur) + '</span>');
    }
    $('#legend').innerHTML = parts.join('');
    $('#tag-rsi').innerHTML = 'RSI (14) <em>' + (ind.rsi[i] != null ? ind.rsi[i].toFixed(1) : '—') + '</em>';
    $('#tag-macd').innerHTML = 'MACD (12, 26, 9) <em>' + osc(ind.macd[i]) + ' / ' + osc(ind.macdSignal[i]) + '</em>';
  }

  /* ---------------- 사이드바 ---------------- */
  function sparkline(values, up){
    if (!values || values.length < 2) return '<span class="spark"></span>';
    let min = Infinity, max = -Infinity;
    values.forEach(function (v) { if (v < min) min = v; if (v > max) max = v; });
    const w = 56, h = 26, pad = 3, span = (max - min) || 1;
    const pts = values.map(function (v, i) {
      return ((i / (values.length - 1)) * w).toFixed(1) + ',' + (h - pad - ((v - min) / span) * (h - pad * 2)).toFixed(1);
    }).join(' ');
    return '<svg class="spark" viewBox="0 0 ' + w + ' ' + h + '" preserveAspectRatio="none" aria-hidden="true">' +
      '<polyline points="' + pts + '" fill="none" stroke="' + (up ? '#F04438' : '#3B82F6') + '" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round" opacity=".9"/></svg>';
  }
  function rowHtml(st, withSpark){
    const q = withSpark ? M.snapshot(st.code) : M.lightQuote(st.code);
    if (!q) return '';
    const on = state.watchlist.indexOf(st.code) >= 0;
    const krw = krwOf(q.price, st.cur);
    return '<div class="wl-row' + (st.code === state.code ? ' on' : '') + '" data-code="' + st.code + '">' +
      '<div><div class="nm">' + st.name + '</div><div class="mk"><span class="code">' + st.code + '</span>' +
        (withSpark ? sparkline(q.spark, q.rate >= 0) : '<span class="chip">' + st.market + '</span>') + '</div></div>' +
      '<div><div class="px num" data-f="px">' + price(q.price, st.cur) + '</div>' +
        '<div class="ch num ' + cls(q.rate) + '" data-f="ch">' + pct(q.rate) + '</div>' +
        (krw ? '<div class="sub-krw" data-f="krw">' + krw + '</div>' : '') + '</div>' +
      '<button class="star' + (on ? ' on' : '') + '" data-star="' + st.code + '" aria-label="관심종목 ' + (on ? '해제' : '추가') + '"><i data-lucide="star"></i></button>' +
    '</div>';
  }
  function renderList(){
    const el = $('#wl');
    $('#mkt').hidden = state.tab !== 'all';
    $('#acct-count').textContent = state.watchlist.length + ' 종목';
    if (QT.Screener && QT.Screener.cfg.on){ QT.Screener.render(el, state.tab, state.mkt, state.watchlist); return; }
    let pool, withSpark;
    if (state.tab === 'watch'){
      pool = state.watchlist.map(function (c) { return M.BY_CODE[c]; }).filter(Boolean);
      withSpark = true;
    } else {
      withSpark = false;
      pool = M.UNIVERSE.filter(function (s) {
        if (state.mkt === 'ALL') return true;
        if (state.mkt === 'US') return s.cur === 'USD';
        if (state.mkt === 'ETF') return s.type === 'etf';
        return s.market === state.mkt;
      }).slice(0, 60);
    }
    if (!pool.length){
      el.innerHTML = '<div class="empty">' + (state.tab === 'watch'
        ? '관심종목이 비어 있습니다.<br>검색 후 별을 눌러 추가하세요.' : '표시할 종목이 없습니다.') + '</div>';
      return;
    }
    el.innerHTML = pool.map(function (s) { return rowHtml(s, withSpark); }).join('');
    icons();
    /* 관심종목 스파크라인은 공공데이터 일봉이 있어야 그릴 수 있다 — 받은 뒤 다시 그린다 */
    if (withSpark){
      const need = pool.filter(function (s) { return M.needsDaily(s.code); }).map(function (s) { return s.code; });
      if (need.length) M.ensureMany(need, 4).then(function (n) {
        if (n && state.tab === 'watch' && !(QT.Screener && QT.Screener.cfg.on)) renderList();
      });
    }
  }
  function refreshRowPrices(){
    $$('#wl .wl-row').forEach(function (row) {
      const st = M.BY_CODE[row.dataset.code]; if (!st) return;
      const q = M.lightQuote(st.code); if (!q) return;
      const px = row.querySelector('[data-f="px"]'), ch = row.querySelector('[data-f="ch"]'), kw = row.querySelector('[data-f="krw"]');
      if (px) px.textContent = price(q.price, st.cur);
      if (ch){ ch.textContent = pct(q.rate); ch.className = 'ch num ' + cls(q.rate); }
      if (kw) kw.textContent = krwOf(q.price, st.cur) || '';
    });
  }

  /* ---------------- 자동완성 ---------------- */
  function renderAC(){
    const box = $('#ac'), q = state.q.trim();
    if (!q){ box.hidden = true; state.ac.open = false; $('#q').setAttribute('aria-expanded', 'false'); return; }
    const items = QT.Search.query(q, 12);
    state.ac.items = items; state.ac.sel = items.length ? 0 : -1;
    if (!items.length){
      box.innerHTML = '<div class="ac-empty">검색 결과가 없습니다.<br>종목명 · 초성(ㅅㅅㅈㅈ) · 코드(005930) · 티커(AAPL)로 검색해 보세요.</div>';
    } else {
      box.innerHTML = items.map(function (it, i) {
        const st = M.BY_CODE[it.code];
        const lq = st ? M.lightQuote(it.code) : null;
        const cur = it.cur, on = inWL(it.code);
        return '<div class="ac-item' + (i === 0 ? ' sel' : '') + '" role="option" data-code="' + it.code + '" data-i="' + i + '">' +
          '<div><div class="nm">' + QT.Search.highlight(it.name, q) + '</div>' +
            '<div class="meta"><span class="code">' + it.code + '</span><span class="chip">' + it.market + '</span>' +
            (it.type === 'etf' && it.market !== 'ETF' ? '<span class="chip">ETF</span>' : '') + '</div></div>' +
          '<div>' + (lq && lq.price != null
            ? '<div class="px">' + price(lq.price, cur) + '</div><div class="ch ' + cls(lq.rate) + '">' + pct(lq.rate) + '</div>'
            : '<div class="ch">—</div>') + '</div>' +
          '<button type="button" class="star' + (on ? ' on' : '') + '" data-star="' + it.code + '" aria-label="관심종목 ' + (on ? '해제' : '추가') + '"><i data-lucide="star"></i></button>' +
        '</div>';
      }).join('') +
      '<div class="ac-foot"><span>전체 ' + QT.Search.items.length.toLocaleString('ko-KR') + '종목 검색 · 별을 누르면 관심종목</span>' +
        '<span class="kbd-hint"><span class="kbd">↑↓</span> 이동 <span class="kbd">Enter</span> 선택</span></div>';
    }
    box.hidden = false; state.ac.open = true;
    $('#q').setAttribute('aria-expanded', 'true');
    icons();
  }
  function closeAC(){ $('#ac').hidden = true; state.ac.open = false; $('#q').setAttribute('aria-expanded', 'false'); }
  function moveAC(delta){
    const items = state.ac.items; if (!items.length) return;
    state.ac.sel = (state.ac.sel + delta + items.length) % items.length;
    $$('#ac .ac-item').forEach(function (el, i) { el.classList.toggle('sel', i === state.ac.sel); });
    const sel = $('#ac .ac-item.sel'); if (sel) sel.scrollIntoView({ block:'nearest' });
  }
  function pickAC(code){
    closeAC();
    $('#q').value = ''; state.q = '';
    select(code);
  }

  /* ---------------- 시세 헤더 ---------------- */
  /* 차트 데이터 출처 배지 — 공공데이터(금융위원회) · 토스증권 · 번들 · 시뮬레이션 */
  function sourceInfo(code, snap){
    const kx = M.krxMeta(), rs = M.realSource(code);
    if (state.tf === '1m' || state.tf === '5m'){
      return M.minuteSource(code) === 'toss'
        ? { text:'토스 실제 분봉', real:true, title:'토스증권 Open API 1분봉 + 실시간 체결입니다.' }
        : { text:'분봉 시뮬레이션', real:false, title:'일봉에서 만든 가상의 분봉입니다. 토스증권을 연결하면 실제 1분봉으로 바뀝니다.' };
    }
    const asOf = kx ? kx.basDt : '';
    const dailySource = kx && kx.source || '금융위원회 주식시세정보';
    if (rs === 'krx') return { text:dailySource.includes('네이버') ? '국내 정규장 일봉' : '공공데이터 일봉', real:true,
      title:dailySource + ' (' + asOf + ' 기준 · 수정주가). 금융위원회 게시 전에는 네이버 증권 종가로 보완합니다.' };
    if (rs === 'krx+toss') return { text:'국내 일봉 + 토스 실시간', real:true,
      title:dailySource + ' (' + asOf + '까지), 그 이후 거래일과 실시간 체결은 토스증권 Open API 입니다.' };
    const us = M.usMeta ? M.usMeta() : null;
    if (rs === 'us') return { text:'미국 일봉 (5년)', real:true, title:'네이버 증권 · Nasdaq 일봉 — S&P500 · NASDAQ-100 · 대표 종목 최대 5년치 (' + (us ? us.basDt : '') + ' 기준, 배포 때 갱신).' };
    if (rs === 'us+toss') return { text:'미국 일봉 + 토스 실시간', real:true, title:'과거 일봉은 네이버 증권 · Nasdaq 최대 5년치(' + (us ? us.basDt : '') + '까지), 그 이후 거래일과 실시간 체결은 토스증권 Open API 입니다.' };
    if (rs === 'toss') return { text:'토스증권 일봉', real:true, title:'토스증권 Open API 에서 방금 받은 실제 일봉입니다.' };
    if (snap && snap.real) return { text:'실제 일봉', real:true, title:'네이버 금융 / Yahoo Finance 에서 수집한 실제 일봉입니다.' };
    return { text:'시뮬레이션 경로', real:false, title:'최근 종가는 실제 값이며, 과거 경로는 시뮬레이션입니다.' };
  }
  /* 헤더 가격이 어느 날 값인지 — 공공데이터는 전 영업일 종가(T+1), 토스 연결 시 오늘 체결.
     '현재가'로 오해하지 않도록 거래일을 항상 적는다 */
  const MKT_DAY = {};
  function marketToday(us){
    const tz = us ? 'America/New_York' : 'Asia/Seoul';
    const f = MKT_DAY[tz] || (MKT_DAY[tz] = new Intl.DateTimeFormat('en-CA', { timeZone:tz, year:'numeric', month:'2-digit', day:'2-digit' }));
    return f.format(new Date());
  }
  function liveToday(st, b){
    return feedMode() === 'live' && new Date(b.t).toISOString().slice(0, 10) === marketToday(st.cur === 'USD');
  }
  function asOfText(st){
    const d = M.daily(st.code), b = d[d.length - 1];
    if (!b) return '';
    if (feedMode() === 'mock') return '모의 시세 — 실제 가격이 아닙니다';
    if (!M.isReal(st.code)) return '수집된 최근 종가 기준';
    return dayLabel(b.t) + (liveToday(st, b) ? ' · 실시간 체결' : ' 종가 기준') + (st.cur === 'USD' ? ' · 미국 현지 날짜' : '');
  }
  /* 분석 카드 부제 — 어느 거래일 데이터까지 반영했는지 (09.28 (월) 종가 기준) */
  function basisText(st){
    const d = M.daily(st.code), b = d[d.length - 1];
    if (!b) return '—';
    return dayLabel(b.t).slice(5) + (liveToday(st, b) ? ' 실시간' : ' 종가') + ' 기준';
  }
  function renderQuote(){
    const st = M.BY_CODE[state.code], snap = M.snapshot(state.code);
    if (!snap || M.needsDaily(state.code)) return;          // 공공데이터 일봉을 받는 중 — loadSymbol 이 다시 그린다
    $('#q-name').textContent = st.name;
    $('#q-code').textContent = st.code + (st.en ? ' · ' + st.en : '');
    $('#q-market').textContent = st.market;
    const sector = $('#q-sector');
    sector.textContent = st.sector || (st.type === 'etf' ? 'ETF' : st.cur === 'USD' ? '미국 주식' : '국내 주식');
    const src = $('#q-src'), info = sourceInfo(state.code, snap);
    src.textContent = info.text;
    src.dataset.kind = info.real ? 'real' : 'sim';
    src.title = info.title;
    if (feedMode() === 'static') $('#live-tag-time').textContent = lastBarDay();

    const p = $('#q-price'), d = $('#q-delta'), fx = $('#q-fx');
    p.textContent = price(snap.price, st.cur);
    p.className = 'now num ' + cls(snap.rate);
    const krw = krwOf(snap.price, st.cur);
    if (krw){
      fx.hidden = false;
      fx.textContent = krw + '  ·  $1 = ' + Math.round(FX.rate).toLocaleString('ko-KR') + '원' + (FX.stale ? ' (캐시)' : '');
      fx.title = 'ID 환율 출처: ' + FX.source + (FX.quotedAt ? ' · 기준 ' + FX.quotedAt : '');
    } else fx.hidden = true;
    d.className = 'dt num ' + cls(snap.rate);
    d.innerHTML = '<i data-lucide="' + (snap.rate > 0 ? 'trending-up' : snap.rate < 0 ? 'trending-down' : 'minus') + '"></i>' +
      signed(snap.diff, st.cur) + ' (' + pct(snap.rate) + ')';
    $('#q-asof').textContent = asOfText(st);
    $('#s-open').textContent = price(snap.open, st.cur);
    $('#s-high').textContent = price(snap.high, st.cur);
    $('#s-low').textContent = price(snap.low, st.cur);
    $('#s-vol').textContent = vol(snap.volume);
    const all = M.daily(state.code), daily = all.slice(QT.Indicators.yearStart(all));   // 달력 기준 52주
    let h = -Infinity, l = Infinity;
    daily.forEach(function (b) { if (b.h > h) h = b.h; if (b.l < l) l = b.l; });
    $('#s-52').textContent = price(h, st.cur) + ' · ' + price(l, st.cur);
    icons();
  }

  /* ---------------- 용어 설명 (? 버튼) ---------------- */
  const GLOSS = {
    score:'종합 점수: 추세 · 모멘텀 · 거래량 지표를 −100~+100으로 합산합니다. 추세가 뚜렷할 때(ADX 높음)는 추세 지표 비중을, 횡보장에서는 과매수·과매도 지표 비중을 높입니다. 여기에 캔들(연속 음봉 · 양봉, 긴 꼬리, 장악형, 장대봉)과 추세추종(이동평균선 크로스 · 20일 채널 돌파) 신호를 각각 최대 ±10점 더합니다. 소속 지수가 급락 중이면 점수를 +54(매수)로 제한합니다. 등급은 지금의 추세 상태를 요약한 것이며 수익 예측이 아닙니다 — 과거 검증에서 등급과 10거래일 뒤 수익률 사이에 통계적으로 유의한 관계는 없었습니다.',
    pos:'내 포지션: 입력한 평단가를 기준으로 손절선(평단가 − 2 ATR)과 익절선(평단가 + 3 ATR)을 긋고, 현재가가 손절선 이하면 매도·손절, 익절선 이상이면 매도·익절, 그 사이면 보유로 표시합니다. ATR은 최근 14일의 하루 평균 변동폭이라, 많이 움직이는 종목은 폭이 넓고 덜 움직이는 종목은 좁습니다(배수는 아래에서 조정). 보호선은 평단가를 처음 확인한 때의 확정 ATR로 고정하고, 실시간 체결이나 그 다음 거래일부터의 마감 일봉 저가가 한 번이라도 손절선 이하로 내려가면 그 기록을 유지합니다(일봉으로 찾은 이탈은 장중 시각을 모릅니다). 추가 매수 가능은 ① 종합 의견이 매수 이상 ② 시장 급락 · 지속 하락이 아님 ③ 시세 · 시장 데이터 확인 ④ 손실 · 현금 한도 안에서 1주 이상 ⑤ 익절선까지 남은 폭이 손절선까지보다 큼, 다섯 가지를 모두 만족할 때만 나옵니다. 차트로 계산하는 종합 의견 등급은 평단가와 무관하게 그대로입니다. 과거 검증(국내 종목 · 상승장 구간)에서 기본 배수는 20거래일 안에 손절선에 먼저 닿은 경우 39%, 익절선 40%였고 평균 손익은 선 없이 그냥 보유한 것보다 낮았습니다 — 수익을 늘리는 규칙이 아니라 한 번의 손실 · 이익 폭을 미리 정해 두는 규칙입니다. 이 브라우저에만 저장됩니다.',
    market:'시장 반영: 종목 지표는 그 종목의 차트만 보기 때문에 시장 전체가 무너지는 날을 알 수 없습니다. 그래서 소속 지수(코스피 · 코스닥 종목은 해당 지수, 미국 종목은 나스닥 종합 · S&P 500 편입 종목은 S&P 500)가 하루 −2% 이하이거나 3거래일 누적 −3% 이하이면 시장 급락으로 보고 강력 매수를 내지 않습니다(점수 상한 +54). 국내 종목 과거 검증에서 강력 매수 종목이 다음 날 −5% 이상 빠진 비율이 평소 9%, 시장 급락 때 20%였습니다. 다만 10거래일 뒤 수익률은 낮지 않았습니다 — 하락 예측이 아니라 변동폭이 커진다는 경고이므로 매도로 내리지는 않습니다. ETF는 적용하지 않습니다.',
    rsi:'RSI(상대강도지수): 최근 14일 상승폭과 하락폭의 비율(0~100). 70 이상 과매수, 30 이하 과매도. 강한 상승 추세에서는 70 이상이 오래 이어지기도 합니다.',
    macd:'MACD: 12일과 26일 지수이동평균의 차이. 시그널선(9일 평균)을 위로 뚫으면 상승 힘이 붙는 것, 아래로 뚫으면 힘이 빠지는 것으로 봅니다.',
    bb:'볼린저 밴드: 20일 평균 ± 표준편차×2. 주가는 대부분(실제 일봉 기준 약 90%) 밴드 안에서 움직이며, 밴드가 좁아지면 곧 큰 움직임이 나올 가능성이 큽니다.',
    adx:'ADX: 추세의 "세기"(0~100). 25 이상이면 추세가 뚜렷하고 20 이하면 횡보입니다. 방향은 +DI(상승 힘)와 −DI(하락 힘) 중 큰 쪽으로 판단합니다.',
    mfi:'MFI(자금흐름지수): 거래량까지 반영한 RSI. 80 이상은 돈이 과하게 몰린 과열, 20 이하는 빠져나간 침체로 봅니다.',
    obv:'OBV: 오른 날의 거래량은 더하고 내린 날은 빼서 누적한 값. 주가보다 먼저 방향을 바꾸는 경우가 많아 수급 확인에 씁니다.',
    ma:'이동평균선: 최근 N일 종가의 평균. 20일(약 한 달)·50일·200일(약 1년)선이 짧은 것부터 위에 놓이면 정배열(상승 추세)입니다.',
    stoch:'스토캐스틱: 최근 14일 가격 범위에서 현재가가 어디쯤인지(0~100). 80 이상 과열, 20 이하 침체.',
    candle:'캔들 신호: 최근 3봉의 모양을 종합 점수에 최대 ±10점 더합니다. 음봉(양봉)이 3개 이상 이어지는지, 긴 위꼬리(위에서 판 물량) · 긴 아래꼬리(아래에서 산 물량), 앞 봉을 덮는 장악형, 꼬리 없는 장대봉을 봅니다. 20일선 위의 연속 음봉이나 상승 뒤의 위꼬리처럼 흐름이 바뀌는 자리에서 더 크게 반영합니다. 과거 검증에서 이 신호들이 이후 수익률을 가른다는 통계적 증거는 없었습니다 — 방향은 통상적인 해석을 따른 참고 정보입니다.',
    follow:'추세추종 신호: 추세가 새로 시작됐다고 보는 사건을 종합 점수에 최대 ±10점 더합니다. 20·50일선 골든 · 데드크로스(20봉에 걸쳐 약해짐), 50·200일선 크로스(60봉), 종가의 20일 고점 돌파 · 저점 이탈(10봉)입니다. 횡보장(ADX 낮음)에서는 속임수로 끝나는 일이 잦아 절반까지 줄여 반영합니다. 과거 검증에서 이 신호들이 이후 수익률을 가른다는 통계적 증거는 없었습니다.',
    cross:'골든크로스: 짧은 이동평균이 긴 이동평균을 위로 뚫는 것(상승 신호). 반대로 아래로 뚫으면 데드크로스입니다.',
    div:'다이버전스: 주가와 지표가 반대로 움직이는 현상. 추세가 힘을 잃고 있다는 경고로 자주 쓰입니다.',
    pivot:'피봇: 직전에 끝난 거래일의 고가·저가·종가로 계산한 다음 거래일의 저항(R)·지지(S) 기준선입니다. 종가 데이터(전 영업일까지)를 볼 때는 마지막 거래일이 기준이고, 실시간으로 오늘 봉이 움직이는 중에는 전날이 기준입니다. 주봉·월봉에서는 직전에 끝난 주·월이 기준입니다.',
    quality:'분석 신뢰도: 예측이 맞을 확률이 아니라, 지표를 계산한 일봉 데이터가 믿을 만한지를 뜻합니다. 실제 일봉이 아닌 시뮬레이션 경로, 거래정지·무거래, 상장 직후(봉 부족), 하루 ±30%를 넘는 급변이 있으면 낮아집니다. 낮음이면 투자 의견과 목표가를 내지 않습니다.',
    mtf:'시간대별 비교: 같은 종목을 일봉·주봉·월봉으로 따로 분석합니다. 세 시간대가 같은 방향이면 추세의 신뢰도가 높습니다.',
    bt:'백테스트: 같은 계산을 이 종목의 과거 날짜마다 적용해, 비슷한 신호 뒤 실제 주가가 어떻게 움직였는지 집계한 값입니다. 매일 뽑은 표본은 10거래일 구간이 서로 겹쳐 같은 움직임을 여러 번 세므로, 겹치지 않는 표본 수로 오차를 계산해 아무 날이나 샀을 때(기저)와 통계적으로 유의하게(95%) 다를 때만 잘 맞았다 / 안 맞았다고 표시합니다. 과거 성과가 미래를 보장하지는 않습니다.',
    fng:'공포 & 탐욕 지수(CNN): 미국 증시의 투자 심리를 0~100으로 나타냅니다. 25 미만 극심한 공포 · 45 미만 공포 · 55 이하 중립 · 75 이하 탐욕 · 그 이상 극심한 탐욕. 극단적인 공포는 저가 매수 기회, 극단적인 탐욕은 과열 경고로 보는 역발상 지표로도 씁니다.',
    krs:'국장 심리지수(QUANT 자체 계산): 코스피 125일선 괴리 · 52주 위치 · RSI · 20일 변동성 · 원/달러 20일 변화 · 코스닥 상대강도를 최근 1년 분포 대비 백분위(0~100)로 바꿔 평균했습니다. 단계 기준은 CNN 지수와 같습니다(25 · 45 · 55 · 75).',
    signal:'종합 매수 신호: 기술 점수(이동평균선 방향 · RSI · MACD · 피봇 저항 돌파, 각 25점)와 재무 점수(업종 대비 PER · PBR, ROE 10% 이상, 영업이익 전년 대비 증가, 각 25점)를 반씩 합친 0~100점입니다. 기술 점수에는 캔들 · 추세추종 신호를 최대 ±10점 가감합니다. 80점 이상 강력 매수 · 65~79 매수 · 45~64 중립 · 30~44 매도 · 30 미만 강력 매도. 재무 건전성이 낮으면 재무 점수에서 최대 10점을 뺍니다. 소속 지수가 급락 중(하루 −2% 이하 · 3거래일 −3% 이하)이면 기술 · 종합 점수를 79점(매수)으로 제한합니다.',
    per:'PER(주가수익비율): 주가 ÷ 최근 4분기 주당순이익. 이익 대비 몇 배에 거래되는지를 뜻하며, 같은 업종 평균보다 낮으면 상대적으로 싸다고 봅니다.',
    fper:'선행 PER: 주가 ÷ 증권사들이 예상한 올해(회계연도) 주당순이익. 현재 PER보다 낮으면 앞으로 이익이 늘 것으로 기대된다는 뜻입니다.',
    pbr:'PBR(주가순자산비율): 주가 ÷ 주당순자산. 1배 미만이면 회사가 가진 순자산보다 싸게 거래되는 상태입니다. 다만 이익을 못 내는 회사는 계속 싸게 머물 수 있습니다.',
    roe:'ROE(자기자본이익률): 순이익 ÷ 자기자본. 주주 돈으로 1년에 몇 %를 벌었는지로, 10% 이상이면 양호, 15% 이상이면 우수로 봅니다.',
    ev:'EV/EBITDA: 기업가치(시가총액 + 순차입금) ÷ 세금·이자·감가상각 전 영업이익. 회사를 통째로 살 때 현금창출력의 몇 년치인지를 뜻하며, 낮을수록 싸다고 봅니다.',
    dy:'배당수익률: 주당배당금 ÷ 현재가. 주식을 사서 1년간 받는 배당금 비율입니다.',
    peg:'PEG: PER ÷ 이익 성장률(%). 1 미만이면 성장 속도에 비해 주가가 싸다고 봅니다.',
    fcf:'FCF 수익률: 잉여현금흐름(영업현금흐름 − 설비투자) ÷ 시가총액. 회사가 실제로 남긴 현금이 주가 대비 얼마나 되는지입니다.',
    health:'재무 건전성: 부채비율(30) · 이자보상배율(30) · 유보율(20) · 유동비율(20)을 점수화했습니다. 80점 이상 매우 안정 · 65 안정 · 45 보통 · 30 주의 · 그 아래 위험. 금융업은 부채비율 · 이자보상배율을 제외합니다.',
    debt:'부채비율: 부채 ÷ 자기자본. 100% 이하면 안정적, 200%를 넘으면 빚 부담이 큰 편입니다(업종에 따라 다름).',
    icr:'이자보상배율: 영업이익 ÷ 이자비용. 1배 미만이면 영업으로 번 돈으로 이자도 못 내는 상태, 3배 이상이면 안정적입니다.',
    reserve:'유보율: (이익잉여금 + 자본잉여금) ÷ 자본금. 회사가 벌어서 쌓아 둔 돈이 자본금의 몇 배인지로, 높을수록 위기 대응 여력이 큽니다.',
    fair:'적정주가: ① PER 밴드(과거 5년 PER 분포 × 기준 EPS) ② PBR 밴드(과거 PBR 분포 × BPS) ③ S-RIM(자기자본 + 초과이익의 현재가치) ④ DCF(잉여현금흐름 할인)를 가중평균했습니다. 모델이 맞지 않는 경우(예: 적자, 현금흐름 불안정, 자본 대비 이익이 과도)는 제외합니다.',
    sepa:'SEPA(Specific Entry Point Analysis): 마크 미너비니의 성장주 매매 방법입니다. ① 주가가 장기 상승 추세(2단계)에 있고 시장보다 강한 종목만 고르고(Trend Template) ② 변동이 줄어든 베이스의 고점(피봇)을 거래량과 함께 넘는 순간에 사며 ③ 손실은 −7~8%에서 짧게 끊고 이익은 길게 가져갑니다. 이 탭은 그 기술 조건을 단순한 규칙으로 옮긴 참고 판정이며 실적 조건은 판정에 넣지 않습니다. 매수 시점 · 돌파 대기 · 관찰 · 추격 금지 · 돌파 실패 · 조건 미충족으로 표시합니다.',
    tt:'Trend Template: 미너비니가 매수 후보를 거르는 8가지 추세 조건입니다. 주가가 50 · 150 · 200일선 위에 있고 이평선이 50 > 150 > 200 순서이며, 200일선이 1개월 이상 오르고, 52주 저가보다 30% 이상 높고 52주 고가에서 25% 이내이며, 상대강도(RS)가 70 이상이어야 합니다. 하나라도 빠지면 후보에서 제외합니다.',
    rs:'상대강도(RS): 최근 1년 수익률(최근 3개월에 40%, 나머지 3개 분기에 20%씩 가중)을 국내 주식 전 종목과 비교한 순위로 1~99입니다. 70이면 상위 30%입니다. 국내 전 종목 순위표는 배포할 때 공공데이터 일봉으로 만들며, 순위표가 없거나 해외 종목이면 소속 지수보다 강한지로 대신 판단합니다.',
    vcp:'VCP · 피봇: 상승 추세 중 주가가 쉬어 가며 흔들림(변동폭)이 점점 줄어드는 구간을 베이스라 하고, 그 고점을 피봇이라 합니다. 이 탭은 최근 30거래일 고점을 피봇으로, 30일 깊이 25% 이하 · 최근 10일 변동폭 10% 이하를 좁은 베이스로 봅니다. 종가가 피봇을 넘고 거래량이 50일 평균의 1.4배 이상이면 돌파이며, 피봇부터 +5%까지가 매수 구간입니다. 그보다 오르면 추격 매수로 봅니다. 실제 VCP는 수축 모양을 사람이 판단하므로 이 값은 근사입니다.',
    sepaStop:'SEPA 손절: 매수가에서 −7~8%에 닿으면 이유를 따지지 않고 팔고, 최대 −10%를 넘기지 않는 것이 원칙입니다. 변동성이 큰 종목은 하루 흔들림만으로도 7%에 닿을 수 있어, ATR 대비 손절 폭을 함께 보여 줍니다. 국내 일봉 과거 검증에서는 변동성이 큰 장에서 −10% 손절이 −7%보다 나았습니다. 이익 쪽은 고정 목표 없이 종가가 50일선 아래로 내려갈 때 파는 추적 청산이 국내 · 미국 검증 모두에서 성과의 대부분을 만들었습니다(고정 익절로 바꾸면 거래당 평균이 크게 줄었음).',
    sepaEarn:'SEPA 실적 조건: 미너비니는 최근 분기 EPS · 매출이 크게 늘고(흔히 +25% · +20% 이상) 이익률이 좋아지는 기업을 찾습니다. 이 카드는 수집된 재무로 그 조건을 참고로 보여 줄 뿐 판정에는 넣지 않습니다. 해외 종목은 분기 EPS · 전년 동기 자료가 없어 일부 항목을 확인할 수 없습니다.',
    watchboard:'내 관심종목 한눈에: 관심종목과 평단가를 넣은 보유 종목을 한 표로 모았습니다. AI 분석 의견은 종목 화면 상단의 차트 종합 의견(−100~+100, 18점 이상 매수 · −18점 이하 매도)과 같고, 시장 급락 · 지속 하락이나 데이터 지연이면 매수 의견 대신 신규 매수 보류로 표시합니다. 종합 매수 신호는 기술 50% + 재무 50%(0~100), SEPA는 마크 미너비니 방식 판정, 내 포지션은 평단가 기준 손절선 · 익절선 판단입니다. 실제로 팔라는 신호는 내 포지션의 매도 · 손절 / 매도 · 익절뿐이며, 의견의 매도 등급은 점수가 낮다는 뜻입니다.'
  };
  /* 용어 설명 '?' → 주식 공부의 해당 주제 (assets/learn/data-*.js 의 id) */
  const LEARN_OF = {
    score:'ta', candle:'candlepat', follow:'trend', market:'riskreturn', pos:'stoploss', rsi:'rsi', macd:'macd', bb:'bb', adx:'adx', mfi:'volind', obv:'volind', ma:'ma', stoch:'stoch', cross:'cross', div:'div',
    pivot:'pivot', mtf:'trend', bt:'backtest', fng:'sentiment', krs:'sentiment', per:'per', fper:'per', pbr:'pbr', roe:'roe', ev:'ev',
    dy:'dividend', peg:'peg', fcf:'cashflow', health:'health', debt:'health', icr:'health', reserve:'health', fair:'dcf'
  };
  function tip(k){
    return GLOSS[k] ? '<button type="button" class="tip" aria-label="용어 설명" data-tip="' + GLOSS[k] + '"' +
      (LEARN_OF[k] ? ' data-learn="' + LEARN_OF[k] + '"' : '') + '>?</button>' : '';
  }
  (function initTips(){
    const box = document.createElement('div');
    box.className = 'tipbox'; box.setAttribute('role', 'tooltip'); box.hidden = true;
    document.body.appendChild(box);
    let owner = null, hideT = 0;
    function show(btn){
      clearTimeout(hideT);
      owner = btn; box.textContent = btn.dataset.tip; box.hidden = false;
      if (btn.dataset.learn && QT.Learn){
        const more = document.createElement('button');
        more.type = 'button'; more.className = 'tip-more'; more.dataset.learn = btn.dataset.learn;
        more.textContent = '주식 공부에서 자세히 보기 →';
        box.appendChild(more);
      }
      const r = btn.getBoundingClientRect(), w = Math.min(280, window.innerWidth - 24);
      box.style.width = w + 'px';
      const left = Math.max(12, Math.min(window.innerWidth - w - 12, r.left + r.width / 2 - w / 2));
      box.style.left = left + 'px';
      const below = r.bottom + 8, h = box.offsetHeight;
      box.style.top = (below + h > window.innerHeight - 8 ? r.top - h - 8 : below) + 'px';
    }
    function hide(){ clearTimeout(hideT); owner = null; box.hidden = true; }
    /* 마우스를 '?' 에서 설명 상자(자세히 보기 버튼)로 옮길 틈을 준다 */
    function hideSoon(){ clearTimeout(hideT); hideT = setTimeout(hide, 240); }
    document.addEventListener('click', function (e) {
      const more = e.target.closest('.tip-more');
      if (more){ const id = more.dataset.learn; hide(); openLearn(id); return; }
      const b = e.target.closest('.tip');
      if (b){ e.stopPropagation(); show(b); return; }           // 마우스 오버로 이미 열려 있어도 닫지 않음
      if (!e.target.closest('.tipbox')) hide();
    });
    document.addEventListener('mouseover', function (e) {
      if (!e.target.closest) return;
      const b = e.target.closest('.tip');
      if (b){ if (b !== owner) show(b); else clearTimeout(hideT); }
      else if (e.target.closest('.tipbox')) clearTimeout(hideT);
    });
    document.addEventListener('mouseout', function (e) { if (e.target.closest && e.target.closest('.tip, .tipbox') && owner) hideSoon(); });
    window.addEventListener('scroll', hide, true);
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') hide(); });
  })();

  /* ---------------- 시장(소속 지수) 반영 ---------------- */
  function benchOf(st){ return QT.Markets && QT.Markets.benchmark ? QT.Markets.benchmark(st) : null; }
  /* 코스닥 −4.8% · 3일 −7.7% */
  function mktText(m){ return m.name + ' ' + pct1(m.d1) + (m.d3 != null ? ' · 3일 ' + pct1(m.d3) : ''); }
  function mktDay(m){ const d = String(m.day); return d.slice(4, 6) + '.' + d.slice(6, 8); }
  /* 게이지 아래 한 줄 — 평소에는 지수 등락만, 급락이면 등급을 낮춘 사실까지 */
  function paintMarket(a){
    const mk = a.quality.level === 'low' ? null : a.market, el = $('#verdict-mkt');
    el.hidden = !mk;
    if (mk) el.innerHTML = '<span class="mkt-chip' + (mk.risk ? ' risk' : '') + '">' + (mk.risk ? '시장 급락' : '시장') + '</span>' +
      '<span>' + mktText(mk) + ' <small>' + mktDay(mk) + '</small>' +
      (a.capped ? ' — 종목 점수는 <b>' + a.ownVerdict + '</b>이지만 <b>' + a.verdict + '</b>로 낮췄습니다' : '') + '</span>' + tip('market');
  }

  /* ---------------- 내 포지션 (평단가 기준 — core/position.js) ----------------
     평단가 · 수량은 이 브라우저(localStorage)에만 저장한다. 손절 · 익절 배수는 모든 종목 공통 */
  const POS_KEY = 'qt.pos.v1', POS_COLOR = '#7A5AF8', PN = QT.Position;
  const pos = (function () {
    const d = { rule:{ stop:PN.RULE.stop, take:PN.RULE.take }, items:{} };
    try {
      const s = JSON.parse(localStorage.getItem(POS_KEY));
      if (s && s.items) d.items = s.items;
      if (s && s.rule){ d.rule.stop = PN.mult(s.rule.stop, d.rule.stop); d.rule.take = PN.mult(s.rule.take, d.rule.take); }
    } catch (e) {}
    return d;
  })();
  function savePos(){ try { localStorage.setItem(POS_KEY, JSON.stringify(pos)); } catch (e) {} }
  let posEdit = null, posShown = null;               // 입력 중인 종목 · 마지막으로 그린 내용 (실시간 틱마다 입력창을 다시 그리지 않는다)
  /* 변동폭(ATR)은 실제 일봉에서 나와야 한다 — 분석 신뢰도가 낮으면(시뮬레이션 · 거래정지 · 봉 부족) 판단하지 않는다 */
  function posOf(st, a){
    const it = pos.items[st.code];
    if (!it || !a) return null;
    const d = a.daily, daily = M.daily(st.code);
    const atr = d.ind.atr[daily.length - (d.open ? 2 : 1)];
    const mock = !!(M.liveState(st.code) && M.liveState(st.code).mode === 'mock');
    if (a.quality.level !== 'low' && !mock && PN.protect(it, atr, pos.rule)) savePos();
    if (!it.protection) return null;
    if (!mock && M.isReal(st.code) && PN.observeBars(it, d.open ? daily.slice(0, -1) : daily)) savePos();
    const permission = QT.Signal.entry(st, daily, d.market);
    if (a.quality.level === 'low') permission.allowed = false;
    return PN.judge({ avg:it.avg, qty:it.qty, price:d.price, atr:it.protection.atr, score:d.open ? QT.Scoring.at(daily, d.ind, daily.length - 2).score : d.score, market:d.market, rule:pos.rule,
      protection:it.protection, entry:permission, etf:st.type === 'etf', riskBudget:it.riskBudget, cash:it.cash });
  }
  /* 실시간 체결로 잡은 이탈은 시각까지, 마감 일봉 저가로 잡은 이탈은 거래일과 저가만 (장중 시각 · 순서는 모름) */
  function ymdDot(t){ const d = new Date(t); return d.getFullYear() + '.' + pad2(d.getMonth() + 1) + '.' + pad2(d.getDate()); }
  function breachText(b, cur){
    if (!b.daily) return price(b.price, cur) + ' · ' + hhmmss(b.ts);
    const d = new Date(b.ts);
    return (d.getUTCMonth() + 1) + '/' + d.getUTCDate() + ' 일봉 저가 ' + price(b.low, cur) + ' · 장중 시각 미상';
  }
  function numIn(s){ const v = parseFloat(String(s == null ? '' : s).replace(/[^0-9.]/g, '')); return isFinite(v) && v > 0 ? v : null; }
  function posForm(st, it){
    return '<form class="pn-form" id="posn-form" autocomplete="off">' +
      '<label><span>평단가</span><input id="posn-avg" inputmode="decimal" placeholder="' + (st.cur === 'USD' ? '예: 182.50' : '예: 65,000') + '" value="' + (it ? plain(it.avg, st.cur) : '') + '"><em>' + (st.cur === 'USD' ? '달러' : '원') + '</em></label>' +
      '<label><span>수량</span><input id="posn-qty" inputmode="decimal" placeholder="선택" value="' + (it && it.qty ? it.qty : '') + '"><em>주</em></label>' +
      '<label><span>이 종목 최대 계획손실 (' + st.cur + ')</span><input id="posn-risk" inputmode="decimal" value="' + (it && it.riskBudget || '') + '"></label>' +
      '<label><span>추가 매수 현금 한도 (' + st.cur + ')</span><input id="posn-cash" inputmode="decimal" value="' + (it && it.cash || '') + '"></label>' +
      '<button type="submit" class="pn-btn primary">저장</button>' + (it ? '<button type="button" class="pn-btn" data-act="cancel">취소</button>' : '') + '</form>' +
      '<p class="pn-hint">보유 종목의 평단가를 넣으면 그 가격을 기준으로 손절선 · 익절선과 매도 · 추가 매수 판단을 보여 줍니다. 종합 의견 등급은 그대로 함께 표시합니다. 보호선은 처음 확인한 확정 ATR로 고정합니다. 손실·현금 한도를 입력하면 추가 가능 수량을 계산하며 비용·갭 손실은 별도입니다. 이 브라우저에만 저장됩니다.' + tip('pos') + '</p>';
  }
  function posCtl(){
    const step = function (k, name) {
      return '<span class="pn-step">' + name + '<button type="button" data-act="' + k + '-" aria-label="' + name + ' 배수 줄이기">−</button><b class="num">' + pos.rule[k] + '</b>' +
        '<button type="button" data-act="' + k + '+" aria-label="' + name + ' 배수 늘리기">+</button>ATR</span>';
    };
    return '<div class="pn-ctl">' + step('stop', '손절') + step('take', '익절') + '<span class="pn-sp"></span>' +
      '<button type="button" class="pn-btn" data-act="edit">평단가 수정</button><button type="button" class="pn-btn" data-act="del">삭제</button></div>';
  }
  function renderPosition(st, a){
    const el = $('#posn'), it = pos.items[st.code];
    if (posEdit && posEdit !== st.code) posEdit = null;
    if (!it || posEdit){
      const key = 'form|' + st.code + '|' + !!it;
      if (posShown !== key){ el.innerHTML = posForm(st, it); posShown = key; $('#posn-sub').textContent = '평단가 기준'; }
      return;
    }
    const j = posOf(st, a), cur = st.cur;
    let html;
    if (!j){
      const pr = it.protection, breach = pr && pr.breach;
      const why = pr && !PN.valid(pr)
        ? '저장된 손절선 ' + price(pr.stop, cur) + '이 익절선 ' + price(pr.take, cur) + ' 이상이라 판단할 수 없습니다. 삭제 후 다시 등록하면 지금 평단가로 새 보호선을 긋습니다.'
        : pr ? '현재가 또는 변동폭(ATR)을 확인할 수 없어 판단하지 않습니다.'
        : a ? '이 종목은 일봉 데이터를 믿기 어려워 변동폭(ATR)으로 손절선 · 익절선을 긋지 않습니다.' : '시세 데이터가 없어 판단할 수 없습니다.';
      html = '<div class="pn-head"><span class="pchip ' + (breach ? 'cut' : 'hold') + '">' + (breach ? '손절 이탈 기록' : '판단 보류') + '</span><p>평단가 <b>' + price(it.avg, cur) + '</b>' + (it.qty ? ' · ' + it.qty.toLocaleString('ko-KR') + '주' : '') + ' — ' + why +
        (breach ? ' 이전에 손절선 이탈을 확인했습니다(' + breachText(breach, cur) + '). 실제 매도·체결 여부를 확인하세요.' : '') + '</p></div>' + posCtl();
    } else {
      const d = a.daily, t = a.targets, inside = j.action === 'add' || j.action === 'hold';
      const say = j.action === 'cut' ? '저장한 손절선 이탈을 확인했습니다. 실제 매도·체결 여부를 확인하세요.'
        : j.action === 'take' ? '현재가가 저장한 <b>익절선</b> 위입니다.'
        : (j.action === 'add' ? '손절선과 익절선 사이이고 추가 매수 조건을 모두 충족합니다.' : '손절선과 익절선 사이입니다.') +
          (j.near === 'stop' ? ' <b>손절선까지 ' + pct1(j.stop.pct) + '</b> 남았습니다.' : j.near === 'take' ? ' <b>익절선까지 ' + pct1(j.take.pct) + '</b> 남았습니다.' : '') +
          (j.over ? ' <b class="down">손절 시 계획손실이 이 종목 예산보다 ' + price(j.over.amount, cur) + ' 큽니다</b>' + (j.over.fitQty != null ? ' — 지금 보호선으로 예산 안에 드는 수량은 ' + j.over.fitQty.toLocaleString('ko-KR') + '주입니다.' : '.') : '');
      const mark = Math.max(0, Math.min(100, j.pos * 100)), av = j.avgPos * 100;
      /* 선을 이미 지났으면 '현재가에서 +5%' 가 아니라 얼마나 지났는지로 쓴다 */
      const gap = function (line, word) { return '현재가가 ' + Math.abs((j.price / line.v - 1) * 100).toFixed(1) + '% ' + word; };
      const stopNote = j.breach ? '최초 이탈 ' + breachText(j.breach, cur) :j.action === 'cut' ? gap(j.stop, '아래') : '현재가에서 ' + pct1(j.stop.pct);
      const takeNote = j.action === 'take' ? gap(j.take, '위') : '현재가에서 ' + pct1(j.take.pct);
      const condText = {
        trend:'종합 의견이 매수 이상 <span class="muted">(지금 ' + d.verdict + ')</span>',
        market:d.market ? '시장 급락·지속 하락이 없고 지수 확인됨' : st.type === 'etf' ? 'ETF · 비교 지수 없음 (신규 매수 판정과 같이 시장 조건 제외)' : '시장 지수 확인 필요',
        data:'시세와 시장 데이터 확인 <span class="muted">' + QT.Signal.entry(st, M.daily(st.code), d.market).reasons.join(' · ') + '</span>',
        budget:'보유 위험·현금 한도 충족 · 추가 가능 ' + j.addQty + '주 <span class="muted">(손절선보다 ' + j.gap + ' ATR 낮게 팔리는 경우까지 예산에 넣은 수량 · 손절선 체결 가정 시 ' + j.addQtyAtStop + '주 · 비용 전)</span>',
        room:'익절선까지 남은 폭이 손절선까지보다 큼 <span class="muted">(' + pct1(j.take.pct) + ' 대 ' + pct1(j.stop.pct) + ')</span>'
      };
      html = '<div class="pn-head"><span class="pchip ' + j.tone + '">' + j.label + '</span><p>' + say + tip('pos') + '</p></div>' +
        '<div class="pn-stats">' +
          '<div><span>평단가' + (j.qty ? ' · ' + j.qty.toLocaleString('ko-KR') + '주' : '') + '</span><b class="num">' + price(j.avg, cur) + '</b></div>' +
          '<div><span>현재가</span><b class="num">' + price(j.price, cur) + '</b></div>' +
          '<div><span>수익률</span><b class="num ' + cls(j.pnl) + '">' + pct(j.pnl) + '</b><small class="num">' + (j.pnlAtr > 0 ? '+' : j.pnlAtr < 0 ? '−' : '') + Math.abs(j.pnlAtr).toFixed(1) + ' ATR</small></div>' +
          (j.amount != null ? '<div><span>평가손익</span><b class="num ' + cls(j.amount) + '">' + signed(j.amount, cur) + '</b></div>' : '') +
        '</div>' +
        '<div class="pn-bar" aria-hidden="true"><i class="lo" style="width:' + av + '%"></i><i class="hi" style="left:' + av + '%"></i>' +
          '<span class="av" style="left:' + av + '%"></span><span class="mk' + (j.pos < 0 || j.pos > 1 ? ' out' : '') + '" style="left:' + mark + '%"></span></div>' +
        '<div class="pn-lines">' +
          '<div><span>손절선</span><b class="num">' + (j.stop.v > 0 ? price(j.stop.v, cur) : '—') + '</b><small class="num">평단 ' + pct1(j.stop.pctAvg) + ' · ' + stopNote + '</small></div>' +
          '<div><span>익절선</span><b class="num">' + price(j.take.v, cur) + '</b><small class="num">평단 ' + pct1(j.take.pctAvg) + ' · ' + takeNote + '</small></div>' +
        '</div>' +
        (j.loss.stop != null ? '<p class="sum-note">손절선에서 팔면 평단 대비 <b class="num">' + price(j.loss.stop, cur) + '</b> 손실' +
          (j.loss.giveBack > 0 ? ' · 지금 평가액 대비 <b class="num">' + price(j.loss.giveBack, cur) + '</b> 감소' : '') +
          ' · 손절선보다 ' + j.gap + ' ATR 낮게 팔리면 평단 대비 <b class="num">' + price(j.loss.stress, cur) + '</b> 손실' +
          (it.riskBudget ? ' (이 종목 예산 ' + price(it.riskBudget, cur) + ', 평단 대비 손실로 비교)' : '') + '. 비용 · 세금 별도.</p>' : '') +
        '<div class="pn-tech"><span>기술 등급</span><em class="vchip sm ' + d.tone + '">' + d.verdict + '</em><span class="num">종합 점수 ' + (d.score > 0 ? '+' : '') + d.score + '</span>' +
          (d.market && d.market.risk ? '<span class="pn-warn">시장 급락 중 · ' + mktText(d.market) + '</span>' : '') +
          (t ? '<span class="muted">차트 손절가 ' + price(t.short.stop.v, cur) + '에서 팔면 평단 대비 ' + pct1((t.short.stop.v / j.avg - 1) * 100) + '</span>' : '') + '</div>' +
        (inside ? '<div class="checks"><div class="checks-hd"><b>추가 매수 조건</b><span>' + j.conds.filter(function (c) { return c.ok; }).length + ' / ' + j.conds.length + ' 충족</span></div>' +
          j.conds.map(function (c) { return '<div class="ck ' + (c.ok ? 'on' : 'off') + '"><i data-lucide="' + (c.ok ? 'check' : 'x') + '"></i><span>' + condText[c.key] + '</span></div>'; }).join('') + '</div>' : '') +
        posCtl() +
        '<p class="sum-note">' + (j.startedAt ? '보호선 기준 ' + ymdDot(j.startedAt) + ' 처음 확인' + (j.basisAvg != null && Math.abs(j.basisAvg - j.avg) > 1e-9 ? ' · 당시 평단 ' + price(j.basisAvg, cur) + '(지금 평단과 다름)' : '') + ' · ' : '') + 'ATR(14) ' + price(j.atr, cur) + ' · 현재가의 ' + j.atrPct.toFixed(1) + '%. 처음 확인한 확정 ATR로 고정한 값이라 이후 변동성이 달라져도 두 선은 움직이지 않습니다(손절 배수를 줄이면 손절선만 올라감). 이탈은 실시간 체결과 마감 일봉 저가로 확인합니다. 입력한 평단가로 계산한 참고 정보이며 투자 권유가 아닙니다.</p>';
    }
    $('#posn-sub').textContent = '평단가 기준' + (a ? ' · ' + basisText(st) : '');
    if (html !== posShown){ el.innerHTML = html; posShown = html; }
  }
  /* 평단가 · 배수를 바꾼 직후 — 카드와 차트 선을 다시 그린다 */
  function refreshPosition(){
    posShown = null;
    renderPosition(M.BY_CODE[state.code], analysis);
    paintTargetLines();
    icons();
  }

  /* ---------------- 분석 패널 ---------------- */
  function renderAnalysis(){
    const st = M.BY_CODE[state.code], a = analysis;
    /* 분석 신뢰도가 낮으면(시뮬레이션 경로 · 거래정지 · 봉 부족) 투자 의견을 내지 않는다 */
    const hold = a.quality.level === 'low';
    $('#g-needle').setAttribute('transform', 'rotate(' + (hold ? 0 : a.score / 100 * 90).toFixed(1) + ' 132 128)');
    const gs = $('#g-score');
    gs.textContent = hold ? '분석 신뢰도 낮음' : (a.open ? '잠정 기술점수 ' : '기술적 점수 ') + (a.score > 0 ? '+' : '') + a.score + (a.capped ? ' · 종목만 +' + a.ownScore : '');
    gs.style.color = hold ? '#B54708' : a.tone === 'bull' ? '#F04438' : a.tone === 'bear' ? '#3B82F6' : '#4E5968';
    const entry = QT.Signal.entry(st, M.daily(st.code), a.daily.market);
    const v = $('#verdict');
    v.textContent = hold ? '판단 보류' : !entry.allowed && a.score >= 18 ? '신규 매수 보류' : a.verdict;
    v.className = 'verdict ' + (hold ? 'flat' : a.tone === 'bull' ? 'up' : a.tone === 'bear' ? 'down' : 'flat');
    const reg = a.regime === 'trend' ? '추세장' : a.regime === 'range' ? '횡보장' : a.regime === 'weak' ? '약한 추세' : '국면 판단 불가';
    $('#verdict-why').innerHTML = !entry.allowed ? '신규 매수 보류 · ' + entry.reasons.join(' · ') : hold ? a.quality.notes[0].text + tip('quality')
      : '<span class="regime" data-r="' + a.regime + '">' + reg + (a.adx != null ? ' · ADX ' + a.adx.toFixed(0) : '') + '</span>' +
        a.rows.length + '개 지표 중 매수 ' + a.buy + ' · 매도 ' + a.sell + tip('score');
    paintMarket(a);
    $('.gauge-card').classList.toggle('hold', hold);
    /* 지표 그룹은 그룹 평균(−100~+100), 신호 가감(캔들 · 추세추종)은 종합 점수에 실제로 더한 점수 */
    const sg = a.scoring.signals;
    $('#cats').innerHTML = Object.keys(QT.Scoring.CATS).map(function (k) {
      const v = a.cats[k], g = sg[k];
      if (v == null) return '';
      const sc = g ? g.pts : Math.round(v * 100), w = Math.min(50, Math.abs(sc) / (g ? QT.Scoring.SIGNAL[k] : 100) * 50);
      return '<div class="cat' + (g ? ' adj' : '') + '"><span>' + QT.Scoring.CATS[k] + '</span><span class="bar"><i class="' + (sc >= 0 ? 'pos' : 'neg') + '" style="' +
        (sc >= 0 ? 'left:50%' : 'right:50%') + ';width:' + w + '%"></i></span><b class="num ' + cls(sc) + '">' + (sc > 0 ? '+' : '') + sc + (g ? '점' : '') + '</b></div>';
    }).join('');
    $('#t-buy').textContent = a.buy; $('#t-neut').textContent = a.neutral; $('#t-sell').textContent = a.sell;
    $('#basis').textContent = ({ '1m':'일봉 기준', '5m':'일봉 기준', '1D':'일봉 기준', '1W':'주봉 기준', '1M':'월봉 기준' })[state.tf];

    const sigs = [];
    const cross = a.maCross;
    sigs.push({
      tone: cross ? (cross.dir > 0 ? 'bull' : 'bear') : (a.align === 'up' ? 'bull' : a.align === 'down' ? 'bear' : 'neut'),
      icon: cross ? (cross.dir > 0 ? 'git-merge' : 'git-pull-request-closed') : 'chart-spline',
      title:'이동평균선 크로스' + tip('ma'),
      tag: cross ? (cross.dir > 0 ? '골든크로스' : '데드크로스') + ' ' + (cross.ago === 0 ? '당일' : cross.ago + '봉 전') : '교차 없음',
      desc: (a.align === 'up' ? '20 · 50 · 200일선 정배열' : a.align === 'down' ? '20 · 50 · 200일선 역배열' : a.align === 'mixed' ? '이동평균선 혼조 배열' : '데이터 부족') +
        ' · 현재가는 20일선 ' + (a.ma20 != null && a.price >= a.ma20 ? '위' : '아래') + ', 200일선 ' + (a.ma200 != null ? (a.price >= a.ma200 ? '위' : '아래') : '—') + '에 위치합니다.'
    });
    sigs.push({
      tone: a.rsi == null ? 'neut' : a.rsi > 70 ? 'bear' : a.rsi < 30 ? 'bull' : 'neut',
      icon:'gauge', title:'RSI (14)' + tip('rsi'), tag: a.rsi != null ? a.rsi.toFixed(1) : '—',
      desc: a.rsi == null ? '데이터가 충분하지 않습니다.'
        : a.rsi > 70 ? '70을 넘어선 과매수 구간입니다. 단기 조정 가능성을 감안해 분할 접근이 필요합니다.'
        : a.rsi < 30 ? '30 아래 과매도 구간입니다. 기술적 반등 시도가 나타날 수 있는 자리입니다.'
        : '30~70 중립 구간으로 과열·침체 신호는 없습니다.'
    });
    sigs.push({
      tone: (a.macd != null && a.macdSignal != null) ? (a.macd > a.macdSignal ? 'bull' : 'bear') : 'neut',
      icon:'waves', title:'MACD (12, 26, 9)' + tip('macd'),
      tag: a.macdCross ? (a.macdCross.dir > 0 ? '골든크로스' : '데드크로스') + ' ' + (a.macdCross.ago === 0 ? '당일' : a.macdCross.ago + '봉 전') : '교차 없음',
      desc: (a.macd == null || a.macdSignal == null || a.macdHist == null) ? '데이터가 충분하지 않습니다.'
        : 'MACD ' + osc(a.macd) + ' / 시그널 ' + osc(a.macdSignal) + ' · 히스토그램 ' + (a.macdHist >= 0 ? '+' : '') + osc(a.macdHist) +
          ' — 시그널선 ' + (a.macd > a.macdSignal ? '위에서 상승 모멘텀 우위' : '아래에서 하락 모멘텀 우위') + '입니다.'
    });
    sigs.push({
      tone: a.bbPos == null ? 'neut' : a.bbPos > 95 ? 'bear' : a.bbPos < 5 ? 'bull' : 'neut',
      icon:'move-vertical', title:'볼린저 밴드 (20, 2)' + tip('bb'), tag: a.bbPos != null ? a.bbPos.toFixed(0) + '%' : '—',
      desc: a.bbPos == null ? '데이터가 충분하지 않습니다.'
        : '상단 ' + price(a.bbUp, st.cur) + ' · 하단 ' + price(a.bbLow, st.cur) + ' · 밴드폭 ' + a.bbWidth.toFixed(1) + '%' +
          (a.bbPos > 95 ? ' — 상단 밀착으로 과열 신호' : a.bbPos < 5 ? ' — 하단 밀착으로 낙폭 과대' : ' — 밴드 중심권에서 등락 중')
    });
    if (a.adx != null){
      const up = a.pdi >= a.mdi;
      sigs.push({
        tone: a.adx < 20 ? 'neut' : up ? 'bull' : 'bear', icon:'compass', title:'ADX · DMI (14)' + tip('adx'),
        tag:'ADX ' + a.adx.toFixed(0) + (a.adx >= 25 ? ' · 강한 추세' : a.adx < 20 ? ' · 횡보' : ' · 약한 추세'),
        desc:(a.adx >= 25 ? '추세가 뚜렷합니다. ' : a.adx < 20 ? '뚜렷한 추세가 없는 횡보 국면으로, 박스권 매매 신호가 더 잘 맞는 구간입니다. ' : '추세가 형성되는 중입니다. ') +
          '+DI ' + a.pdi.toFixed(0) + ' / −DI ' + a.mdi.toFixed(0) + ' — ' + (up ? '상승' : '하락') + ' 쪽 힘이 더 큽니다.'
      });
    }
    const obvC = a.rows.filter(function (r) { return r.key === 'obv'; })[0];
    if (a.mfi != null || obvC){
      const tone = obvC ? (obvC.v > 0.2 ? 'bull' : obvC.v < -0.2 ? 'bear' : 'neut') : 'neut';
      sigs.push({
        tone:tone, icon:'bar-chart-3', title:'수급 (MFI · OBV)' + tip('obv'),
        tag:(a.mfi != null ? 'MFI ' + a.mfi.toFixed(0) : '') + (obvC ? ' · OBV ' + (obvC.v > 0.2 ? '상승' : obvC.v < -0.2 ? '하락' : '보합') : ''),
        desc:(obvC ? (obvC.v > 0.2 ? '최근 20일 동안 오른 날 거래가 더 많아 매수세가 우위입니다. ' : obvC.v < -0.2 ? '최근 20일 동안 내린 날 거래가 더 많아 매도세가 우위입니다. ' : '매수·매도 거래량이 비슷합니다. ') : '') +
          (a.mfi != null ? (a.mfi > 80 ? 'MFI가 80을 넘어 자금 유입이 과열됐습니다.' : a.mfi < 20 ? 'MFI가 20 아래로 자금이 과하게 빠져나갔습니다.' : 'MFI는 과열·침체 없이 정상 범위입니다.') : '')
      });
    }
    /* 신호 가감 — 지표 점수에 더한 캔들 · 추세추종 신호 */
    [['candle', 'chart-candlestick', '캔들 (최근 3봉)', '최근 3봉에 연속 음봉 · 양봉, 긴 꼬리, 장악형, 장대봉이 없습니다.'],
     ['follow', 'trending-up', '추세추종 신호', '최근에 이동평균선 크로스(20·50일선 20봉 · 50·200일선 60봉)나 20일 채널 돌파(10봉)가 없었습니다.']].forEach(function (z) {
      const g = sg[z[0]], top = g.list.slice().sort(function (x, y) { return Math.abs(y.v) - Math.abs(x.v); })[0];
      sigs.push({
        tone: g.pts > 0 ? 'bull' : g.pts < 0 ? 'bear' : 'neut', icon: z[0] === 'follow' && g.pts < 0 ? 'trending-down' : z[1], title:z[2] + tip(z[0]),
        tag: g.list.length ? '점수 ' + (g.pts > 0 ? '+' : '') + g.pts : '신호 없음',
        desc: !g.list.length ? z[3]
          : g.list.map(function (x) { return x.title + (x.ago ? ' ' + x.ago + '봉 전' : ''); }).join(' · ') + ' — ' + top.desc +
            (z[0] === 'follow' && g.regime < 0.75 ? ' 추세가 약한 구간이라 줄여서 반영했습니다.' : '')
      });
    });
    $('#signals').innerHTML = sigs.map(function (s) {
      return '<div class="sig ' + s.tone + '"><div class="ic"><i data-lucide="' + s.icon + '"></i></div>' +
        '<div class="tx"><b>' + s.title + '<em>' + s.tag + '</em></b><p>' + s.desc + '</p></div></div>';
    }).join('');

    const pv = a.pivot;
    /* 어느 봉의 고저종으로 만든 선인지 — 09.28 (월) 기준 → 다음 거래일 */
    const pvWhen = state.tf === '1W' ? '다음 주' : state.tf === '1M' ? '다음 달' : '다음 거래일';
    const pvNow = state.tf === '1W' ? '이번 주' : state.tf === '1M' ? '이번 달' : '오늘';
    $('#lv-basis').textContent = (state.tf === '1W' || state.tf === '1M' ? barLabel({ t:pv.t, te:pv.te }) : dayLabel(pv.t).slice(5)) +
      ' 기준 → ' + (pv.open ? pvNow : pvWhen);
    const levels = [{ k:'R2', v:pv.R2 }, { k:'R1', v:pv.R1 }, { k:'P', v:pv.P }, { k:'S1', v:pv.S1 }, { k:'S2', v:pv.S2 }];
    let maxd = 0;
    levels.forEach(function (l) { l.d = (l.v - a.price) / a.price * 100; maxd = Math.max(maxd, Math.abs(l.d)); });
    const nearest = levels.reduce(function (m, l) { return Math.abs(l.d) < Math.abs(m.d) ? l : m; }, levels[0]);
    $('#levels').innerHTML = levels.map(function (l) {
      const w = maxd ? Math.abs(l.d) / maxd * 48 : 0, c = l.d >= 0 ? '#F04438' : '#3B82F6';
      const bar = l.d >= 0 ? '<i style="left:50%;width:' + w + '%;background:' + c + '"></i>' : '<i style="right:50%;width:' + w + '%;background:' + c + '"></i>';
      const tagStyle = l.k === 'P' ? 'background:#F3F4F6;color:#4E5968' : (l.d >= 0 ? 'background:#FEF0EF;color:#F04438' : 'background:#EEF4FF;color:#3B82F6');
      return '<div class="lv' + (l === nearest ? ' now' : '') + '">' +
        '<span class="tag" style="' + tagStyle + '">' + l.k + '</span><span class="track">' + bar + '</span>' +
        '<span class="vx">' + price(l.v, st.cur) + '</span><span class="pc ' + cls(l.d) + '">' + pct(l.d) + '</span></div>';
    }).join('');

    renderPosition(st, a);
    ensureBacktest(st);
    renderSummary(st, a);
    renderTargets(st, a);
    renderReasons(st, a);
    renderEventList(a);
    renderMTF(st, a);
    $('#tgt-updated').textContent = '일봉 · ' + basisText(st);
    paintTargetLines();
    paintMarkers();
    if (QT.Value) QT.Value.update(st, a);
    if (QT.SepaView) QT.SepaView.update(st, a);
    icons();
  }

  /* ---------------- 백테스트 (종목당 1회, 화면을 막지 않도록 지연 실행) ---------------- */
  function ensureBacktest(st){
    const daily = M.daily(st.code);
    if (daily.length < 120) { bt = { key:null, sig:null, tgt:null, pending:false }; return; }
    const d = new Date(daily[daily.length - 1].t), mk = analysis && analysis.daily.market;
    const key = st.code + '|' + daily.length + '|' + d.getFullYear() + d.getMonth() + d.getDate() + '|' + (analysis && QT.Scoring.classOf(analysis.daily.score)) + '|' + M.barOpen(st.code, '1D') + '|' + (mk && mk.downtrend);
    if (bt.key === key) return;
    bt = { key:key, sig:null, tgt:null, pending:true };
    setTimeout(function () {
      if (bt.key !== key) return;
      try {
        const bars0 = M.daily(st.code), ind0 = QT.Indicators.set(bars0);
        bt.sig = QT.Backtest.signals(bars0, ind0, 10, { open:M.barOpen(st.code, '1D'), market:benchOf(st) });
        bt.tgt = QT.Backtest.targets(bars0, st);
      } catch (e) { console.error(e); }
      bt.pending = false;
      if (bt.key === key && analysis && state.code === st.code){ renderSummary(st, analysis); renderTargets(st, analysis); icons(); }
    }, 60);
  }

  /* ---------------- 한눈에 보기 ---------------- */
  function renderSummary(st, a){
    const d = a.daily, t = a.targets, p = d.price;
    const heat = (d.rsi != null && d.rsi > 70) || (d.bbPos != null && d.bbPos > 100) ? 'hot' : (d.rsi != null && d.rsi < 30) ? 'cold' : '';
    const trend = d.align === 'up' ? '중기 상승 추세' : d.align === 'down' ? '중기 하락 추세' : d.align === 'mixed' ? '방향을 탐색하는 혼조 구간' : '추세 판단에 필요한 데이터가 부족한 구간';
    const strength = d.adx == null ? '' : d.adx >= 25 ? '로 추세가 뚜렷하고' : d.adx < 20 ? '이지만 추세 힘은 약하고(횡보)' : '이며 추세가 형성되는 중이고';
    const heatTxt = heat === 'hot' ? ' 단기적으로는 과열 신호가 있습니다.' : heat === 'cold' ? ' 단기적으로는 과매도 구간입니다.' : ' 단기 과열·침체 신호는 없습니다.';
    /* 200일선이 없으면(상장 1년 미만) 중기 추세를 말하지 않는다 */
    const head = d.align === 'na' ? '일봉이 200개 미만이라 중기 추세(이평선 배열)는 판단하지 못했습니다.' + heatTxt
      : trend + strength + (strength ? ',' : '') + heatTxt;

    const s1 = t && t.supports[0], base = t && t.short.base, stop = t && t.short.stop;
    let guide = '';
    const mk = d.market && d.market.risk ? d.market : null;
    if (t){
      if (mk && d.score >= 18) guide = '종목 추세는 상승이지만 시장 전체가 급락 중입니다. 신규 매수는 지수가 진정되는지 확인한 뒤로 미루고, 보유 중이면 <b>' + price(stop.v, st.cur) + '</b> 아래로 내려가는지 확인하세요.';
      else if (d.score >= 18 && heat !== 'hot') guide = '상승 흐름을 따라가는 구간입니다. ' + (s1 ? '1차 지지선 <b>' + price(s1.v, st.cur) + '</b>을 지키는지 확인하고, ' : '') + '<b>' + price(stop.v, st.cur) + '</b> 아래로 내려가면 손절을 고려하세요.';
      else if (d.score >= 18) guide = '추세는 좋지만 단기 과열입니다. 추격 매수보다 ' + (s1 ? '<b>' + price(s1.v, st.cur) + '</b> 부근까지 ' : '') + '눌림을 기다리는 편이 유리합니다.';
      else if (d.score <= -18) guide = '하락 흐름입니다. 반등이 나와도 <b>' + price(base.v, st.cur) + '</b> 부근은 저항이 될 수 있어, 신규 매수는 추세 전환을 확인한 뒤가 안전합니다.';
      else guide = '방향이 정해지지 않았습니다. <b>' + price(base.v, st.cur) + '</b> 위로 올라서면 상승, ' + (s1 ? '<b>' + price(s1.v, st.cur) + '</b> 아래로 내려가면 하락 신호로 보고 대응하세요.' : '지지선 이탈 시 하락 신호로 보고 대응하세요.');
    }

    const permission = QT.Signal.entry(st, M.daily(st.code), d.market);
    if (!permission.allowed) guide = '신규 매수 보류 · ' + permission.reasons.join(' · ');
    const obvC = d.rows.filter(function (r) { return r.key === 'obv'; })[0];
    const checks = [
      [d.ma20 != null && p > d.ma20, '주가가 20일선 위', 'ma'],
      [d.align === 'up', '이평선 정배열 (20 > 50 > 200일)', 'ma'],
      [d.adx != null && d.adx >= 25 && d.pdi > d.mdi, '상승 추세가 뚜렷함 (ADX 25↑)', 'adx'],
      [d.macd != null && d.macdSignal != null && d.macd > d.macdSignal, 'MACD가 시그널선 위', 'macd'],
      [d.rsi != null && d.rsi >= 30 && d.rsi <= 70, 'RSI 과열·침체 아님 (30~70)', 'rsi'],
      [!!obvC && obvC.v > 0, '거래량이 상승을 뒷받침 (OBV↑)', 'obv']
    ];
    const ok = checks.filter(function (c) { return c[0]; }).length;

    /* 분석 신뢰도 — 입력 데이터의 품질 (낮음이면 의견 · 체크리스트 · 가이드를 내지 않는다) */
    const ql = a.quality, hold = ql.level === 'low';
    const qlHtml = ql.notes.length ? '<div class="ql ' + ql.level + '"><b>분석 신뢰도 ' + (hold ? '낮음' : '보통') + tip('quality') + '</b><ul>' +
      ql.notes.map(function (x) { return '<li>' + x.text + '</li>'; }).join('') + '</ul></div>' : '';

    const mkHtml = mk ? '<div class="mkw"><b>시장 급락 중' + tip('market') + '</b>' + mktText(mk) + ' <span class="muted">(' + mktDay(mk) + ')</span>. ' +
      (d.capped ? '종목 자체 점수는 ' + d.ownVerdict + '(+' + d.ownScore + ')이지만 시장 급락 중에는 강력 매수를 내지 않아 <b>' + d.verdict + '</b>로 표시합니다. ' : '') +
      '이런 날 뒤에는 하루 변동폭이 평소보다 커집니다.</div>' : '';
    let rel;
    if (hold) rel = '';
    else if (bt.pending || !bt.sig) rel = '<div class="rel">이 종목의 과거 데이터로 신호 신뢰도를 계산하는 중…</div>';
    else {
      const b = bt.sig, r = b.rel, bear = b.cls < 0, n = b.same.n, word = bear ? '하락' : '상승';
      const hit = n ? (bear ? b.same.loss : b.same.win) : null, baseHit = bear ? b.base.loss : b.base.win;
      const gap = r.diff != null ? (r.diff >= 0 ? '+' : '−') + Math.abs(r.diff).toFixed(0) + '%p' : '';
      const verdict = ({
        cls0:['neut', '중립 신호는 방향을 예측하는 신호가 아니라 참고용 통계입니다.'],
        none:['neut', ''],
        few:['neut', '서로 겹치지 않는 표본이 ' + r.nEff + '회뿐이라 판단을 보류합니다.'],
        good:['good', '아무 날이나 샀을 때보다 통계적으로 유의하게 잘 맞았습니다(' + gap + '). 과거 성과이며 앞으로도 같다는 보장은 없습니다.'],
        bad:['bad', '아무 날이나 샀을 때보다 유의하게 덜 맞았습니다(' + gap + ') — 이 종목에서는 이 신호를 방향 판단에 쓰지 마세요.'],
        avg:['neut', '아무 날이나 샀을 때와의 차이(' + gap + ')가 우연히 나올 수 있는 범위입니다 — 이 신호만으로 방향을 단정하기 어렵습니다.']
      })[r.key];
      rel = '<div class="rel ' + verdict[0] + '"><b>신호 신뢰도' + tip('bt') + '</b>' +
        (n ? '최근 약 ' + Math.round(b.base.n / 250 * 12) + '개월간 <b>' + b.label + '</b> 신호가 나온 날 ' + n + '일 <span class="muted">(겹치지 않는 표본 약 ' + b.same.nEff + '회)</span> → ' + b.horizon + '거래일 뒤 ' +
          word + ' <b>' + Math.round(hit * 100) + '%</b> · 평균 수익률 <b class="' + cls(b.same.avg) + '">' + pct1(b.same.avg) + '</b>' +
          ' <span class="muted">(같은 기간 아무 날이나 샀을 때 ' + word + ' ' + Math.round(baseHit * 100) + '% · 평균 ' + pct1(b.base.avg) + ')</span>'
          : '같은 등급 신호가 과거에 없었습니다.') +
        (verdict[1] ? '<em>' + verdict[1] + '</em>' : '') + '</div>';
    }

    $('#summary').innerHTML = hold
      ? '<div class="sum-head"><span class="vchip neut">판단 보류</span><p>이 종목은 지표를 계산한 데이터를 믿기 어려워 투자 의견 · 목표가를 내지 않습니다.</p></div>' + qlHtml +
        (M.isReal(st.code) ? '' : '<p class="sum-note">토스증권을 연결하면 실제 일봉을 받아 분석합니다. 아래 차트 · 지표 값은 가상의 경로로 계산한 것입니다.</p>')
      : '<div class="sum-head"><span class="vchip ' + d.tone + '">' + d.verdict + '</span><p>' + head + '</p></div>' +
        (guide ? '<div class="guide"><i data-lucide="navigation"></i><p>' + guide + '</p></div>' : '') + mkHtml + qlHtml +
        '<div class="checks"><div class="checks-hd"><b>체크리스트</b><span>' + ok + ' / ' + checks.length + ' 충족</span></div>' +
          checks.map(function (c) {
            return '<div class="ck ' + (c[0] ? 'on' : 'off') + '"><i data-lucide="' + (c[0] ? 'check' : 'x') + '"></i><span>' + c[1] + '</span>' + tip(c[2]) + '</div>';
          }).join('') + '</div>' + rel +
        '<p class="sum-note">기술적 지표에 기반한 참고 정보이며 투자 권유가 아닙니다.</p>';
  }

  /* ---------------- 최근 기술적 신호 ---------------- */
  const EV_KIND_TIP = { cross:'cross', div:'div', macd:'macd', candle:'candle' };
  function renderEventList(a){
    const evs = (a.events || []).slice(0, 8), n = M.daily(state.code).length;
    $('#events').innerHTML = evs.length ? evs.map(function (e) {
      const ago = n - 1 - e.i;
      return '<div class="evt ' + (e.dir > 0 ? 'bull' : e.dir < 0 ? 'bear' : 'neut') + '">' +
        '<span class="ic"><i data-lucide="' + (e.dir > 0 ? 'arrow-up-right' : e.dir < 0 ? 'arrow-down-right' : 'minus') + '"></i></span>' +
        '<div><b>' + e.title + tip(EV_KIND_TIP[e.kind]) + '</b><small>' + (ago === 0 ? '최근 거래일' : ago + '거래일 전') + ' · ' + dayLabel(e.t).slice(5) + '</small>' +
        '<p>' + e.desc + '</p></div></div>';
    }).join('') : '<div class="empty">' + (M.isReal(state.code) ? '최근 60거래일 동안 눈에 띄는 기술적 신호가 없습니다.' : '실제 일봉이 없어 신호를 찾지 않습니다.') + '</div>';
  }

  /* ---------------- 시간대별 추세 비교 ---------------- */
  function renderMTF(st, a){
    if (!M.isReal(st.code)){ $('#mtf').innerHTML = '<div class="empty">실제 일봉이 없어 시간대별 추세를 비교하지 않습니다.</div>'; return; }
    const rows = [['일봉', a.daily]];
    ['1W', '1M'].forEach(function (tf) {
      const b = M.series(st.code, tf);
      if (b.length >= 15) rows.push([tf === '1W' ? '주봉' : '월봉', A.core(b, st.cur, { open:M.barOpen(st.code, tf), market:benchOf(st) })]);
    });
    const dirOf = function (x) { return x.score >= 18 ? 1 : x.score <= -18 ? -1 : 0; };
    const ups = rows.filter(function (r) { return dirOf(r[1]) > 0; }).length, downs = rows.filter(function (r) { return dirOf(r[1]) < 0; }).length;
    const head = ups === rows.length ? ['bull', rows.length + '개 시간대 모두 상승 우위 — 추세 신뢰도가 높습니다.']
      : downs === rows.length ? ['bear', rows.length + '개 시간대 모두 하락 우위 — 반등이 나와도 짧을 수 있습니다.']
      : !downs && ups ? ['bull', '하락 신호는 없고 ' + rows.length + '개 중 ' + ups + '개 시간대가 상승 우위입니다' + (dirOf(rows[0][1]) === 0 ? ' — 일봉은 숨 고르기 중입니다.' : '.')]
      : !ups && downs ? ['bear', '상승 신호는 없고 ' + rows.length + '개 중 ' + downs + '개 시간대가 하락 우위입니다.']
      : dirOf(rows[0][1]) > 0 && downs ? ['neut', '일봉은 상승이지만 큰 흐름(주·월봉)은 약합니다 — 단기 반등 성격일 수 있습니다.']
      : dirOf(rows[0][1]) < 0 && ups ? ['neut', '일봉은 약하지만 큰 흐름은 상승입니다 — 상승 추세 속 조정일 수 있습니다.']
      : ['neut', '시간대별 방향이 엇갈립니다 — 방향이 정해질 때까지 신중하게 보세요.'];
    $('#mtf').innerHTML = '<p class="mtf-head ' + head[0] + '">' + head[1] + tip('mtf') + '</p>' +
      '<div class="mtf-t"><div class="mtf-r hd"><span>시간대</span><span>이평선</span><span>RSI</span><span>MACD</span><span>의견</span></div>' +
      rows.map(function (r) {
        const x = r[1];
        const al = x.align === 'up' ? ['up', '정배열'] : x.align === 'down' ? ['down', '역배열'] : x.ma20 != null ? (x.price >= x.ma20 ? ['up', '20선 위'] : ['down', '20선 아래']) : ['flat', '—'];
        const macd = x.macd != null && x.macdSignal != null ? (x.macd > x.macdSignal ? ['up', '위'] : ['down', '아래']) : ['flat', '—'];
        return '<div class="mtf-r"><span>' + r[0] + '</span><span class="' + al[0] + '">' + al[1] + '</span>' +
          '<span class="num">' + (x.rsi != null ? x.rsi.toFixed(0) : '—') + '</span><span class="' + macd[0] + '">' + macd[1] + '</span>' +
          '<span><em class="vchip sm ' + x.tone + '">' + x.verdict + '</em></span></div>';
      }).join('') + '</div>';
  }

  /* ---------------- AI 목표주가 ---------------- */
  const SCN = [['bear', '보수적', 'Bear'], ['base', '기본', 'Base'], ['bull', '공격적', 'Bull']];
  function dirWord(d){ return d === 'up' ? '상승 우위' : d === 'down' ? '하락 우위' : '중립 · 횡보'; }
  function dirIcon(d){ return d === 'up' ? 'trending-up' : d === 'down' ? 'trending-down' : 'move-horizontal'; }
  function dirCls(d){ return d === 'up' ? 'up' : d === 'down' ? 'down' : 'flat'; }

  function btLine(which){
    const b = bt.tgt;
    if (bt.pending) return '<div class="bt-line">과거 적중률 계산 중…</div>';
    if (!b || !b.n) return '';
    const few = b.n < 20 ? ' <span class="muted">(표본 ' + b.n + '회로 적음)</span>' : '';
    if (which === 'short') return '<div class="bt-line"><b>과거 적중률' + tip('bt') + '</b>같은 방식의 단기 목표가를 과거 ' + b.n + '개 시점에 적용했더니, 10거래일 안에 Base 도달 <b>' +
      Math.round(b.base * 100) + '%</b> · Bull 도달 <b>' + Math.round(b.bull * 100) + '%</b> · 목표 전 손절선 먼저 <b class="down">' + Math.round(b.stopFirst * 100) + '%</b>' + few + '</div>';
    return b.midBase != null ? '<div class="bt-line"><b>과거 적중률' + tip('bt') + '</b>과거 ' + b.midN + '개 시점 기준, 42거래일(약 2개월) 안에 중장기 Base 도달 <b>' + Math.round(b.midBase * 100) + '%</b>' + (b.midN < 20 ? ' <span class="muted">(표본 적음)</span>' : '') + '</div>' : '';
  }
  function horizonHtml(h, dir, text, st, t){
    const lo = Math.min(h.stop.v, h.bear.v), hi = h.bull.v, span = (hi - lo) || 1;
    const x = function (v) { return Math.max(0, Math.min(100, (v - lo) / span * 100)).toFixed(1); };
    const krw = krwOf(h.base.v, st.cur);
    return '<div class="hz">' +
      '<div class="hz-hd"><span class="term">' + h.horizon.term + '</span><b>' + h.horizon.label + ' 목표가</b>' +
        '<span class="dirn ' + dirCls(dir) + '"><i data-lucide="' + dirIcon(dir) + '"></i>' + dirWord(dir) + '</span></div>' +
      '<div class="hz-main"><span>기본(Base) 목표가</span><b class="num">' + price(h.base.v, st.cur) + '</b>' +
        '<em class="num ' + cls(h.base.pct) + '">' + pct1(h.base.pct) + '</em>' + (krw ? '<small class="num">' + krw + '</small>' : '') + '</div>' +
      '<div class="ladder" aria-hidden="true"><div class="bar">' +
        '<i class="risk" style="left:0;width:' + x(t.price) + '%"></i>' +
        '<i class="gain" style="left:' + x(t.price) + '%;right:0"></i>' +
        '<span class="mk stop" style="left:' + x(h.stop.v) + '%"></span>' +
        '<span class="mk now" style="left:' + x(t.price) + '%"><em>현재</em></span>' +
        SCN.map(function (s) { return '<span class="mk ' + s[0] + '" style="left:' + x(h[s[0]].v) + '%"></span>'; }).join('') +
      '</div><div class="ends"><span class="down">손절 ' + pct1(h.stop.pct) + '</span><span class="up">Bull ' + pct1(h.bull.pct) + '</span></div></div>' +
      '<div class="scn">' + SCN.map(function (s) {
        const v = h[s[0]];
        return '<div class="sc ' + s[0] + '"><span class="nm">' + s[1] + ' <em>' + s[2] + '</em></span>' +
          '<b class="num">' + price(v.v, st.cur) + '</b>' +
          '<span class="upside num ' + cls(v.pct) + '">' + pct1(v.pct) + '</span>' +
          '<small class="basis" title="' + v.basis + '">' + v.basis + '</small>' +
          (v.prob != null ? '<small class="prob" title="변동성(σ√기간) 기준, 추세 미반영">도달확률 ~' + Math.round(v.prob * 100) + '%</small>' : '') +
        '</div>';
      }).join('') + '</div>' +
      btLine(h === t.short ? 'short' : 'mid') +
      '<p class="hz-txt">' + text + '</p>' +
      '<div class="hz-foot"><span><i data-lucide="shield"></i>손절 <b class="num">' + price(h.stop.v, st.cur) + '</b> <em class="down num">' + pct1(h.stop.pct) + '</em>' +
          (h.stop.prob != null ? '<small class="prob" title="기간 안에 손절선에 닿을 확률 — 변동성(σ√기간) 기준, 추세 미반영">도달확률 ~' + Math.round(h.stop.prob * 100) + '%</small>' : '') + '</span>' +
        '<span>손익비 <b class="num">' + (h.rr != null ? '1 : ' + h.rr.toFixed(2) : '—') + '</b></span></div>' +
    '</div>';
  }
  function renderTargets(st, a){
    const t = a.targets, f = a.forecast;
    if (!t){
      $('#targets').innerHTML = '<div class="empty">' + (a.quality.level === 'low' ? '분석 신뢰도가 낮아 목표주가를 내지 않습니다.<br>' + a.quality.notes[0].text
        : '일봉 데이터가 부족해 목표주가를 계산할 수 없습니다.') + '</div>';
      return;
    }
    $('#targets').innerHTML =
      horizonHtml(t.short, f.shortDir, f.shortText, st, t) +
      horizonHtml(t.mid, f.midDir, f.midText, st, t) +
      '<div class="tgt-meta"><span>현재가 <b class="num">' + price(t.price, st.cur) + '</b></span>' +
        '<span title="최근 120 · 20거래일 일간 수익률의 표준편차 — 도달확률 계산에 쓰는 값">일간 변동성 σ <b class="num">' + (t.sigmaP * 100).toFixed(1) + '%</b></span>' +
        '<span>ATR <b class="num">' + t.atrPct.toFixed(1) + '%</b></span></div>';
  }

  /* 매크로 · 실적 일정과 데이터 품질에서 오는 리스크 */
  function eventRisks(st){
    const out = [], now = Date.now();
    EV.macro({ from:now, to:now + 7 * 86400000 }).filter(function (e) { return e.imp >= 3; }).slice(0, 2).forEach(function (e) {
      out.push({ tone:'caution', html:'<b>' + EV.dday(e.t) + ' ' + e.title + '</b> 발표 예정(' + EV.fmtMD(e.t) + ' ' + EV.fmtTime(e.t) + ') — 발표 전후 변동성 확대에 유의하세요.' });
    });
    EV.earnings({ from:now, to:now + 14 * 86400000 }).filter(function (e) { return e.code === st.code; }).slice(0, 1).forEach(function (e) {
      out.push({ tone:'caution', html:'<b>' + EV.dday(e.t) + ' ' + e.title + '</b>' + (e.status === '예상' ? ' (예상일)' : '') + ' — 실적 발표 전후로 갭 변동이 커질 수 있습니다.' });
    });
    return out;
  }
  function renderReasons(st, a){
    const t = a.targets;
    if (!t){ $('#reasons').innerHTML = '<div class="empty">' + (a.quality.level === 'low' ? '목표주가를 내지 않아 산정 근거가 없습니다.' : '데이터가 부족해 산정 근거를 만들 수 없습니다.') + '</div>'; return; }
    const r = t.reasons, risks = r.risk.concat(eventRisks(st));
    const li = function (x) { return '<li class="' + x.tone + '">' + x.html + '</li>'; };
    const sec = function (no, title, body) { return '<div class="rs-sec"><div class="rs-hd"><span class="no">' + no + '</span>' + title + '</div>' + body + '</div>'; };
    const stop = function (label, h) {
      return '<div class="stp"><span>' + label + '</span><b class="num">' + price(h.stop.v, st.cur) + '</b>' +
        '<em class="down num">' + pct1(h.stop.pct) + '</em><small>' + h.stop.basis + '</small></div>';
    };
    const con = EV.consensus(st.code);
    $('#reasons').innerHTML =
      sec('①', '기술적 분석 이유', '<ul class="rs-list">' + r.tech.map(li).join('') + '</ul>') +
      sec('②', '보조지표 상태', '<div class="osc">' + r.osc.map(function (o) {
        return '<div class="os ' + o.tone + '"><div class="os-hd"><b>' + o.name + '</b><em>' + o.tag + '</em></div><p>' + o.html + '</p></div>';
      }).join('') + '</div>') +
      sec('③', '리스크 및 손절가',
        '<div class="stops">' + stop('단기 손절가 · 1~2주', t.short) + stop('중장기 손절가 · 1~3개월', t.mid) + '</div>' +
        (t.supports.length ? '<div class="sups">' + t.supports.map(function (s, i) {
          return '<div class="sup"><span class="tag">' + (i + 1) + '차 지지선</span><b class="num">' + price(s.v, st.cur) + '</b>' +
            '<em class="down num">' + pct1(s.pct) + '</em><small>' + s.label + '</small></div>';
        }).join('') + '</div>' : '') +
        '<ul class="rs-list risk">' + (risks.length ? risks.map(li).join('')
          : '<li class="neut">뚜렷한 과열·역배열 신호가 없습니다. 손절가를 지키는 전제에서 계획대로 대응하세요.</li>') + '</ul>') +
      (con ? '<div class="consensus"><i data-lucide="users-round"></i><span>증권사 컨센서스 목표주가 <b>' + price(con.target, st.cur) + '</b> ' +
        '<em class="' + cls(con.target - t.price) + '">(' + pct1((con.target - t.price) / t.price * 100) + ')</em>' +
        (con.recomm ? ' · 투자의견 <b>' + con.recomm + '</b>/5' : '') +
        (con.asOf ? ' <span class="asof">' + con.asOf + ' 기준</span>' : '') + '</span></div>' : '');
  }

  /* ---------------- 글로벌 매크로 패널 ---------------- */
  const CAT_ICON = { rate:'landmark', inflation:'shopping-basket', jobs:'briefcase', expiry:'alarm-clock', earn:'building-2' };
  const COUNTRY = { US:'미국', KR:'한국', TW:'대만', EU:'유럽' };
  function impDots(n){
    return '<span class="imp" title="중요도 ' + n + '/3">' + [1, 2, 3].map(function (i) { return '<i' + (i <= n ? ' class="on"' : '') + '></i>'; }).join('') + '</span>';
  }
  function macroRow(e){
    const now = Date.now(), past = e.t < now, soon = !past && e.t - now < 3 * 86400000;
    const link = e.isEarn && M.BY_CODE[e.code];              // 실적 일정은 누르면 그 종목 차트로
    return '<div class="tl' + (past ? ' past' : soon ? ' soon' : '') + '" data-kind="' + e.cat + '"' +
        (link ? ' data-code="' + e.code + '" role="button" tabindex="0" title="' + e.title + ' — 차트 보기"' : '') + '>' +
      '<div class="when"><div class="dd">' + (past ? '발표됨' : EV.dday(e.t)) + '</div><div class="md">' + EV.fmtMD(e.t).split(' ')[0] + '</div>' + impDots(e.imp) + '</div>' +
      '<div class="body"><b><span class="ic"><i data-lucide="' + (CAT_ICON[e.cat] || 'calendar') + '"></i></span>' +
        '<span class="tt">' + e.title + '</span><span class="status-chip" data-s="' + e.status + '">' + e.status + '</span></b>' +
        '<p><span class="cty" data-c="' + e.country + '">' + COUNTRY[e.country] + '</span>' + EV.fmtDate(e.t) + ' <b class="tm">' + EV.fmtTime(e.t) + '</b> · ' + e.detail + '</p>' +
        (QT.Home ? QT.Home.cmp(e) : '') +
        (e.imp >= 3 && e.why ? '<p class="why">' + e.why + '</p>' : '') +
      '</div></div>';
  }
  function cdHtml(t){
    const c = EV.countdown(t);
    if (!c) return '<div class="cd-done">발표 시각이 지났습니다</div>';
    return [[c.d, '일'], [c.h, '시간'], [c.m, '분'], [c.s, '초']].map(function (x) {
      return '<div><b class="num">' + pad2(x[0]) + '</b><span>' + x[1] + '</span></div>';
    }).join('');
  }
  let heroAt = null;
  function renderHero(){
    const list = EV.macro({ from:Date.now() }).filter(function (e) { return e.imp >= 3; });
    const e = list[0];
    heroAt = e ? e.t : null;
    if (!e){ $('#mc-hero').innerHTML = '<div class="empty">예정된 핵심 이벤트가 없습니다.</div>'; return; }
    $('#mc-hero').innerHTML =
      '<div class="hero-top"><span class="eyebrow"><i data-lucide="radar"></i>다음 핵심 이벤트</span>' +
        '<span class="status-chip" data-s="' + e.status + '">' + e.status + '</span></div>' +
      '<h3 class="hero-title"><span class="cty" data-c="' + e.country + '">' + COUNTRY[e.country] + '</span>' + e.title + '</h3>' +
      '<div class="hero-when"><b>' + EV.dday(e.t) + '</b>' + EV.fmtDate(e.t) + ' ' + EV.fmtTime(e.t) + ' · 한국시간</div>' +
      '<div class="cd" id="mc-cd" role="timer">' + cdHtml(e.t) + '</div>' +
      '<p class="hero-why">' + e.why + '</p>' +
      (list.length > 1 ? '<div class="hero-next">' + list.slice(1, 4).map(function (x) {
        return '<div><em>' + EV.dday(x.t) + '</em><span>' + x.title + '</span><small>' + EV.fmtMD(x.t) + ' ' + EV.fmtTime(x.t) + '</small></div>';
      }).join('') + '</div>' : '');
  }
  function tickHero(){
    if (state.panel !== 'macro' || heroAt == null) return;
    if (heroAt <= Date.now()){ renderMacro(); return; }
    const el = $('#mc-cd'); if (el) el.innerHTML = cdHtml(heroAt);
  }
  /* 대형주 실적 발표도 매크로 일정에 함께 넣는다 (홈의 '다가오는 주요 매크로 일정'과 같은 구성) */
  function earnAsMacro(e){
    return {
      cat:'earn', kind:'earn', isEarn:true, code:e.code, country:e.country, imp:2, status:e.status, t:e.t,
      title:e.name + ' ' + e.title,
      detail:(e.local ? '현지 ' + e.local + ' ' : '') + e.whenLabel + ' · ' + e.tag + (e.status === '예상' ? ' · 과거 발표일 기준 추정' : '')
    };
  }
  function renderMacroList(){
    const cat = state.mcCat, today = EV.dayNo(Date.now()) * 86400000 - 9 * 3600000;      // 오늘 0시(KST) — 매크로 일정과 같은 기간
    const macro = cat === 'earn' ? [] : EV.macro({ cat: cat || null });
    const earn = cat && cat !== 'earn' ? [] : EV.earnings({ from:today, days:120 }).map(earnAsMacro);
    const list = macro.concat(earn).sort(function (a, b) { return a.t - b.t || b.imp - a.imp; });
    const shown = state.mcMore ? list : list.slice(0, 10);
    $('#mc-list').innerHTML = shown.map(macroRow).join('') || '<div class="empty">이 분류의 예정 일정이 없습니다.</div>';
    $('#mc-more').hidden = state.mcMore || list.length <= shown.length;
    $('#mc-more').textContent = '일정 더 보기 (' + (list.length - shown.length) + '건)';
    icons();
  }
  function earnRow(e){
    const st = M.BY_CODE[e.code], mine = state.watchlist.indexOf(e.code) >= 0;
    const now = Date.now(), past = e.t < now, soon = !past && e.t - now < 3 * 86400000;
    const tag = st ? 'button' : 'div', md = EV.fmtMD(e.t).split(' ');
    return '<' + tag + ' class="er' + (past ? ' past' : '') + (e.code === state.code ? ' on' : '') + '"' +
        (st ? ' type="button" data-code="' + e.code + '" title="' + e.name + ' 차트 보기"' : '') + '>' +
      '<span class="er-d"><b class="num">' + md[0] + '</b><small>' + md[1].replace(/[()]/g, '') + '</small></span>' +
      '<span class="er-n"><b>' + (mine ? '<i data-lucide="star" class="mine" aria-label="관심종목"></i>' : '') + e.name + ' <span class="code">' + e.code + '</span></b>' +
        '<small>' + e.title + ' · ' + (e.local ? '현지 ' + e.local + ' ' : '') + e.whenLabel + '</small>' +
        '<small class="tag">' + e.tag + '</small>' + (QT.Home ? QT.Home.cmp(Object.assign({ isEarn:true }, e)) : '') + '</span>' +
      '<span class="er-r"><span class="er-top"><span class="status-chip" data-s="' + e.status + '">' + e.status + '</span>' +
        '<em class="dd' + (soon ? ' soon' : '') + '">' + (past ? '발표됨' : EV.dday(e.t)) + '</em></span>' +
        '<small>한국 ' + EV.fmtTime(e.t) + '</small></span>' +
    '</' + tag + '>';
  }
  function renderEarnings(){
    const groups = [];
    EV.earnings({ days:80 }).forEach(function (e) {
      const w = EV.weekOf(e.t), g = groups[groups.length - 1];
      if (g && g.key === w.key) g.items.push(e);
      else groups.push({ key:w.key, label:w.label, range:w.range, items:[e] });
    });
    const shown = state.earnMore ? groups : groups.slice(0, 4);
    $('#earn-list').innerHTML = shown.map(function (g) {
      return '<div class="wk"><div class="wk-hd"><b>' + g.label + '</b><span>' + g.range + '</span><em>' + g.items.length + '개 기업</em></div>' +
        g.items.map(earnRow).join('') + '</div>';
    }).join('') || '<div class="empty">표시할 실적 일정이 없습니다.</div>';
    $('#earn-more').hidden = state.earnMore || groups.length <= shown.length;
    icons();
  }
  function ago(t){
    if (!isFinite(t)) return '';
    const m = Math.round((Date.now() - t) / 60000);
    if (m < 1) return '방금';
    if (m < 60) return m + '분 전';
    if (m < 1440) return Math.floor(m / 60) + '시간 전';
    return EV.fmtMD(t);
  }
  function renderNews(){
    if (!NEWS) return;
    const s = NEWS.status, el = $('#news-state');
    el.dataset.mode = s.mode;
    el.textContent = s.mode === 'loading' ? '불러오는 중…'
      : s.mode === 'live' ? '실시간 · ' + hhmmss(s.updatedAt).slice(0, 5) + ' 갱신'
      : s.mode === 'snapshot' ? '스냅샷' + (NEWS.snapshotAt ? ' · ' + String(NEWS.snapshotAt).slice(5, 16).replace('T', ' ') + ' 수집' : '')
      : s.mode === 'error' ? '연결 실패' : s.mode === 'off' ? '수신 꺼짐' : '—';
    el.title = [s.source, s.message].filter(Boolean).join(' · ');
    $$('#news-filter button').forEach(function (b) {
      const n = NEWS.list(b.dataset.cat).length;
      b.textContent = (b.dataset.cat ? NEWS.CATS[b.dataset.cat] : '전체') + (NEWS.items.length ? ' ' + n : '');
    });
    const items = NEWS.list(state.newsCat).slice(0, 24);
    let html;
    if (!items.length){
      html = s.mode === 'loading' ? '<div class="loading">뉴스를 불러오는 중…</div>'
        : NEWS.items.length ? '<div class="empty">이 분류에 해당하는 뉴스가 없습니다.</div>'
        : '<div class="empty">' + esc(s.message || '뉴스가 없습니다.') + '<br>브라우저는 언론사 RSS를 직접 읽을 수 없어(CORS) 중계가 필요합니다.<br>' +
          '우상단 <b>설정 → 뉴스 피드</b>에서 프록시를 지정하거나 <code>tools/build_news.py</code>로 스냅샷을 수집해 주세요.</div>';
    } else {
      html = items.map(function (it) {
        const inner = '<div class="nw-top"><span class="cat" data-c="' + it.cat + '">' + NEWS.CATS[it.cat] + '</span>' +
            '<span class="src">' + esc(it.src) + (isFinite(it.t) ? ' · ' + ago(it.t) : '') + '</span></div>' +
          '<b>' + esc(it.title) + '</b>' + (it.desc ? '<p>' + esc(it.desc) + '</p>' : '');
        return it.link ? '<a class="nw" href="' + esc(it.link) + '" target="_blank" rel="noopener noreferrer">' + inner + '</a>'
                       : '<div class="nw">' + inner + '</div>';
      }).join('');
    }
    $('#news-list').innerHTML = html;
    $('#news-refresh').classList.toggle('spin', s.mode === 'loading');
  }
  function renderMacro(){
    renderHero();
    renderMacroList();
    renderEarnings();
    renderNews();
    const meta = M.meta();
    $('#mc-note').innerHTML = '<b>확정</b> 연준 · BLS · BEA · 한국은행 공식 일정과 회사가 공지한 실적 발표일 · <b>규칙</b> 거래소 규정/회의 3주 뒤 의사록 · ' +
      '<b>예상</b> 과거 발표 패턴 기반 추정입니다. 예상 일정은 통계기관 · 각 기업 IR 공지로 최종 확인하세요.' +
      (meta.events ? '<br>일정 데이터 수집 ' + String(meta.events).slice(0, 10) : '');
    icons();
  }

  /* ---------------- 로드 · 렌더 ---------------- */
  let mktSig = '';
  function mktSigOf(m){ return m ? m.key + '|' + m.day + '|' + m.d1.toFixed(1) + '|' + (m.d3 != null ? m.d3.toFixed(1) : '') + '|' + m.risk + '|' + m.downtrend : ''; }
  function computeAnalysis(){
    ind = QT.Indicators.set(bars);
    const daily = M.daily(state.code);
    const wm = state.tf === '1W' || state.tf === '1M', analysisBars = wm ? bars : daily;
    analysis = A.run(analysisBars, M.BY_CODE[state.code], daily, {
      open:M.barOpen(state.code, wm ? state.tf : '1D'), dailyOpen:M.barOpen(state.code, '1D'), real:M.isReal(state.code) && !(M.liveState(state.code) && M.liveState(state.code).mode === 'mock'), now:Date.now(),
      market:benchOf(M.BY_CODE[state.code])
    });
    mktSig = mktSigOf(analysis.market);
  }
  /* 지수는 30초마다 갱신된다. 평소에는 게이지 아래 지수 등락만 고쳐 쓰고,
     급락에 들어가거나 벗어날 때(등급이 달라짐) · 급락 중에 수치가 바뀔 때(경고 문구에 쓰임)는 분석을 다시 계산한다 */
  function refreshMarket(){
    if (!analysis || !M.hasData(state.code) || M.needsDaily(state.code)) return;
    const was = analysis.market, mk = benchOf(M.BY_CODE[state.code]), last = bars[bars.length - 1];
    const now = mk && last ? QT.Scoring.marketAt(mk, QT.Scoring.dayOf(last.t), true) : null;
    if (mktSigOf(now) === mktSig) return;
    if (was && now && !was.risk && !now.risk && was.downtrend === now.downtrend){
      analysis.market = analysis.daily.market = now; mktSig = mktSigOf(now);
      paintMarket(analysis);
      return;
    }
    computeAnalysis();
    renderAnalysis();
  }
  function showNoData(on){
    $('#no-data').hidden = !on;
    $('.chart-stack').hidden = on;
    $('#legend').hidden = on;
    $('#panel-analysis').style.opacity = on ? '.45' : '';
    $('#panel-analysis').style.pointerEvents = on ? 'none' : '';
  }
  function loadSymbol(resetView){
    const st = M.BY_CODE[state.code];
    syncStar();
    /* 공공데이터 일봉을 아직 안 받은 국내 종목 — 받은 뒤 다시 그린다 (이전 차트는 흐리게 유지) */
    if (M.needsDaily(state.code)){
      const code = state.code;
      $('#chart-card').classList.add('is-loading');
      $('#q-name').textContent = st.name;
      $('#q-code').textContent = st.code + (st.en ? ' · ' + st.en : '');
      $('#q-market').textContent = st.market;
      $('#q-src').textContent = '공공데이터 불러오는 중'; $('#q-src').dataset.kind = 'real';
      M.ensureDaily(code).then(function () { if (code === state.code) loadSymbol(resetView); });
      return;
    }
    $('#chart-card').classList.remove('is-loading');
    if ((state.tf === '1m' || state.tf === '5m') && feedMode() === 'static'){ setTf('1D'); return; }
    if (state.tf === '1m' || state.tf === '5m') loadRealMinutes(state.code);
    if (!M.hasData(state.code)){
      showNoData(true);
      $('#q-name').textContent = st.name;
      $('#q-code').textContent = st.code + (st.en ? ' · ' + st.en : '');
      $('#q-market').textContent = st.market;
      $('#q-sector').textContent = st.type === 'etf' ? 'ETF' : st.cur === 'USD' ? '미국 주식' : '국내 주식';
      $('#q-src').textContent = '시세 미수집'; $('#q-src').dataset.kind = 'sim';
      $('#q-price').textContent = '—'; $('#q-price').className = 'now num flat';
      $('#q-fx').hidden = true;
      $('#q-delta').textContent = '—'; $('#q-delta').className = 'dt num flat';
      $('#q-asof').textContent = '';
      ['#s-open','#s-high','#s-low','#s-vol','#s-52'].forEach(function (id) { $(id).textContent = '—'; });
      analysis = null; paintTargetLines();
      renderPosition(st, null);
      $('#targets').innerHTML = $('#reasons').innerHTML = '<div class="empty">시세 데이터가 없어 목표주가를 계산할 수 없습니다.</div>';
      $('#summary').innerHTML = $('#events').innerHTML = $('#mtf').innerHTML = '<div class="empty">시세 데이터가 없어 분석할 수 없습니다.</div>';
      markKey = null; if (chart.ready) chart.series.candle.setMarkers([]);
      $('#tgt-updated').textContent = '—';
      if (QT.Value) QT.Value.update(st, null, { force:true });
      if (QT.SepaView) QT.SepaView.update(st, null, { force:true });
      icons();
      if (state.panel === 'macro') renderEarnings();
      loadRealDaily(state.code);
      return;
    }
    showNoData(false);
    bars = M.series(state.code, state.tf);
    computeAnalysis();
    paintChart(resetView);
    renderLegend(null);
    renderQuote();
    renderAnalysis();
    if (state.panel === 'macro') renderEarnings();
    loadRealDaily(state.code);
  }

  /* 증권사 API(토스)가 연결돼 있으면
       · 공공데이터 일봉이 있는 국내 종목: 공공데이터 마지막 거래일 이후 봉(전 영업일 · 오늘)만 토스 일봉으로 잇는다
       · 그 외 종목(미국 등): 실제 일봉 400개로 번들 · 시뮬레이션 일봉을 교체 */
  const realDaily = {};
  function loadRealDaily(code){
    if (realDaily[code] || !QT.Feed.canFetchCandles()) return Promise.resolve();
    realDaily[code] = true;
    return M.ensureDaily(code).then(function () {
      const krx = M.hasKrx(code) && M.isReal(code) && /^(krx|us)/.test(M.realSource(code) || '');   // 공공데이터 · 미국 5년 일봉 뒤에 이어 붙임
      const startedAt = Date.now();
      return QT.Feed.fetchCandles(code, '1d', krx ? 20 : 400).then(function (list) {
        if (!(krx ? M.appendDaily(code, list, 'toss', startedAt) : M.setDaily(code, list, 'toss', startedAt))) return;
        if (code === state.code && state.tf !== '1m' && state.tf !== '5m') loadSymbol(false);
        const held = pos.items[code], daily = M.daily(code), index = daily.length - (M.barOpen(code, '1D') ? 2 : 1);
        if (held && daily.length && Date.now() - daily[daily.length - 1].t <= 5 * 86400000 && PN.protect(held, QT.Indicators.set(daily).atr[index], pos.rule)) savePos();
        if (held && M.isReal(code) && PN.observeBars(held, daily.slice(0, index + 1))) savePos();
        refreshRowPrices();
      });
    }).catch(function (e) {
      delete realDaily[code];
      console.warn('[QT] 일봉 조회 실패', code, e.message);
    });
  }
  /* 분봉 — 토스 연결 시 실제 1분봉 약 2거래일치 (공공데이터는 일봉만 제공) */
  const realMin = {};
  function loadRealMinutes(code){
    if (realMin[code] || !QT.Feed.canFetchCandles()) return;
    realMin[code] = true;
    QT.Feed.fetchCandles(code, '1m', 800).then(function (list) {
      if (!M.setMinutes(code, list, 'toss')) return;
      if (code === state.code && (state.tf === '1m' || state.tf === '5m')) loadSymbol(true);
    }).catch(function (e) {
      delete realMin[code];
      console.warn('[QT] 분봉 조회 실패', code, e.message);
    });
  }
  /* 관심종목도 전일 대비가 맞도록 한 종목씩 차례로 받는다 (차트 API 초당 20회 한도) */
  function loadRealDailyAll(){
    Object.keys(pos.items).concat(state.watchlist).reduce(function (p, code) {
      return p.then(function () { return loadRealDaily(code); });
    }, loadRealDaily(state.code));
  }
  function refreshLive(){
    if (!M.hasData(state.code) || M.needsDaily(state.code)) return;
    bars = M.series(state.code, state.tf);
    computeAnalysis();
    if (chart.ready) updateLastPoints();
    renderLegend(null);
    renderQuote();
    renderAnalysis();
  }
  /* 마지막 봉만 갱신 — 새 봉이 열리면 세 창 모두 같은 시각의 점(값이 없으면 빈 점)을 받아야 날짜가 맞는다 */
  function updateLastPoints(){
    pushLastBar();
    const i = bars.length - 1, t = sec(bars[i].t);
    timeIndex.set(t, i);
    const pt = function (v) { return v != null ? { time:t, value:v } : { time:t }; };
    if (state.ind.ma){
      chart.series.ma20.update(pt(ind.sma20[i]));
      chart.series.ma50.update(pt(ind.sma50[i]));
      chart.series.ma200.update(pt(ind.sma200[i]));
    }
    if (state.ind.bb){
      chart.series.bbUp.update(pt(ind.bbUp[i]));
      chart.series.bbLow.update(pt(ind.bbLow[i]));
    }
    chart.series.rsi.update(pt(ind.rsi[i]));
    chart.series.macdLine.update(pt(ind.macd[i]));
    chart.series.macdSignal.update(pt(ind.macdSignal[i]));
    const h = ind.macdHist[i];
    chart.series.macdHist.update(h != null ? { time:t, value:h, color: h >= 0 ? COLORS.upFill : COLORS.downFill } : { time:t });
  }
  function select(code){
    if (!M.BY_CODE[code]) return;
    state.code = code;
    setView('stock');
    renderList(); loadSymbol(true); subscribeAll();
    if (window.innerWidth <= 900) closeDrawer();
  }

  /* ---------------- 화면 전환 (홈 · 종목 분석 · 주식 공부) ---------------- */
  function setView(v){
    if (v !== 'home' && v !== 'stock' && v !== 'learn' && v !== 'ranking') return;
    const changed = state.view !== v;
    state.view = v;
    document.body.dataset.view = v;
    $$('#vnav button').forEach(function (b) {
      const on = b.dataset.view === v;
      b.classList.toggle('on', on);
      if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    });
    try { localStorage.setItem(VIEW_KEY, v); } catch (e) {}
    if (v === 'stock'){
      /* 차트는 종목 분석 화면을 처음 열 때 만든다 — 홈에서 시작하면 차트 작업을 미루고, 폭 0인 상태로 만들지 않도록 */
      if (!chart.ready && !chart.failed){
        buildCharts();
        if (bars.length && ind){ paintChart(true); renderLegend(null); }
      } else {
        resizeCharts();
        if (pendingReset){ pendingReset = false; defaultRange(); }
      }
    } else {
      if (isFs()) setFs(false);
      if (v === 'home'){ if (QT.Home) QT.Home.render(); if (QT.WatchBoard) QT.WatchBoard.render(); }
      else if (v === 'ranking') QT.Ranking.show();
      else if (QT.Learn) QT.Learn.show();
    }
    /* 공부 화면을 벗어나면 주소의 #learn/<주제> 를 지운다 (새로고침 때 공부 화면으로 되돌아가지 않도록) */
    if (v === 'ranking') history.replaceState(null,'',location.pathname + location.search + '#ranking');
    else if (location.hash === '#ranking') history.replaceState(null,'',location.pathname + location.search);
    if (v !== 'learn' && /^#learn(\/|$)/.test(location.hash)) history.replaceState(null, '', location.pathname + location.search);
    if (changed) window.scrollTo(0, 0);
  }
  function openPanel(p){
    setView('stock');
    const b = $('#side-tabs button[data-panel="' + p + '"]');
    if (b && !b.classList.contains('on')) b.click();
  }
  /* 주식 공부 ↔ 다른 화면 이동 */
  function goFromLearn(where){
    if (where === 'learn') setView('learn');
    else if (where === 'home') setView('home');
    else if (where === 'macro') openMacro();
    else openPanel(where === 'value' ? 'value' : 'analysis');
  }
  function openLearn(id){
    if (!QT.Learn) return;
    QT.Learn.openTopic(id);
    setView('learn');
  }
  /* 홈의 '전체 일정 · 증시 뉴스' → 종목 분석 화면의 글로벌 매크로 탭 */
  function openMacro(){
    setView('stock');
    const b = $('#side-tabs button[data-panel="macro"]');
    if (b) b.click();
    const aside = $('.aside');
    if (aside && aside.getBoundingClientRect().top > window.innerHeight * 0.5) aside.scrollIntoView({ behavior:'smooth', block:'start' });
  }

  /* ---------------- 이벤트 ---------------- */
  $('#wl').addEventListener('click', function (e) {
    const star = e.target.closest('[data-star]');
    if (star){
      e.stopPropagation();
      toggleWatch(star.dataset.star);
      return;
    }
    const row = e.target.closest('.wl-row, .scr-card');
    if (row) select(row.dataset.code);
  });
  const qEl = $('#q');
  qEl.addEventListener('input', function (e) { state.q = e.target.value; renderAC(); });
  qEl.addEventListener('focus', function () { if (state.q) renderAC(); });
  qEl.addEventListener('keydown', function (e) {
    if (!state.ac.open){
      if (e.key === 'ArrowDown' && state.q) renderAC();
      return;
    }
    if (e.key === 'ArrowDown'){ e.preventDefault(); moveAC(1); }
    else if (e.key === 'ArrowUp'){ e.preventDefault(); moveAC(-1); }
    else if (e.key === 'Enter'){
      const it = state.ac.items[state.ac.sel];
      if (it){ e.preventDefault(); pickAC(it.code); }
    } else if (e.key === 'Escape'){ closeAC(); }
  });
  $('#ac').addEventListener('mousedown', function (e) {
    const star = e.target.closest('[data-star]');
    if (star){                                       // 별: 목록을 닫지 않고 관심종목만 바꾼다 (여러 종목을 이어서 담을 수 있게)
      e.preventDefault();
      const code = star.dataset.star;
      toggleWatch(code);
      star.classList.toggle('on', inWL(code));
      star.setAttribute('aria-label', '관심종목 ' + (inWL(code) ? '해제' : '추가'));
      return;
    }
    const it = e.target.closest('.ac-item');
    if (it){ e.preventDefault(); pickAC(it.dataset.code); }
  });
  $('#q-star').addEventListener('click', function () { toggleWatch(state.code); });
  document.addEventListener('click', function (e) {
    if (!e.target.closest('.search')) closeAC();
  });

  $('#tabs').addEventListener('click', function (e) {
    const b = e.target.closest('button'); if (!b) return;
    state.tab = b.dataset.tab;
    $$('#tabs button').forEach(function (x) { x.classList.toggle('on', x === b); });
    renderList();
  });
  $('#mkt').addEventListener('click', function (e) {
    const b = e.target.closest('button'); if (!b) return;
    state.mkt = b.dataset.mkt;
    $$('#mkt button').forEach(function (x) { x.classList.toggle('on', x === b); });
    renderList();
  });
  $('#side-tabs').addEventListener('click', function (e) {
    const b = e.target.closest('button'); if (!b) return;
    state.panel = b.dataset.panel;
    $$('#side-tabs button').forEach(function (x) { x.classList.toggle('on', x === b); });
    $('#panel-analysis').hidden = state.panel !== 'analysis';
    $('#panel-value').hidden = state.panel !== 'value';
    $('#panel-sepa').hidden = state.panel !== 'sepa';
    $('#panel-macro').hidden = state.panel !== 'macro';
    if (QT.Value) QT.Value.setVisible(state.panel === 'value');
    if (QT.SepaView) QT.SepaView.setVisible(state.panel === 'sepa');
    if (NEWS) NEWS.active = state.panel === 'macro';
    if (state.panel === 'macro'){
      renderMacro();
      if (NEWS) NEWS.start().refresh();
    }
    /* 탭이 상단에 붙은 채(모바일) 다른 패널로 바꾸면 그 패널의 처음부터 보이도록 */
    const aside = $('.aside');
    if (window.innerWidth <= 900 && aside.getBoundingClientRect().top < 60) aside.scrollIntoView({ block:'start' });
  });
  function chipGroup(sel, onPick){
    $(sel).addEventListener('click', function (e) {
      const b = e.target.closest('button'); if (!b) return;
      $$(sel + ' button').forEach(function (x) { x.classList.toggle('on', x === b); });
      onPick(b.dataset.cat || '');
    });
  }
  chipGroup('#mc-filter', function (c) { state.mcCat = c; state.mcMore = false; renderMacroList(); });
  chipGroup('#news-filter', function (c) { state.newsCat = c; renderNews(); });
  $('#mc-more').addEventListener('click', function () { state.mcMore = true; renderMacroList(); });
  $('#mc-list').addEventListener('click', function (e) {
    const row = e.target.closest('.tl[data-code]');
    if (row) select(row.dataset.code);
  });
  $('#earn-more').addEventListener('click', function () { state.earnMore = true; renderEarnings(); });
  $('#earn-list').addEventListener('click', function (e) {
    const row = e.target.closest('[data-code]');
    if (row) select(row.dataset.code);
  });
  $('#news-refresh').addEventListener('click', function () { if (NEWS) NEWS.refresh(true); });
  $('#posn').addEventListener('submit', function (e) {
    e.preventDefault();
    const avg = numIn($('#posn-avg').value), qty = numIn($('#posn-qty').value);
    if (!avg){ $('#posn-form').classList.add('err'); $('#posn-avg').focus(); return; }
    const previous = pos.items[state.code] || {};
    pos.items[state.code] = Object.assign({}, previous, { avg:avg, qty:qty,
      riskBudget:numIn($('#posn-risk').value), cash:numIn($('#posn-cash').value) });
    if (PN.rebase(pos.items[state.code], previous.avg)) toast('손절 이탈 기록이 있던 보호선을 지우고 새 평단가로 다시 긋습니다');
    subscribeAll();
    savePos(); posEdit = null; refreshPosition();
  });
  $('#posn').addEventListener('click', function (e) {
    const b = e.target.closest('button[data-act]'); if (!b) return;
    const act = b.dataset.act;
    if (act === 'edit') posEdit = state.code;
    else if (act === 'cancel') posEdit = null;
    else if (act === 'del'){ delete pos.items[state.code]; savePos(); posEdit = null; subscribeAll(); }
    else {
      const k = act.slice(0, -1);                     // stop- · stop+ · take- · take+
      const before = pos.rule[k];
      pos.rule[k] = PN.mult(pos.rule[k] + (act.slice(-1) === '+' ? 1 : -1) * PN.RULE.step, pos.rule[k]);
      /* 손절 배수를 줄일 때만 저장된 손절선을 올린다. 늘릴 때는 그대로 둔다(내리지 않음).
         평단가를 올려 둔 종목은 새 손절선이 익절선 이상이 될 수 있어, 그런 종목은 바꾸지 않는다 */
      let blocked = 0;
      if (k === 'stop' && pos.rule.stop < before) Object.keys(pos.items).forEach(function (code) {
        if (PN.tighten(pos.items[code], pos.rule.stop) === 'invalid') blocked++;
      });
      savePos();
      if (blocked) toast(blocked + '종목은 새 손절선이 익절선 이상이 되어 기존 손절선을 유지했습니다');
    }
    refreshPosition();
    if (act === 'edit'){ const i = $('#posn-avg'); if (i){ i.focus(); i.select(); } }
  });
  /* 잔고 가져오기 — 여러 종목의 평단가를 한 번에 (importer.js). 가져온 값은 손으로 넣은 것과 같은 곳에 저장한다 */
  $('#posn-import').addEventListener('click', function () { if (QT.Importer) QT.Importer.open(); });
  if (QT.Importer) QT.Importer.init({
    get:function (code) { return pos.items[code] || null; },
    count:function () { return Object.keys(pos.items).length; },
    /** @param list [{code, avg, qty}]  @param opt { watch: 관심종목에도 추가, replace: 목록에 없는 기존 평단가 삭제 } */
    apply:function (list, opt) {
      const keep = {};
      let rebased = 0;
      list.forEach(function (x) {
        const prev = pos.items[x.code];
        pos.items[x.code] = Object.assign({}, prev, { avg:x.avg, qty:x.qty || null }); keep[x.code] = true;
        if (prev && PN.rebase(pos.items[x.code], prev.avg)) rebased++;
      });
      let removed = 0, added = 0;
      if (opt.replace) Object.keys(pos.items).forEach(function (c) { if (!keep[c]){ delete pos.items[c]; removed++; } });
      savePos();
      if (opt.watch) list.forEach(function (x) { if (!inWL(x.code)){ state.watchlist.push(x.code); added++; } });
      if (added){ saveWL(); renderList(); subscribeAll(); syncStar(); }
      subscribeAll(); posEdit = null; refreshPosition();
      toast(list.length + '종목의 평단가를 저장했습니다' + (removed ? ' · ' + removed + '종목 삭제' : '') + (added ? ' · 관심종목 ' + added + '개 추가' : '') + (rebased ? ' · 이탈 기록이 있던 ' + rebased + '종목은 보호선을 새로 긋습니다' : ''));
    }
  });
  $('#combo-strip').addEventListener('click', function () {
    const b = $('#side-tabs button[data-panel="value"]');
    if (b) b.click();
    $('#side-tabs').scrollIntoView({ behavior:'smooth', block:'nearest' });
  });
  if (NEWS) NEWS.on(function () { if (state.panel === 'macro') renderNews(); });
  function setTf(tf){
    state.tf = tf;
    $$('#tf-seg button').forEach(function (x) { x.classList.toggle('on', x.dataset.tf === tf); });
    loadSymbol(true);
  }
  $('#tf-seg').addEventListener('click', function (e) {
    const b = e.target.closest('button'); if (!b || b.disabled) return;
    setTf(b.dataset.tf);
  });
  /* 공공데이터 종가 모드에서는 분봉이 없다 — 토스증권 연결 시 실제 1분봉 */
  function feedMode(){ return (QT.Feed.status && QT.Feed.status.mode) || 'connecting'; }
  function syncTfAvail(){
    const off = feedMode() === 'static';
    $$('#tf-seg button[data-tf="1m"], #tf-seg button[data-tf="5m"]').forEach(function (b) {
      b.disabled = off;
      b.title = off ? '공공데이터는 일봉만 제공합니다 — 분봉은 토스증권 실시간 연결 시 표시됩니다' : '';
    });
    if (off && (state.tf === '1m' || state.tf === '5m')) setTf('1D');
  }
  $('#ind-seg').addEventListener('click', function (e) {
    const b = e.target.closest('button'); if (!b) return;
    const k = b.dataset.ind;
    state.ind[k] = !state.ind[k];
    b.classList.toggle('on', state.ind[k]);
    if (k === 'tgt'){ paintTargetLines(); chart.price && chart.price.priceScale('right').applyOptions({ autoScale:true }); return; }
    if (k === 'sig'){ paintMarkers(); return; }
    paintChart(false); renderLegend(null);
  });

  $('#vnav').addEventListener('click', function (e) {
    const b = e.target.closest('button[data-view]'); if (b) setView(b.dataset.view);
  });
  $('#chart-ctl').addEventListener('click', function (e) {
    const b = e.target.closest('button'); if (!b) return;
    if (b.id === 'fs-btn') return setFs(!isFs());
    if (b.dataset.z === 'in') zoomBy(0.8);
    else if (b.dataset.z === 'out') zoomBy(1.25);
    else if (b.dataset.z === 'reset') defaultRange();
  });
  document.addEventListener('fullscreenchange', function () {
    if (!document.fullscreenElement && isFs()) setFs(false);    // 브라우저에서 Esc 로 나간 경우
  });
  document.addEventListener('keydown', function (e) {
    if (state.view !== 'stock' || e.altKey || e.ctrlKey || e.metaKey) return;
    if (/^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName) || document.body.classList.contains('modal-lock') || (QT.Home && QT.Home.popOpen)) return;
    const fs = isFs();
    if (e.key === 'Escape' && fs){ setFs(false); return; }
    if (e.key === 'f' || e.key === 'F'){ e.preventDefault(); setFs(!fs); return; }
    if (e.key === '+' || e.key === '='){ e.preventDefault(); zoomBy(0.8); }
    else if (e.key === '-' || e.key === '_'){ e.preventDefault(); zoomBy(1.25); }
    else if (e.key === '0'){ e.preventDefault(); defaultRange(); }
    else if (fs && e.key === 'ArrowLeft'){ e.preventDefault(); panBy(-120); }
    else if (fs && e.key === 'ArrowRight'){ e.preventDefault(); panBy(120); }
  });

  /* 서랍이 열려 있는 동안 뒤 화면이 같이 스크롤되지 않게 잠근다 (CSS 는 900px 이하에서만 적용) */
  function openDrawer(){ $('#side').classList.add('open'); $('#scrim').classList.add('show'); document.body.classList.add('drawer-lock'); }
  function closeDrawer(){ $('#side').classList.remove('open'); $('#scrim').classList.remove('show'); document.body.classList.remove('drawer-lock'); }
  $('#menu-btn').addEventListener('click', function () { $('#side').classList.contains('open') ? closeDrawer() : openDrawer(); });
  $('#scrim').addEventListener('click', closeDrawer);
  /* 모바일 상단 검색 버튼 — 서랍을 열고 바로 입력할 수 있게 (같은 탭 동작 안에서 포커스해야 키보드가 뜬다) */
  $('#search-btn').addEventListener('click', function () {
    openDrawer();
    $('#side').scrollTop = 0;
    $('#q').focus({ preventScroll:true });
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && $('#side').classList.contains('open') && !state.ac.open) closeDrawer();
  });

  /* ---------------- 연결 설정 ---------------- */
  function fillModal(provider){
    const c = QT.Feed.getConfig(), toss = provider === 'toss', remote = provider === 'toss' || provider === 'kis';
    const p = provider === 'kis' ? c.kis : c.toss;
    $('#fld-proxy').hidden = $('#fld-ws').hidden = !remote;
    $('#m-save').textContent = remote ? '연결하기' : '저장';
    $('#f-proxy').value = p.proxyBase || (toss ? QT.TOSS_DEFAULT_PROXY : '');
    $('#f-proxy').placeholder = toss ? QT.TOSS_DEFAULT_PROXY : 'https://my-server.com/kis';
    $('#f-token').value = provider === 'kis' ? (c.kis.approvalKey || '') : (c.toss.key || '');
    $('#f-token').placeholder = toss ? '이 PC의 프록시는 비워 두세요' : 'KIS approval_key';
    $('#f-token-label').textContent = toss ? '프록시 접속 키 (원격 서버일 때)' : 'KIS approval_key (개발용)';
    $('#f-ws').value = p.wsUrl || '';
    $('#f-ws').placeholder = toss ? '비우면 프록시 주소 + /ws' : 'wss://... (미입력 시 REST 1초 폴링)';
    $('#fld-token').hidden = !remote;
    $('#toss-guide').hidden = !toss;
  }
  /* 연결 링크 — #toss=<프록시 주소>&key=<접속 키> (tools/server/setup.sh 가 출력)
     바로 연결하지 않고 설정창에 채워 보여준다 — 남이 보낸 링크로 모르는 서버에 붙지 않도록.
     키가 방문 기록에 남지 않게 주소창에서는 즉시 지운다. */
  function readConnectLink(){
    const h = new URLSearchParams(location.hash.slice(1)), proxy = h.get('toss');
    if (!proxy) return null;
    history.replaceState(null, '', location.pathname + location.search);
    if (!/^https?:\/\/[^\s]+$/.test(proxy)) return null;
    return { proxy:proxy.replace(/\/$/, ''), key:h.get('key') || '' };
  }
  const connectLink = readConnectLink();

  function openModal(prefill){
    const c = QT.Feed.getConfig(), provider = prefill ? 'toss' : c.provider;
    $('#f-provider').value = provider;
    fillModal(provider);
    if (prefill){ $('#f-proxy').value = prefill.proxy; $('#f-token').value = prefill.key; $('#f-ws').value = ''; }
    $('#link-note').hidden = !prefill;
    $('#link-note-url').textContent = prefill ? prefill.proxy : '';
    if (NEWS){
      const n = NEWS.getConfig();
      $('#f-news-mode').value = n.mode;
      $('#f-news-proxy').value = n.proxy || '';
      $('#f-news-proxy-wrap').hidden = n.mode !== 'proxy';
    }
    $('#modal').classList.add('show');
    document.body.classList.add('modal-lock');
    $('#modal .m-body').scrollTop = 0;
  }
  $('#f-provider').addEventListener('change', function () { fillModal(this.value); });
  function closeModal(){ $('#modal').classList.remove('show'); document.body.classList.remove('modal-lock'); }
  $('#settings-btn').addEventListener('click', function () { openModal(); });
  $('#connect-btn').addEventListener('click', function () { openModal(); });
  $('#m-cancel').addEventListener('click', closeModal);
  $('#modal').addEventListener('click', function (e) { if (e.target === $('#modal')) closeModal(); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeModal(); });
  $('#f-news-mode').addEventListener('change', function (e) { $('#f-news-proxy-wrap').hidden = e.target.value !== 'proxy'; });
  $('#m-save').addEventListener('click', function () {
    if (NEWS){
      const prev = NEWS.getConfig(), mode = $('#f-news-mode').value, proxy = $('#f-news-proxy').value.trim();
      if (prev.mode !== mode || (prev.proxy || '') !== proxy) NEWS.applyConfig({ mode:mode, proxy:proxy });
    }
    const provider = $('#f-provider').value;
    const proxy = $('#f-proxy').value.trim(), token = $('#f-token').value.trim(), ws = $('#f-ws').value.trim();
    QT.Feed.applyConfig(provider === 'kis'
      ? { provider:provider, kis:{ proxyBase:proxy, approvalKey:token, wsUrl:ws } }
      : { provider:provider, toss:{ proxyBase:proxy, wsUrl:ws, key:token } });
    closeModal();
  });

  /* ---------------- 피드 ---------------- */
  function subscribeAll(){
    const codes = Array.from(new Set(Object.keys(pos.items).concat([state.code], state.watchlist)));
    QT.Feed.subscribe(codes);
    loadRealDailyAll();
  }
  const FEED_TEXT = { live:'실시간 수신 중', mock:'모의 시세 (데모)', connecting:'연결 중', error:'연결 실패', static:'종가 기준' };
  QT.Feed.on('status', function (s) {
    if (s.mode === 'live') { Object.keys(realDaily).forEach(function (code) { delete realDaily[code]; }); loadRealDailyAll(); }
    const pill = $('#feed-pill'), tag = $('#live-tag');
    pill.dataset.mode = s.mode;
    $('#feed-text').textContent = s.mode === 'live' ? '실시간' : s.mode === 'static' ? '공공데이터' : FEED_TEXT[s.mode] || s.mode;
    pill.title = s.reason || '';
    tag.dataset.mode = s.mode;
    $('#live-tag-text').textContent = FEED_TEXT[s.mode] || s.mode;
    tag.title = s.reason || '';
    $('#acct-state').textContent = s.mode === 'live' ? '실시간 연결됨' : s.mode === 'mock' ? '모의 데이터 모드'
      : s.mode === 'static' ? '공공데이터 종가 모드' : (s.reason || '연결 중');
    $('#acct-source').textContent = s.source || '—';
    $('#connect-btn').innerHTML = s.mode === 'live' ? '<i data-lucide="settings-2"></i>연결 설정 변경' : '<i data-lucide="plug-zap"></i>토스증권 실시간 연결';
    syncTfAvail();
    if (analysis && !M.needsDaily(state.code)) renderQuote();
    icons();
  });

  setInterval(tickHero, 1000);
  let dirty = false, lastPanel = 0, lastReconcile = 0, lastPermissionPaint = 0;
  QT.Feed.on('tick', function (t) {
    const item = pos.items[t.code], live = M.liveState(t.code);
    if (live && live.mode !== 'mock' && PN.observe(item, t)) savePos();
    if (t.code === state.code) dirty = true;
  });
  setInterval(function () {
    if (document.hidden) return;
    const now = Date.now();
    if (QT.Feed.canFetchCandles() && now - lastReconcile > 60000) {
      lastReconcile = now; Object.keys(realDaily).forEach(function (code) { delete realDaily[code]; }); loadRealDailyAll();
    }
    if (QT.Screener && QT.Screener.cfg.on) QT.Screener.tick($('#wl'), state.tab, state.mkt, state.watchlist);
    else refreshRowPrices();
    if (QT.WatchBoard) QT.WatchBoard.tick();
    if (dirty && now - lastPanel > 1000){ dirty = false; lastPanel = now; refreshLive(); }
    if (analysis && now - lastPermissionPaint > 10000) { lastPermissionPaint = now; renderAnalysis(); }
    const at = QT.Feed.lastTickAt;
    $('#live-tag-time').textContent = feedMode() === 'static' ? lastBarDay() : at ? hhmmss(at) : '--:--:--';
    const ago = at ? Math.round((now - at) / 1000) : null;
    $('#acct-latency').textContent = ago == null ? '—' : (ago < 2 ? '방금 전' : ago + '초 전');
  }, 700);

  /* 종가 기준 모드에서 차트 우상단에 보여 줄 마지막 일봉 날짜 */
  function lastBarDay(){
    const d = M.hasData(state.code) && !M.needsDaily(state.code) ? M.daily(state.code) : null;
    if (!d || !d.length) return '';
    const t = new Date(d[d.length - 1].t);
    return pad2(t.getUTCMonth() + 1) + '.' + pad2(t.getUTCDate());
  }

  /* ---------------- 시작 ---------------- */
  function boot(){
    icons();
    if (QT.Home) QT.Home.init({ select:select, openMacro:openMacro, tip:tip });
    if (QT.Value) QT.Value.init({ select:select, tip:tip });
    if (QT.SepaView) QT.SepaView.init({ tip:tip, openPanel:openPanel });
    /* 홈 최상단 — 관심종목 + 평단가를 넣은 보유 종목의 등락과 알고리즘 신호 */
    if (QT.WatchBoard) QT.WatchBoard.init({
      codes:function () { return Array.from(new Set(state.watchlist.concat(Object.keys(pos.items)))); },
      held:function () { return pos.items; }, select:select, openPanel:openPanel, posOf:posOf, tip:tip
    });
    if (QT.Screener) QT.Screener.init({ select:select, refresh:renderList, current:function () { return state.code; } });
    window.addEventListener('hashchange',function(){ if(location.hash==='#ranking')setView('ranking'); });
    if (QT.Learn) QT.Learn.init({ go:goFromLearn });
    setView(state.view);                              // 종목 분석 화면이면 여기서 차트를 만든다
    /* 시장 스냅샷(예상치 · 이번 주 확정 일정)이 도착하면 매크로 탭 일정도 다시 그린다 */
    if (QT.Markets) QT.Markets.on(function (kind) {
      if (kind === 'snapshot' && state.panel === 'macro'){ renderMacroList(); renderEarnings(); }
      if (kind === 'snapshot' || kind === 'live'){
        refreshMarket();
        if (state.view==='ranking') QT.Ranking.refresh();
        if (QT.Screener && QT.Screener.cfg.on) QT.Screener.tick($('#wl'), state.tab, state.mkt, state.watchlist);
      }
    });
    $('#wl').innerHTML = '<div class="loading">종목 데이터를 불러오는 중…</div>';
    M.init().then(function (meta) {
      QT.Ranking.init(function(code){
        state.tf='1D';
        $$('#tf-seg button').forEach(b=>b.classList.toggle('on',b.dataset.tf==='1D'));
        select(code);
        openPanel('analysis');
      });
      QT.Search.build(M.UNIVERSE.map(function (s) {
        return { c:s.code, n:s.name, e:s.en, m:s.market, t:s.type, cur:s.cur };
      }));
      if (!M.BY_CODE[state.code]) state.code = M.UNIVERSE[0].code;
      FX.onChange(function () {
        renderQuote();
        refreshRowPrices();
      }).init();
      renderList();
      loadSymbol(true);
      subscribeAll();
      QT.Feed.start();
      if (connectLink) openModal(connectLink);
      /* 일봉·일정은 뒤늦게 도착 — 도착 시 현재 종목을 다시 그린다 */
      M.onLate(function (kind) {
        if (kind === 'history'){ renderList(); loadSymbol(true); }
        else if (kind === 'fundamentals'){ if (QT.Screener && QT.Screener.cfg.on){ QT.Screener.invalidate(); renderList(); } }
        else if (kind === 'events'){
          if (state.panel === 'macro') renderMacro();
          if (analysis) renderAnalysis();
          if (QT.Home) QT.Home.renderDday();
        }
        const m = M.meta();
        if (m.real) console.info('[QT] 실제 일봉 ' + m.real + '종목 로드');
      });
      const src = meta.source === 'bundle'
        ? meta.count.toLocaleString('ko-KR') + '종목 · 실제 일봉 ' + meta.real + '종목'
        : '오프라인 시드 데이터';
      $('#acct-universe') && ($('#acct-universe').textContent = src);
      console.info('[QT] 데이터셋', meta);
    }).catch(function (e) {
      console.error(e);
      $('#wl').innerHTML = '<div class="empty">데이터를 불러오지 못했습니다.<br>새로고침해 주세요.</div>';
    });
  }
  boot();
})(window.QT);
