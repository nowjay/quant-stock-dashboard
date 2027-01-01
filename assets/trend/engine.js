'use strict';
const Trend = (() => {
  const indices = typeof module==='undefined' ? trendIndices : require('./indices.js');
  const DAYS = 100, INITIAL = 10000, FEE = 0.001;
  const KRW_INITIAL = 10000000;
  const rate = (equity,initial=INITIAL) => (equity / initial - 1) * 100;
  const market = c => c.exchange ? 'kr' : 'us';
  function indexWindow(date,country) {
    const snapshots = {};
    for(const [key,rows] of Object.entries(indices)) {
      // A US close on the same calendar date is still in the future at the Korean close.
      const prior = country==='kr' && key==='IXIC';
      const end = rows.findLastIndex(([d])=>prior ? d<date : d<=date)+1;
      snapshots[key] = rows.slice(Math.max(0,end-61),end);
    }
    return snapshots;
  }
  function levels(bars,i) {
    return {signalDate:bars[i-1][0],close:bars[i-1][4],
      high:Math.max(...bars.slice(i-21,i-1).map(b=>b[2])),
      low:Math.min(...bars.slice(i-11,i-1).map(b=>b[3]))};
  }
  // The breakout and exit thresholds exclude the signal candle. The annual high includes it.
  function indicators(bars, end=bars.length) {
    const {high,low,close,signalDate}=levels(bars,end);
    const year=end>=252 ? Math.max(...bars.slice(end-252,end).map(b=>b[2])) : null;
    return {high,low,year,close,signalDate};
  }
  function signal(bars, i, invested) {
    const {close,high,low} = levels(bars,i);
    if (invested) return close < low ? 'sell' : 'hold';
    return close > high ? 'buy' : 'hold';
  }

  // Compare executions against the active breakout cycle, not the best price in hindsight.
  function timingReview(bars,start,player,benchmark) {
    const trades = benchmark.log.filter(r=>r.qty).map(({date,day,action,price})=>({
      day,date,action,price,...levels(bars,start+day-1)
    }));
    const rows = [];
    let entry = 0;
    for (const p of player.log) {
      const {day,date,action,price,pct} = p;
      const ref = trades.find(t=>t.day===day);
      if (p.qty || ref) {
        const i=start+day-1;
        const prior=trades.findLast(t=>t.day<day);
        const later=trades.find(t=>t.day>day && t.action===action);
        const {close,high,low,signalDate}=levels(bars,i);
        let tag,anchor;
        if (!p.qty) {
          if (ref.action==='buy') tag=entry?'이미 보유':'진입하지 않음';
          else tag=entry?'이탈 후 보유':'보유분 없음';
        } else if (ref?.action===action) {
          tag=action==='buy'?'매수일 일치':pct===100?'매도일 일치':'이탈일 부분 매도';
        } else if (action==='buy') {
          if (ref) tag='이탈일 매수';
          else if (prior?.action==='buy') {
            anchor=prior;
            tag=entry?'추가 매수':'돌파 후 진입';
          } else {
            anchor=later;
            tag=later?'돌파 전 매수':'돌파 미확인';
          }
        } else if (ref) tag='돌파일 매도';
        else if (prior?.action==='buy') {
          anchor=later;
          tag=pct===100?'이탈 전 매도':'이탈 전 비중 축소';
        } else if (prior?.action==='sell' && prior.day>=entry) {
          anchor=prior;
          tag='이탈 후 매도';
        } else tag=close<low?'저가 이탈 매도':'기준은 관망';
        const horizon=Math.min(player.log.length-day,5);
        const row={day,date,price,tag,signalDate,close,high,low,
          mine:p.qty?{action,pct}:null,ref:ref?.action||null,
          relative:anchor?{day:anchor.day,diff:rate(price,anchor.price)}:null,
          horizon,move:rate(bars[i+horizon][4],price)};
        row.pattern=pattern(row,entry);
        rows.push(row);
      }
      if(!entry && p.shares)entry=day;
      if(!p.shares)entry=0;
    }
    const last=player.log.at(-1);
    if(last.exit || benchmark.log.at(-1).exit) rows.push({
      day:player.log.length, date:last.date, price:last.close, auto:true,tag:'종가 자동 청산',
      mine:last.exit?{action:'sell',pct:100}:null,ref:benchmark.log.at(-1).exit?'sell':null
    });
    return {trades,rows};
  }

  // Orders are chosen before bar i is exposed. Only the final session liquidates at close.
  function replay(bars, start, orders, initial=INITIAL, days=DAYS) {
    let cash = initial, shares = 0, avg = 0, peak = initial, drawdown = 0;
    const log = [];
    function trade(action, pct, price) {
      let qty = 0, fee = 0;
      if (action === 'buy') {
        if (!cash) throw Error('매수할 현금이 없습니다.');
        const budget = cash * pct / 100;
        qty = budget / (1 + FEE) / price;
        fee = qty * price * FEE;
        avg = (avg * shares + qty * price) / (shares + qty);
        shares += qty;
        cash = pct === 100 ? 0 : cash - budget;
      } else if (action === 'sell') {
        if (!shares) throw Error('매도할 주식이 없습니다.');
        qty = shares * pct / 100;
        fee = qty * price * FEE;
        cash += qty * price - fee;
        shares = pct === 100 ? 0 : shares - qty;
        if (!shares) avg = 0;
      }
      return {action, pct, qty, price, fee};
    }
    for (let i=start; i<bars.length; i++) {
      const [action,pct] = typeof orders === 'function' ? [orders(bars,i,shares),100] : orders[i-start];
      if (!['buy','sell','hold'].includes(action) || ![25,50,75,100].includes(pct)) throw Error('잘못된 주문입니다.');
      const [date, open,,, close] = bars[i];
      const row = trade(action, pct, open);
      if (i-start === days-1 && shares) row.exit = trade('sell',100,close);
      const equity = cash + shares * close;
      peak = Math.max(peak,equity);
      drawdown = Math.min(drawdown,(equity/peak-1)*100);
      log.push({...row, date, close, equity, shares, day:i-start+1});
    }
    const equity = cash + shares * bars.at(-1)[4];
    return {initial,cash, shares, avg, equity, log, profit:rate(equity,initial), drawdown};
  }

  function shuffle(ids) {
    for (let i=ids.length-1; i>0; i--) {
      const j = Math.floor(Math.random()*(i+1));
      [ids[j],ids[i]] = [ids[i],ids[j]];
    }
    return ids;
  }
  // Keep one queue so changing the market doesn't repeat discarded or completed cases.
  function queue(cases, ids, mode, last) {
    const eligible = i=>mode==='all' || market(cases[i])===mode;
    if (!ids.some(eligible)) {
      ids.push(...shuffle(cases.map((_,i)=>i).filter(eligible)));
    }
    const at = ids.findIndex(i=>eligible(i) && cases[i].ticker!==cases[last]?.ticker);
    if (at>0) ids.unshift(...ids.splice(at,1));
    else if (at<0) ids.unshift(...ids.splice(ids.findIndex(eligible),1));
    return ids;
  }
  // A cycle has one slot per ticker. For multi-period stocks rotate periods across cycles.
  function deck(cases,history=[],used=new Set()) {
    const last=new Map(),variants=new Map();
    for(const r of history)if(!r.retry && !last.has(r.ticker))last.set(r.ticker,r.start);
    cases.forEach(({ticker},id)=>{
      if(used.has(ticker))return;
      if(!variants.has(ticker))variants.set(ticker,[]);
      variants.get(ticker).push(id);
    });
    return shuffle(Array.from(variants,([ticker,ids])=>{
      const options=ids.filter(id=>cases[id].start!==last.get(ticker));
      return options.length?shuffle(options)[0]:ids[0];
    }));
  }
  function session(cases) {
    const remaining=deck(cases);
    return {days:DAYS,caseCount:cases.length,cycleSize:remaining.length,remaining,mode:'all',orders:[],history:[],version:0};
  }
  function migrate(cases,state){
    if(state.days===DAYS && state.caseCount===cases.length)return;
    // Never reinterpret orders or numeric IDs from the old, shorter rounds.
    const history=state.history;
    if(state.days!==DAYS){
      const {orders,remaining,paused,retry}=state;
      if(orders.length || retry || Object.keys(paused||{}).length)
        state.previous50={orders,remaining,paused,retry};
      if(orders.length===50 && history[0] && !history[0].orders)history[0].orders=orders;
    }
    const tickers=new Set(cases.map(c=>c.ticker)), used=new Set();
    for(const r of history.slice().reverse()){
      if(r.retry || !tickers.has(r.ticker))continue;
      if(used.size===tickers.size)used.clear();
      used.add(r.ticker);
    }
    if(used.size===tickers.size)used.clear();
    const ids=deck(cases,history,used);
    Object.assign(state,{days:DAYS,caseCount:cases.length,cycleSize:tickers.size,orders:[],
      paused:{},retry:null,mode:state.mode||'all'});
    activate(cases,state,ids);
  }
  function activate(cases,state,ids,last){
    const matches=id=>state.mode==='all'||market(cases[id])===state.mode;
    // A market filter must never start a new cycle while the other market has unseen stocks.
    if(!ids.some(matches))state.mode='all';
    const at=ids.findIndex(id=>matches(id)&&cases[id].ticker!==cases[last]?.ticker);
    ids.unshift(...ids.splice(at<0?ids.findIndex(matches):at,1));
    state.remaining=ids;
    state.paused={...state.paused};
    state.orders=state.paused[ids[0]]||[];
    delete state.paused[ids[0]];
  }
  function view(cases, state, archivedCase=null, days=DAYS) {
    const {bars:full,...info} = archivedCase || cases[state.retry?.id ?? state.remaining[0]];
    const start = full.length-days;
    const orders=state.retry?.orders ?? state.orders;
    const n = orders.length;
    const bars = full.slice(0,start+n);
    const country = market(info);
    const initial = country==='kr' ? KRW_INITIAL : INITIAL;
    const player = replay(bars,start,orders,initial,days);
    const result = {days,version:state.version, mode:state.mode, country, historyCount:state.history.length, player, bars,
      indices:indexWindow(bars.at(-1)[0],country), next:full[start+n]?.[0]};
    result.total=state.cycleSize;
    result.completed=state.cycleSize-state.remaining.length+Number(state.orders.length===DAYS);
    result.markets=[...new Set(state.remaining.slice(Number(state.orders.length===DAYS)).map(i=>market(cases[i])))];
    if(state.retry)result.retry={previous:state.retry.previous};
    if (n === days) {
      const benchmark = replay(bars,start,signal,initial,days);
      const {trades,rows} = timingReview(bars,start,player,benchmark);
      result.timing = rows;
      const passive = replay(bars,start,(_,i)=> i===start ? 'buy' : 'hold',initial,days);
      const event = bars.findIndex(b=>b[0]===info.event);
      const eventReturn = (bars[event][4]/bars[event-1][4]-1)*100;
      const before = player.log[event-start-1];
      const exposure = before.shares * before.close / before.equity * 100;
      const gapPnl = before.shares * (bars[event][1] - before.close);
      const volumeRatio = bars[event][5] / (bars.slice(event-20,event).reduce((s,b)=>s+b[5],0)/20);
      const afterDays = Math.min(5,bars.length-event-1);
      const afterReturn = rate(bars[event+afterDays][4],bars[event][4]);
      result.review = {...info, country, volumeRatio, afterDays, afterReturn, eventReturn, exposure, gapPnl, end:bars.at(-1)[0], benchmark:benchmark.profit, passive:passive.profit,
        trades,
        profit:player.profit, drawdown:player.drawdown};
    }
    return result;
  }

  function record(r,orders) {
    const {ticker,name,country,start,end,profit,drawdown,benchmark,passive}=r;
    return {days:DAYS,ticker,name,country,start,end,profit,drawdown,benchmark,passive,orders};
  }
  function findRound(cases,r) {
    return cases.findIndex(c=>c.ticker===r.ticker && c.start===r.start);
  }
  function historicalCase(cases,r) {
    if(r.days===DAYS)return cases[findRound(cases,r)];
    const archive=typeof module==='undefined'?globalThis.trendArchive:require('./archive.js');
    return archive?.[findRound(archive,r)];
  }
  function archive(cases,state,index) {
    if (!Number.isInteger(index) || !state.history[index]) throw Error('기록을 찾을 수 없습니다.');
    const r=state.history[index], c=historicalCase(cases,r), days=r.days||50;
    if (!c) throw Error('이 기록의 과거 일봉을 찾지 못했습니다.');
    const legacy=!r.orders;
    // Old summaries have no order stream. Only show the reference trades and saved results.
    const orders=legacy?Array.from({length:days},()=>['hold',100]):r.orders;
    const result=view(cases,{...state,retry:null,orders},c,days);
    if(r.retry)result.retry={previous:r.previous};
    if (legacy) {
      const {initial}=result.player;
      result.player={initial,profit:r.profit,drawdown:r.drawdown,equity:initial*(1+r.profit/100),log:[]};
      Object.assign(result.review,{profit:r.profit,drawdown:r.drawdown,exposure:r.exposure,gapPnl:r.gapPnl});
      for(const t of result.timing){
        delete t.pattern;
        t.tag=t.auto?'기준 종가 청산':t.ref==='buy'?'기준 매수':'기준 매도';
      }
    }
    return {...result,archived:true,index,legacy};
  }

  // Classify decisions by the signal available at the open. Later returns are context only.
  function pattern(t,entry) {
    if(!t.mine) {
      if(t.ref==='buy' && !entry)return 'buySkip';
      if(t.ref==='sell' && entry)return 'sellDelay';
    } else if(t.mine.action==='buy'){
      if(t.close<t.low)return 'buyBreakdown';
      if(t.close>t.high || entry)return;
      if(t.relative?.day<t.day)return t.relative.diff>0?'buyChase':undefined;
      return 'buyEarly';
    } else if(t.ref==='sell'){
      if(t.mine.pct<100)return 'sellDelay';
    } else if(t.mine.pct===100 && t.close>=t.low && !(t.relative?.day<t.day)){
      return t.ref==='buy'?'sellBreakout':'sellEarly';
    }
  }
  function report(cases,state) {
    const groups=new Map();
    let wins=0, losses=0, total=0, detailed=0;
    const rounds=state.history.map((r,index)=>{
      if(!r.retry){
        if (r.profit>0)wins++;
        if (r.profit<0)losses++;
        total+=r.profit;
      }
      const c=historicalCase(cases,r), days=r.days||50;
      const hasOrders=!!r.orders && !!c;
      if(hasOrders && !r.retry){
        detailed++;
        const {bars}=c, first=bars.length-days;
        const initial=market(c)==='kr'?KRW_INITIAL:INITIAL;
        const {rows}=timingReview(bars,first,replay(bars,first,r.orders,initial,days),replay(bars,first,signal,initial,days));
        for(const t of rows){
          const kind=t.pattern;
          if(!kind)continue;
          if(!groups.has(kind))groups.set(kind,{kind,games:0,count:0,samples:0,up:0,down:0,sum:0,examples:[]});
          const g=groups.get(kind);
          g.count++;
          if(t.horizon===5){
            g.samples++;
            g.sum+=t.move;
            if(t.move>0)g.up++;
            if(t.move<0)g.down++;
          }
          if(g.examples.at(-1)?.index!==index){
            g.games++;
            g.examples.push({index,day:t.day});
          }
        }
      }
      return {name:r.name,start:r.start,end:r.end,profit:r.profit,country:r.country||'us',
        retry:!!r.retry,previous:r.previous,ticker:r.ticker,benchmark:r.benchmark,hasOrders,days,available:!!c};
    });
    const count=rounds.filter(r=>!r.retry).length;
    const repeated=[...groups.values()].filter(g=>g.games>=2)
      .sort((a,b)=>b.games-a.games||b.count-a.count)
      .map(({sum,...g})=>({...g,examples:g.examples.slice(0,3),move:g.samples?sum/g.samples:null}));
    return {rounds,count,wins,losses,ties:count-wins-losses,detailed,repeated,
      winRate:count?wins/count*100:null,average:count?total/count:null};
  }

  function update(cases,state,cmd) {
    if (cmd && cmd.version !== state.version) throw Error('다른 창에서 게임이 변경됐습니다. 새로고침해 주세요.');
    migrate(cases,state);
    // Upgrade the last pre-archive result if its original orders are still present.
    const latest=state.history[0];
    if(state.orders.length===DAYS && latest && !latest.orders &&
        findRound(cases,latest)===state.remaining[0]){
      state.history[0]={...latest,orders:state.orders};
    }
    if (!cmd) return view(cases,state);
    if (cmd.action==='report') return report(cases,state);
    if (cmd.action==='archive') return archive(cases,state,cmd.index);
    const next = {...state,version:state.version+1};
    if(cmd.action==='retry'){
      const r=Number.isInteger(cmd.index) && state.history[cmd.index];
      const id=r?.days===DAYS?findRound(cases,r):-1;
      if(id<0)throw Error('완료한 100일 게임만 재도전할 수 있습니다.');
      if(state.retry && state.retry.orders.length<DAYS)throw Error('재도전을 먼저 마치거나 종료해 주세요.');
      next.retry={id,orders:[],previous:r.profit};
    } else if(cmd.action==='resume'){
      if(!state.retry)throw Error('재도전 중이 아닙니다.');
      next.retry=null;
    } else if (cmd.action === 'market') {
      if (state.retry || !['all','kr','us'].includes(cmd.mode)) throw Error('시장을 바꿀 수 없습니다.');
      next.mode=cmd.mode;
      if (state.orders.length<DAYS && cmd.mode!=='all' && market(cases[state.remaining[0]])!==cmd.mode) {
        if(!state.remaining.some(id=>market(cases[id])===cmd.mode))throw Error('이번 회차에 이 시장을 모두 완료했습니다.');
        next.paused={...state.paused,[state.remaining[0]]:state.orders};
        activate(cases,next,[...state.remaining]);
      }
    } else if (cmd.action === 'new') {
      if (state.retry || state.orders.length!==DAYS) throw Error('아직 진행 중입니다.');
      const ids=state.remaining.length>1?state.remaining.slice(1):deck(cases,state.history);
      activate(cases,next,ids,state.remaining[0]);
    } else {
      const orders=state.retry?.orders ?? state.orders;
      if(orders.length>=DAYS)throw Error('이미 완료한 게임입니다.');
      const updated=[...orders,[cmd.action,cmd.pct]];
      if(state.retry)next.retry={...state.retry,orders:updated};
      else next.orders=updated;
    }
    const result=view(cases,next);
    if(result.review && ['buy','sell','hold'].includes(cmd.action)){
      const saved=record(result.review,next.retry?.orders ?? next.orders);
      if(next.retry)Object.assign(saved,{retry:true,previous:next.retry.previous});
      next.history=[saved,...state.history];
      result.historyCount=next.history.length;
    }
    Object.assign(state,next);
    return result;
  }
  return {DAYS, INITIAL, KRW_INITIAL, FEE, indicators, signal, replay, session, update, rate};
})();
if (typeof module !== 'undefined') module.exports = Trend;
