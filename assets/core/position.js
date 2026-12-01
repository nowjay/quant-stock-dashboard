/* 포지션별 보호선과 최초 이탈을 저장한다. 손절선은 자동으로 내리지 않는다. */
window.QT = window.QT || {};
(function (QT) {
  'use strict';

  const RULE = { stop:2, take:3, min:0.5, max:10, step:0.5 };   // 기본 배수 · 조정 범위
  const BUY = 18;                                               // 종합 의견 '매수' 하한 (scoring.js verdictOf)
  const NEAR = 0.5;                                             // 선까지 이 ATR 이내면 '근접'
  const GAP = 1;                                                // 추가 수량은 손절선보다 이 ATR 만큼 낮게 팔리는 경우까지 예산에 넣는다 (검증 전 기본값)
  const ACTIONS = {
    cut:  { label:'매도 · 손절', tone:'cut' },
    take: { label:'매도 · 익절', tone:'take' },
    add:  { label:'추가 매수 가능', tone:'add' },
    hold: { label:'보유', tone:'hold' }
  };

  function fin(v){ return v != null && isFinite(v); }
  function clamp(v, a, b){ return Math.max(a, Math.min(b, v)); }
  /** 배수를 조정 범위 안의 0.5 단위로 */
  function mult(v, def){ return fin(v) && v > 0 ? clamp(Math.round(v / RULE.step) * RULE.step, RULE.min, RULE.max) : def; }

  function protect(item, atr, rule, now){
    if (!item || !(item.avg > 0) || !(atr > 0) || !Number.isFinite(atr)) return false;
    const stop = item.avg - mult(rule && rule.stop, RULE.stop) * atr;
    const take = item.avg + mult(rule && rule.take, RULE.take) * atr;
    if (!(stop > 0)) return false;
    if (item.protection) return false;
    item.protection = { stop:stop, take:take, atr:atr, avg:item.avg, startedAt:now || Date.now(), breach:null };
    return true;
  }

  function observe(item, tick){
    const protection = item && item.protection;
    if (!protection || protection.breach || !Number.isFinite(tick.price) || !(tick.price > 0) || !Number.isFinite(tick.ts) || tick.ts < protection.startedAt) return false;
    if (tick.price > protection.stop) return false;
    protection.breach = { price:tick.price, ts:tick.ts };
    return true;
  }

  /* 마감 일봉 저가로 놓친 이탈을 찾는다 — 공공데이터 모드(체결 없음)나 앱을 닫아 둔 동안의 이탈.
     보호선을 저장한 날(UTC 거래일)의 봉은 저장 전 저가일 수 있어 보지 않고, 그 다음 거래일 봉부터 본다.
     장중 순서는 알 수 없으므로 시가가 이미 선 아래면 시가, 아니면 손절선 가격에 처음 닿은 것으로 기록한다.
     @param bars 마감된 일봉만 [{t, o, h, l, c}] (진행 중 봉은 호출부가 뺀다) */
  const DAY = 86400000;
  function observeBars(item, bars){
    const protection = item && item.protection;
    if (!protection || protection.breach || !bars || !bars.length || !Number.isFinite(protection.startedAt)) return false;
    const from = Math.floor(protection.startedAt / DAY);
    let i = bars.length;
    while (i > 0 && bars[i - 1] && Math.floor(bars[i - 1].t / DAY) > from) i--;
    for (; i < bars.length; i++){
      const b = bars[i];
      if (!b || !(b.l > 0) || !Number.isFinite(b.l) || b.l > protection.stop) continue;
      protection.breach = { price:b.o > 0 && b.o <= protection.stop ? b.o : protection.stop, ts:b.t, low:b.l, daily:true };
      return true;
    }
    return false;
  }

  /* 손절 배수를 줄였을 때 손절선을 올린다 (내리지는 않는다). 익절선 이상이 되면 바꾸지 않고 'invalid' 를 돌려준다 */
  function tighten(item, stopMult){
    const protection = item && item.protection;
    if (!protection || !(item.avg > 0)) return 'same';
    const next = Math.max(protection.stop, item.avg - mult(stopMult, RULE.stop) * protection.atr);
    if (!(next < protection.take)) return 'invalid';
    if (next === protection.stop) return 'same';
    protection.stop = next;
    return 'raised';
  }

  /** 저장된 보호선이 손절선 < 익절선인지 */
  function valid(protection){ return !!protection && protection.stop > 0 && protection.take > protection.stop; }

  /**
   * @param p.avg     평단가 (종목 통화)
   * @param p.price   현재가
   * @param p.atr     ATR(14) — 가격 단위
   * @param p.score   종합 의견 점수 (시장 반영 후, −100~+100)
   * @param p.market  소속 지수 상태 (Scoring.marketAt 결과). 없으면 시장은 판단에서 뺀다
   * @param p.rule    { stop, take } ATR 배수
   * @param p.qty     보유 수량 (선택 — 평가손익 계산용)
   * @returns {action:'cut'|'take'|'add'|'hold', label, tone, pnl(%), pnlAtr, amount, stop:{v, pctAvg, pct}, take:{…},
   *           pos(손절선 0 ~ 익절선 1), avgPos, conds:[{key, ok}], near:'stop'|'take'|null, rule, atr, atrPct}
   *          평단가 · 현재가 · ATR 중 하나라도 없으면 null
   */
  function judge(p){
    if (!p || !fin(p.avg) || !fin(p.price) || !fin(p.atr) || !(p.avg > 0) || !(p.price > 0) || !(p.atr > 0)) return null;
    const avg = p.avg, price = p.price, atr = p.protection ? p.protection.atr : p.atr;
    const kS = mult(p.rule && p.rule.stop, RULE.stop), kT = mult(p.rule && p.rule.take, RULE.take);
    const stop = p.protection ? p.protection.stop : avg - kS * atr, take = p.protection ? p.protection.take : avg + kT * atr;
    if (!(stop > 0) || !(take > stop)) return null;
    const qty = p.qty > 0 ? p.qty : 0, budget = p.riskBudget > 0 ? p.riskBudget : null;
    /* 계획손실 두 가지 — 손절선에 정확히 팔렸을 때(stopLoss)와 손절선보다 GAP ATR 낮게 팔렸을 때(stress).
       추가 수량은 stress 기준으로 기존 물량과 추가 물량의 손실을 함께 예산 안에 넣는다.
       손절선 바로 위에서도 1주당 위험이 GAP ATR 이상이라 수량이 급격히 커지지 않는다 */
    const stress = stop - GAP * atr;
    const sizeAt = function (exit) {
      const existing = qty ? Math.max(0, avg - exit) * qty : Infinity, per = price - exit;
      return budget > existing && p.cash > 0 && price > stop && per > 0
        ? Math.max(0, Math.min(Math.floor((budget - existing) / per), Math.floor(p.cash / price))) : 0;
    };
    const addQty = sizeAt(stress), addQtyAtStop = sizeAt(stop);
    /* 기존 물량만으로 예산을 넘는지 — 평단 기준(손절 시 평단 대비 손실)으로 비교한다 */
    const stopLoss = qty ? Math.max(0, avg - stop) * qty : null, stressLoss = qty ? Math.max(0, avg - stress) * qty : null;
    const giveBack = qty ? (price - stop) * qty : null;                      // 지금 평가액에서 손절선까지 되돌려줄 금액
    const over = budget && stopLoss != null && stopLoss > budget
      ? { amount:stopLoss - budget, fitQty:avg > stop ? Math.floor(budget / (avg - stop)) : null } : null;
    /* ETF 는 신규 매수 판정(Signal.entry)에서 시장 조건을 보지 않는다. 비교 지수가 없는 ETF 는 여기서도 막지 않는다 */
    const marketOk = p.market ? !p.market.risk && !p.market.downtrend : !!p.etf;
    /* 추가 매수 조건 — 손절선과 익절선 사이에 있을 때만 의미가 있다 */
    const conds = [
      { key:'trend',  ok:fin(p.score) && p.score >= BUY },
      { key:'market', ok:marketOk },
      { key:'data', ok:!!p.entry && p.entry.allowed },
      { key:'budget', ok:addQty > 0 },
      { key:'room',   ok:take - price >= price - stop }
    ];
    const action = (p.protection && p.protection.breach) || price <= stop ? 'cut' : price >= take ? 'take' : conds.every(function (c) { return c.ok; }) ? 'add' : 'hold';
    const inside = action === 'add' || action === 'hold';
    return {
      addQty:addQty, addQtyAtStop:addQtyAtStop, gap:GAP, stress:stress, loss:{ stop:stopLoss, stress:stressLoss, giveBack:giveBack }, over:over,
      startedAt:p.protection ? p.protection.startedAt : null, basisAvg:p.protection && fin(p.protection.avg) ? p.protection.avg : null, breach:p.protection && p.protection.breach, action:action, label:ACTIONS[action].label, tone:ACTIONS[action].tone,
      avg:avg, price:price, atr:atr, atrPct:atr / price * 100, rule:{ stop:kS, take:kT },
      pnl:(price / avg - 1) * 100, pnlAtr:(price - avg) / atr, amount:p.qty > 0 ? (price - avg) * p.qty : null, qty:p.qty > 0 ? p.qty : null,
      stop:{ v:stop, pctAvg:(stop / avg - 1) * 100, pct:(stop / price - 1) * 100 },
      take:{ v:take, pctAvg:(take / avg - 1) * 100, pct:(take / price - 1) * 100 },
      pos:(price - stop) / (take - stop), avgPos:(avg - stop) / (take - stop),
      conds:conds, near: !inside ? null : price - stop <= NEAR * atr ? 'stop' : take - price <= NEAR * atr ? 'take' : null
    };
  }

  /* 평단가가 바뀐 포지션 — 손절 이탈 기록이 있는 보호선은 지난 포지션의 것으로 보고 지운다(전량 매도 후 재매수 · 손절 뒤 새 진입).
     이탈 기록이 없으면 기존 보호선을 그대로 둔다(분할 매수로 평단이 바뀐 경우). 지웠으면 true */
  function rebase(item, prevAvg){
    if (!item || !item.protection || !item.protection.breach || !(prevAvg > 0) || Math.abs(item.avg - prevAvg) < 1e-9) return false;
    delete item.protection;
    return true;
  }

  QT.Position = { protect:protect, rebase:rebase, GAP:GAP, observe:observe, observeBars:observeBars, tighten:tighten, valid:valid, judge:judge, mult:mult, RULE:RULE, ACTIONS:ACTIONS };
})(window.QT);
