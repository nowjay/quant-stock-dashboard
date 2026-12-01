/* =============================================================
   sepa.js — SEPA(마크 미너비니의 Specific Entry Point Analysis) 판정 — 마감 일봉 기술 조건 + 실적 참고

   기술 조건 (판정에 사용 — tools/backtest_sepa.js 와 같은 정의)
     · Trend Template 8개
         ① 주가 > 150일선 · 200일선   ② 150일선 > 200일선   ③ 200일선이 22거래일(약 1개월) 전보다 높음
         ④ 50일선 > 150일선 · 200일선 ⑤ 주가 > 50일선      ⑥ 52주 저가 × 1.3 이상   ⑦ 52주 고가 × 0.75 이상
         ⑧ 상대강도(RS) 70 이상
     · RS 원점수 = 63 · 126 · 189 · 252거래일 수익률을 40 · 20 · 20 · 20% 가중 (IBD 방식 근사)
         국내 주식: 배포 때 전 종목 원점수로 만든 분위표(krx/screen.json 의 rsq)로 1~99 백분위
         분위표가 없거나 해외 종목: 소속 지수의 같은 원점수와 비교 — 지수보다 강하면 ⑧ 충족 (근사)
     · 베이스 · 피봇 (VCP 근사)
         돌파  = 종가가 직전 30거래일 최고가(피봇) 위 · 그 30일 깊이 25% 이하 · 직전 10거래일 변동폭 10% 이하 ·
                 거래량이 직전 50일 평균의 1.4배 이상
         베이스 = 오늘까지 30거래일 최고가를 피봇으로 보고 깊이 · 10일 변동폭을 잰다
   판정 (VERDICT)
     buy      매수 시점     TT 8/8 + 최근 5거래일 안에 돌파 + 지금 가격이 피봇 ~ 피봇 +5% (매수 구간)
     extended 추격 금지     TT 8/8 + 최근 돌파 + 피봇보다 5% 넘게 오름
     failed   돌파 실패     TT 8/8 + 최근 돌파 + 지금 가격이 피봇 아래로 되밀림
     setup    돌파 대기     TT 8/8 + 베이스가 얕고 좁음 (깊이 25% 이하 · 10일 변동폭 10% 이하), 아직 돌파 전
     watch    관찰          TT 8/8 이지만 베이스가 아직 넓음
     rs       RS 확인 필요  ①~⑦ 충족, RS 를 구할 수 없음
     avoid    조건 미충족   TT 중 하나라도 빠짐
     na       판단 불가     마감 일봉 253개 미만 (52주 · 1년 수익률 계산 불가)
   손절 기준: 매수가 −7% (미너비니가 말하는 최대 −10%까지). 과거 검증(SEPA_비교_백테스트.md)에서는 변동성이 큰 장에서
     10%가 나았으므로 ATR 대비 손절 폭도 함께 보여 준다
   실적 (참고 — 판정에는 넣지 않는다): 분기 EPS · 매출 전년 동기 대비, 영업이익률 개선, 연간 EPS 증가, ROE
   점수는 조건 충족 여부이며 상승 확률이 아니다. 주문을 내지 않는다
   ============================================================= */
window.QT = window.QT || {};
(function (QT) {
  'use strict';

  const RULE = {
    need:253, ma200Rise:22, low:1.3, high:0.75, rsMin:70,
    base:30, depth:0.25, tight:10, tightMax:0.10, volLen:50, volK:1.4,
    recent:5, chase:0.05, stop:0.07, stopMax:0.10
  };
  const RS_W = [[63, 0.4], [126, 0.2], [189, 0.2], [252, 0.2]];
  const VERDICT = {
    buy:      { label:'매수 시점',    tone:'good', rank:0 },
    setup:    { label:'돌파 대기',    tone:'blue', rank:1 },
    watch:    { label:'관찰',         tone:'neut', rank:2 },
    extended: { label:'추격 금지',    tone:'warn', rank:3 },
    failed:   { label:'돌파 실패',    tone:'bad',  rank:4 },
    rs:       { label:'RS 확인 필요', tone:'neut', rank:5 },
    avoid:    { label:'조건 미충족',  tone:'bad',  rank:6 },
    na:       { label:'판단 불가',    tone:'none', rank:7 }
  };
  /** Trend Template 8개를 모두 충족한 판정 (스크리너 '후보 전체') */
  const PASSED = { buy:true, setup:true, watch:true, extended:true, failed:true };

  function fin(v){ return v != null && isFinite(v); }
  function ymd(t){ const d = new Date(t); return d.getUTCFullYear() * 10000 + (d.getUTCMonth() + 1) * 100 + d.getUTCDate(); }
  function sma(c, i, n){
    if (i < n - 1) return null;
    let s = 0;
    for (let k = i - n + 1; k <= i; k++) s += c[k];
    return s / n;
  }
  function r1(v){ return Math.round(v * 10) / 10; }
  /** 부호 붙은 % 문자열 — 화면과 같은 기호(− U+2212) */
  function sp(v){ const x = r1(v); return (x > 0 ? '+' : x < 0 ? '−' : '') + Math.abs(x) + '%'; }

  /* ---------------- 상대강도 ---------------- */
  /** RS 원점수 — 종가 배열 c 의 i 번째 기준. 252거래일 전 종가가 없으면 null */
  function rsRaw(c, i){
    if (i == null) i = c.length - 1;
    if (i < 252) return null;
    let s = 0;
    for (let k = 0; k < RS_W.length; k++){
      const prev = c[i - RS_W[k][0]];
      if (!(prev > 0) || !(c[i] > 0)) return null;
      s += RS_W[k][1] * (c[i] / prev - 1);
    }
    return s;
  }
  /** 원점수 목록 → 1% ~ 99% 지점 값 99개 (오름차순). 표본이 50개 미만이면 백분위를 믿기 어려워 null */
  function quantiles(vals){
    const v = vals.filter(fin).sort(function (a, b) { return a - b; });
    if (v.length < 50) return null;
    const q = [];
    for (let k = 1; k <= 99; k++) q.push(Math.round(v[Math.floor((v.length - 1) * k / 100)] * 1e4) / 1e4);
    return q;
  }
  /** 원점수 → RS 1~99 (분위표에서 이 값 이하인 지점 수) */
  function rsPct(raw, q){
    if (!fin(raw) || !q || !q.length) return null;
    let lo = 0, hi = q.length;
    while (lo < hi){ const m = (lo + hi) >> 1; if (q[m] <= raw) lo = m + 1; else hi = m; }
    return Math.max(1, Math.min(99, lo));
  }
  /** 소속 지수의 RS 원점수 — h = [[yyyymmdd, 종가], …] 오름차순, day 이하 가장 최근 날 기준 */
  function indexRaw(h, day){
    if (!h || h.length < 253) return null;
    let lo = 0, hi = h.length - 1;
    if (h[0][0] > day) return null;
    while (lo < hi){ const m = (lo + hi + 1) >> 1; if (h[m][0] <= day) lo = m; else hi = m - 1; }
    return rsRaw(h.map(function (r) { return r[1]; }), lo);
  }

  /* ---------------- 베이스 · 돌파 ---------------- */
  /** j 번째 봉이 돌파 봉인가 — 맞으면 { j, pivot }, 아니면 null */
  function breakoutAt(bars, j){
    if (j < Math.max(RULE.base, RULE.volLen)) return null;
    let ph = -Infinity, pl = Infinity, th = -Infinity, tl = Infinity, vs = 0;
    for (let k = j - RULE.base; k < j; k++){ if (bars[k].h > ph) ph = bars[k].h; if (bars[k].l < pl) pl = bars[k].l; }
    for (let k = j - RULE.tight; k < j; k++){ if (bars[k].h > th) th = bars[k].h; if (bars[k].l < tl) tl = bars[k].l; }
    for (let k = j - RULE.volLen; k < j; k++) vs += bars[k].v || 0;
    const ok = bars[j].c > ph && (ph - pl) / ph <= RULE.depth && (th - tl) / th <= RULE.tightMax && vs > 0 && bars[j].v >= RULE.volK * vs / RULE.volLen;
    return ok ? { j:j, pivot:ph, volX:bars[j].v / (vs / RULE.volLen) } : null;
  }
  /** 오늘까지의 베이스 — 피봇(30일 최고가) · 깊이 · 10일 변동폭 · 최근 10일 거래량 / 50일 평균 */
  function baseAt(bars, i){
    let ph = -Infinity, pl = Infinity, th = -Infinity, tl = Infinity, v10 = 0, v50 = 0;
    for (let k = i - RULE.base + 1; k <= i; k++){ if (bars[k].h > ph) ph = bars[k].h; if (bars[k].l < pl) pl = bars[k].l; }
    for (let k = i - RULE.tight + 1; k <= i; k++){ if (bars[k].h > th) th = bars[k].h; if (bars[k].l < tl) tl = bars[k].l; v10 += bars[k].v || 0; }
    for (let k = i - RULE.volLen + 1; k <= i; k++) v50 += bars[k].v || 0;
    return { pivot:ph, depth:(ph - pl) / ph, tight:(th - tl) / th, dry:v50 > 0 ? (v10 / RULE.tight) / (v50 / RULE.volLen) : null };
  }
  function atrOf(bars, n){
    if (bars.length < n + 1) return null;
    let a = 0;
    for (let k = 1; k <= n; k++){ const b = bars[k], p = bars[k - 1].c; a += Math.max(b.h - b.l, Math.abs(b.h - p), Math.abs(b.l - p)); }
    a /= n;
    for (let k = n + 1; k < bars.length; k++){ const b = bars[k], p = bars[k - 1].c; a = (a * (n - 1) + Math.max(b.h - b.l, Math.abs(b.h - p), Math.abs(b.l - p))) / n; }
    return a;
  }

  /* ---------------- 판정 ---------------- */
  /**
   * @param bars  마감 일봉 (진행 중인 봉은 호출하는 쪽에서 뺀다)
   * @param opts.rsq    국내 전 종목 RS 분위표 (screen.json rsq) — 있으면 백분위로 판정
   * @param opts.bench  소속 지수 종가 [[yyyymmdd, 종가], …] — 분위표가 없을 때 지수 대비로 판정
   * @param opts.rsBasDt 분위표 기준일 (표시용)
   */
  function analyze(bars, opts){
    opts = opts || {};
    const n = bars ? bars.length : 0;
    if (n < RULE.need) return { key:'na', verdict:VERDICT.na, n:n, need:RULE.need, tt:[], count:0 };
    const c = bars.map(function (b) { return b.c; }), i = n - 1, p = c[i];
    const m50 = sma(c, i, 50), m150 = sma(c, i, 150), m200 = sma(c, i, 200), m200p = sma(c, i - RULE.ma200Rise, 200);
    let hi = -Infinity, lo = Infinity;
    for (let k = i - 251; k <= i; k++){ if (bars[k].h > hi) hi = bars[k].h; if (bars[k].l < lo) lo = bars[k].l; }

    /* 상대강도 */
    const raw = rsRaw(c, i);
    let rs = null;
    if (opts.rsq && fin(raw)) rs = { basis:'universe', raw:raw, v:rsPct(raw, opts.rsq), basDt:opts.rsBasDt || null, ok:rsPct(raw, opts.rsq) >= RULE.rsMin };
    else if (opts.bench && fin(raw)){
      const ir = indexRaw(opts.bench, ymd(bars[i].t));
      if (fin(ir)) rs = { basis:'index', raw:raw, idx:ir, gap:(raw - ir) * 100, ok:raw > ir };
    }

    const tt = [
      { key:'p150', label:'주가가 150일선 · 200일선 위', ok:p > m150 && p > m200, note:'150일선 ' + sp((p / m150 - 1) * 100) + ' · 200일선 ' + sp((p / m200 - 1) * 100) },
      { key:'m150', label:'150일선이 200일선 위', ok:m150 > m200, note:sp((m150 / m200 - 1) * 100) },
      { key:'m200', label:'200일선이 1개월 전보다 높음', ok:m200 > m200p, note:'1개월 ' + sp((m200 / m200p - 1) * 100) },
      { key:'m50', label:'50일선이 150일선 · 200일선 위', ok:m50 > m150 && m50 > m200, note:'150일선 대비 ' + sp((m50 / m150 - 1) * 100) },
      { key:'p50', label:'주가가 50일선 위', ok:p > m50, note:sp((p / m50 - 1) * 100) },
      { key:'low', label:'52주 저가보다 30% 이상 높음', ok:p >= RULE.low * lo, note:'저가 대비 ' + sp((p / lo - 1) * 100) },
      { key:'high', label:'52주 고가에서 25% 이내', ok:p >= RULE.high * hi, note:'고가 대비 ' + sp((p / hi - 1) * 100) },
      { key:'rs', label:rs && rs.basis === 'index' ? '상대강도: 소속 지수보다 강함' : '상대강도(RS) 70 이상', ok:rs ? rs.ok : null,
        note:!rs ? (fin(raw) ? '비교 자료 없음' : '1년 수익률 없음') : rs.basis === 'universe' ? 'RS ' + rs.v : '지수 대비 ' + sp(rs.gap) + 'p' }
    ];
    const pass7 = tt.slice(0, 7).every(function (x) { return x.ok; });
    const count = tt.filter(function (x) { return x.ok === true; }).length;
    const stage = tt[0].ok && tt[1].ok && tt[2].ok && tt[3].ok && tt[4].ok ? { n:2, label:'2단계 · 상승 추세' }
      : p < m200 && m200 < m200p ? { n:4, label:'4단계 · 하락 추세' } : { n:13, label:'전환 구간 (1 · 3단계)' };

    /* 돌파 · 베이스 */
    let bo = null;
    for (let j = i; j > i - RULE.recent && !bo; j--) bo = breakoutAt(bars, j);
    const base = baseAt(bars, i);
    let key;
    if (!pass7 || (rs && !rs.ok)) key = 'avoid';
    else if (!rs) key = 'rs';
    else if (bo){
      const ext = p / bo.pivot - 1;
      key = ext > RULE.chase ? 'extended' : p < bo.pivot ? 'failed' : 'buy';
    } else key = base.depth <= RULE.depth && base.tight <= RULE.tightMax ? 'setup' : 'watch';

    const pivot = bo ? bo.pivot : base.pivot;
    const ref = key === 'buy' || key === 'extended' || key === 'failed' ? p : pivot;
    const atr = atrOf(bars, 14);
    return {
      key:key, verdict:VERDICT[key], n:n, price:p, t:bars[i].t, tt:tt, count:count, pass7:pass7, rs:rs, stage:stage,
      ma:{ m50:m50, m150:m150, m200:m200 }, hi52:hi, lo52:lo,
      breakout:bo ? { pivot:bo.pivot, ago:i - bo.j, volX:bo.volX, ext:(p / bo.pivot - 1) * 100, dipped:dippedAfter(bars, bo, i) } : null,
      base:base, pivot:pivot, dist:(p / pivot - 1) * 100, zone:[pivot, pivot * (1 + RULE.chase)],
      stop:{ ref:ref, s7:ref * (1 - RULE.stop), s10:ref * (1 - RULE.stopMax) },
      atr:atr, atrPct:fin(atr) ? atr / p * 100 : null
    };
  }

  /** 돌파 뒤 오늘 전까지 피봇 아래로 마감한 날이 있었는지 — 있으면 '돌파 실패 후 회복' 이다 (판정은 바꾸지 않고 표시만) */
  function dippedAfter(bars, bo, i){
    for (let k = bo.j + 1; k < i; k++) if (bars[k].c < bo.pivot) return true;
    return false;
  }

  /** 스크리너 사전 계산 행에 넣을 요약 — build_screen.js 가 저장하고 브라우저가 fromRow 로 되살린다 */
  function toRow(a){
    if (!a || a.key === 'na') return null;
    const row = { k:a.key, n:a.count };
    if (a.rs && a.rs.basis === 'universe') row.r = a.rs.v;
    if (!PASSED[a.key]) return row;                    // 조건 미충족은 판정 · 충족 수 · RS 만 (파일 크기)
    row.pv = Math.round(a.pivot * 100) / 100; row.d = r1(a.dist);
    if (a.breakout) row.b = a.breakout.ago;
    return row;
  }
  function fromRow(sp){
    if (!sp || !VERDICT[sp.k]) return null;
    return { key:sp.k, verdict:VERDICT[sp.k], count:sp.n, pivot:sp.pv, dist:sp.d, rs:fin(sp.r) ? { basis:'universe', v:sp.r, ok:sp.r >= RULE.rsMin } : null,
      breakout:fin(sp.b) ? { ago:sp.b } : null, pre:true };
  }

  /* ---------------- 실적 (참고) ---------------- */
  function lastActual(sec, field){
    if (!sec || !sec.p || !sec[field]) return -1;
    for (let k = sec.p.length - 1; k >= 0; k--) if (!(sec.e && sec.e[k]) && fin(sec[field][k])) return k;
    return -1;
  }
  function growth(cur, prev){
    if (!fin(cur) || !fin(prev)) return null;
    if (prev <= 0) return cur > 0 ? { turn:true } : { v:null, loss:true };
    return { v:(cur / prev - 1) * 100 };
  }
  /**
   * @param f    재무 원자료 (QT.Fund.raw)
   * @param roe  TTM ROE (QT.Fund.analyze().v.roe) — 없으면 최근 실제 연간 ROE
   * @returns [{ key, label, ok:true|false|null, note }]
   */
  function earnings(f, roe){
    if (!f) return null;
    const Q = f.quarter || {}, A = f.annual || {}, out = [];
    function sameQ(k, field){
      const p = String(Q.p[k] || ''), y = +p.slice(0, 4), want = (y - 1) + p.slice(4);
      const j = Q.p.indexOf(want);
      return j >= 0 && !(Q.e && Q.e[j]) && fin(Q[field] && Q[field][j]) ? j : -1;
    }
    function qCheck(key, label, field, min){
      const k = lastActual(Q, field), j = k >= 0 ? sameQ(k, field) : -1;
      if (k < 0 || j < 0){ out.push({ key:key, label:label, ok:null, note:'전년 동기 자료 없음' }); return; }
      const g = growth(Q[field][k], Q[field][j]);
      if (g.turn) out.push({ key:key, label:label, ok:true, note:Q.p[k] + ' 흑자 전환' });
      else if (g.loss) out.push({ key:key, label:label, ok:false, note:Q.p[k] + ' 적자 지속' });
      else out.push({ key:key, label:label, ok:g.v >= min, note:Q.p[k] + ' ' + sp(g.v) });
    }
    qCheck('qeps', '분기 EPS 전년 동기 대비 +25% 이상', 'eps', 25);
    qCheck('qrev', '분기 매출 전년 동기 대비 +20% 이상', 'rev', 20);
    const km = lastActual(Q, 'opm'), jm = km >= 0 ? sameQ(km, 'opm') : -1;
    out.push(km < 0 || jm < 0 ? { key:'opm', label:'분기 영업이익률이 전년 동기보다 높음', ok:null, note:'전년 동기 자료 없음' }
      : { key:'opm', label:'분기 영업이익률이 전년 동기보다 높음', ok:Q.opm[km] > Q.opm[jm], note:r1(Q.opm[jm]) + '% → ' + r1(Q.opm[km]) + '%' });
    const ka = lastActual(A, 'eps'), ga = ka > 0 && fin(A.eps[ka - 1]) ? growth(A.eps[ka], A.eps[ka - 1]) : null;
    out.push(!ga ? { key:'aeps', label:'연간 EPS 전년 대비 +25% 이상', ok:null, note:'연간 자료 부족' }
      : ga.turn ? { key:'aeps', label:'연간 EPS 전년 대비 +25% 이상', ok:true, note:A.p[ka] + ' 흑자 전환' }
      : ga.loss ? { key:'aeps', label:'연간 EPS 전년 대비 +25% 이상', ok:false, note:A.p[ka] + ' 적자' }
      : { key:'aeps', label:'연간 EPS 전년 대비 +25% 이상', ok:ga.v >= 25, note:A.p[ka] + ' ' + sp(ga.v) });
    let rv = fin(roe) ? roe : null;
    if (rv == null){ const kr = lastActual(A, 'roe'); if (kr >= 0) rv = A.roe[kr]; }
    out.push({ key:'roe', label:'ROE 17% 이상', ok:rv == null ? null : rv >= 17, note:rv == null ? '자료 없음' : r1(rv) + '%' });
    return out;
  }

  QT.Sepa = { RULE:RULE, VERDICT:VERDICT, PASSED:PASSED, analyze:analyze, earnings:earnings, rsRaw:rsRaw, rsPct:rsPct, quantiles:quantiles,
    indexRaw:indexRaw, breakoutAt:breakoutAt, toRow:toRow, fromRow:fromRow };
})(window.QT);
