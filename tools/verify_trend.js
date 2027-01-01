'use strict';
// node tools/verify_trend.js
const assert = require('node:assert/strict');
const T = require('../assets/trend/engine.js');
const cases = require('../assets/trend/cases.js');
const indices = require('../assets/trend/indices.js');
function checkIndices(view) {
  const day=view.bars.at(-1)[0];
  for(const [key,all] of Object.entries(indices)){
    const latest=view.indices[key].at(-1);
    const pos=all.indexOf(latest);
    assert(pos>=60);
    assert.equal(view.indices[key].length,61);
    const prior=view.country==='kr'&&key==='IXIC';
    assert(prior ? latest[0]<day : latest[0]<=day);
    if(all[pos+1])assert(prior ? all[pos+1][0]>=day : all[pos+1][0]>day);
    if(view.country==='kr' ? key!=='IXIC' : key==='IXIC')assert.equal(latest[0],day);
  }
}
const near = (a,b)=>assert(Math.abs(a-b)<1e-7, a+' != '+b);
const state = T.session(cases);
const results = [];
const {DAYS}=T, size=102;
assert.equal(DAYS,100);
assert.equal(cases.length,103);
assert.equal(new Set(cases.map(c=>c.ticker)).size,size);
assert.equal(cases.filter(c=>c.exchange==='KOSPI').length,54);
assert.equal(cases.filter(c=>c.exchange==='KOSDAQ').length,18);
assert.equal(new Set(cases.filter(c=>!c.exchange).map(c=>c.ticker)).size,30);
for(const c of cases){
  const daily=indices[c.exchange||'IXIC'].map(r=>r[0]);
  const end=c.bars.at(-1)[0];
  const known=daily.filter(d=>d>=c.bars[0][0] && d<=end);
  assert.deepEqual(c.bars.slice(-known.length).map(b=>b[0]),known,c.ticker);
  assert(c.bars.length>=DAYS+252);
}
assert.equal(new Set(state.remaining.map(i=>cases[i].ticker)).size,size);
assert.equal(state.remaining.length,size);
// Exercise every period independently, including the alternate periods.
state.remaining=cases.map((_,i)=>i);
for (let i=0; i<cases.length; i++) {
  const c = cases[state.remaining[0]];
  const first = c.bars.length-DAYS;
  assert.equal(c.bars[first][0],c.start);
  assert(c.start>='2022-01-01' && c.bars.at(-1)[0]<'2027-01-01');
  assert(c.start<c.event && c.event<c.bars.at(-1)[0]);
  assert(c.reason && new URL(c.url).protocol==='https:');
  c.bars.forEach(([d,o,h,l,close,v],k)=>{
    assert(l>0 && h>=Math.max(o,close) && l<=Math.min(o,close) && v>0);
    // KRX can close for a full week over Chuseok or Seollal.
    if (k) assert(d>c.bars[k-1][0] && new Date(d)-new Date(c.bars[k-1][0])<=(c.exchange?8:5)*86400000);
  });
  const act = (action,pct=100)=>T.update(cases,state,{action,pct,version:state.version});
  let view = T.update(cases,state);
  assert.equal(view.country,c.exchange?'kr':'us');
  assert.equal(view.player.cash,c.exchange?10000000:10000);
  for (let day=0;day<DAYS;day++) {
    checkIndices(view);
    assert(!view.timing);
    const shown=view.bars, levels=T.indicators(shown);
    assert.equal(view.days,DAYS);
    assert.equal(levels.high,Math.max(...shown.slice(-21,-1).map(b=>b[2])));
    assert.equal(levels.year,Math.max(...shown.slice(-252).map(b=>b[2])));
    assert.equal(levels.low,Math.min(...shown.slice(-11,-1).map(b=>b[3])));
    assert.deepEqual(levels,T.indicators(c.bars,first+day));
    if(day===50)assert(!view.player.log.at(-1).exit);
    assert.equal(view.historyCount,i);
    assert.equal(view.next,c.bars[first+day][0]);
    assert.equal(view.bars.length,first+day);
    assert.equal(view.bars.at(-1)[0],c.bars[first+day-1][0]);
    assert.equal(view.player.log.length,day);
    for (const key of ['review','ticker','reason','event','benchmark','remaining','paused','exchange','name']) assert(!(key in view));
    if(!day){
      assert.throws(()=>act('sell'));
      assert.throws(()=>act('new'));
      assert.throws(()=>act('buy',-100));
      assert.equal(state.orders.length,0);
    }
    const cmd = i%3===0?'hold':i%3===1?(day===0?'buy':'hold'):T.signal(view.bars,view.bars.length,view.player.shares);
    view = act(cmd);
    assert.equal(view.player.log.at(-1).price,c.bars[first+day][1]);
    assert.throws(()=>T.update(cases,state,{action:'hold',pct:100,version:state.version-1}));
  }
  const r = view.review;
  checkIndices(view);
  const trades=view.timing.filter(t=>!t.auto);
  assert.deepEqual(trades.filter(t=>t.mine).map(t=>t.day),view.player.log.filter(t=>t.qty).map(t=>t.day));
  assert.deepEqual(trades.filter(t=>t.ref).map(t=>t.day),r.trades.map(t=>t.day));
  if(i%3===2)assert(trades.every(t=>t.ref===t.mine.action));
  if(i%3===0)assert(trades.every(t=>!t.mine));
  for(const t of trades){
    const j=first+t.day-1;
    assert.equal(t.price,c.bars[j][1]);
    assert.equal(t.signalDate,c.bars[j-1][0]);
    assert.equal(t.close,c.bars[j-1][4]);
    assert.equal(t.high,Math.max(...c.bars.slice(j-21,j-1).map(b=>b[2])));
    assert.equal(t.low,Math.min(...c.bars.slice(j-11,j-1).map(b=>b[3])));
    if(t.ref)assert(t.ref==='buy'?t.close>t.high:t.close<t.low);
    if(t.relative)assert(r.trades.some(b=>b.day===t.relative.day&&t.mine.action===b.action));
    near(t.move,T.rate(c.bars[Math.min(j+5,c.bars.length-1)][4],t.price));
  }
  const auto=view.timing.find(t=>t.auto);
  assert.equal(!!auto?.mine,!!view.player.log.at(-1).exit);
  assert.equal(!!auto?.ref,r.trades.at(-1).action==='buy');
  if(auto)assert.equal(auto.price,c.bars.at(-1)[4]);
  assert.equal(r.ticker,c.ticker);
  assert.equal(view.player.shares,0);
  assert.equal(view.historyCount,i+1);
  assert.equal(view.next,undefined);
  assert(Number.isFinite(r.eventReturn) && Number.isFinite(r.gapPnl));
  assert(r.volumeRatio>0 && r.afterDays>0 && Number.isFinite(r.afterReturn));
  near(r.passive,(c.bars.at(-1)[4]/c.bars[first][1]*(1-T.FEE)/(1+T.FEE)-1)*100);
  near(r.profit,[0,r.passive,r.benchmark][i%3]);
  assert(r.trades.length && r.drawdown<=0);
  results.push(r);
  assert.throws(()=>act('buy'));
  act('new');
}
assert(results.every(r=>r.benchmark>=5));
assert.equal(state.remaining.length,size);
assert.notEqual(cases[state.remaining[0]].ticker,results.at(-1).ticker);
const a = cases[0].bars;
const first = a.length-DAYS;
const partial = T.replay(a.slice(0,first+2),first,[['buy',50],['sell',25]]);
const qty=5000/1.001/a[first][1];
near(partial.shares,qty*.75);
near(partial.avg,a[first][1]);
near(partial.cash,5000+qty*.25*a[first+1][1]*.999);
function request(s,action,index){
  return T.update(cases,s,{action,index,version:s.version,pct:100});
}
const switcher=T.session(cases);
function switchTo(mode){
  return T.update(cases,switcher,{action:'market',mode,version:switcher.version});
}
switchTo('us');
const active=request(switcher,'buy');
switchTo('kr');
const paused=request(switcher,'hold');
assert.deepEqual(switchTo('us').player,active.player);
assert.deepEqual(switchTo('kr').player,paused.player);
assert.throws(()=>switchTo('bad'));

// Old IDs must never point at new charts. Reconstruct both winning and removed periods.
const old=require('../assets/trend/archive');
const history=old.map(c=>{
  const orders=Array.from({length:50},(_,i)=>[i?'hold':'buy',100]);
  const p=T.replay(c.bars,c.bars.length-50,orders,c.exchange?1e7:1e4,50);
  return {ticker:c.ticker,name:c.name,start:c.start,end:c.bars.at(-1)[0],orders,
    country:c.exchange?'kr':'us',profit:p.profit,drawdown:p.drawdown};
});
const previous={caseCount:224,cycleSize:220,mode:'kr',version:9,remaining:[223,1,30,3],
  orders:[['buy',25]],history,paused:{1:[['buy',50],['hold',100]]}};
const migrated=T.update(cases,previous);
assert.equal(migrated.days,DAYS);
assert.equal(migrated.player.log.length,0);
assert.equal(previous.previous50.orders.length,1);
for(let i=0;i<old.length;i++){
  const r=request(previous,'archive',i);
  assert.equal(r.review.start,old[i].start);
  assert.equal(r.days,50);
  near(r.review.profit,history[i].profit);
  assert(r.player.log.at(-1).exit);
  assert.throws(()=>request(previous,'retry',i));
}
assert.equal(request(previous,'report').detailed,old.length);
const snapshot=structuredClone(state);
const stats=request(state,'report');
assert.equal(stats.detailed,results.length);
assert.equal(stats.wins,results.filter(v=>v.profit>0).length);
assert.equal(stats.losses,results.filter(v=>v.profit<0).length);
assert.equal(stats.ties,results.filter(v=>v.profit===0).length);
near(stats.winRate,100*stats.wins/results.length);
near(stats.average,results.reduce((s,r)=>s+r.profit,0)/results.length);
for(let i=0;i<results.length;i++){
  const round=request(state,'archive',i);
  assert.deepEqual(round.review,results.at(-i-1));
  assert.equal(round.player.log.length,T.DAYS);
  assert(round.archived && !round.legacy);
}
for(const i of [-1,cases.length,1.5,'0'])assert.throws(()=>request(state,'archive',i));
assert.deepEqual(state,snapshot);
for(let day=0;day<DAYS;day++)request(state,'hold');
assert.equal(request(state,'report').rounds.length,cases.length+1);

// Two identical training runs isolate repeated decisions from multiple occurrences in a single game.
const practice=T.session(cases), sample=0;
practice.remaining=[sample,sample];
const run=action=>request(practice,action);
assert.equal(run('report').winRate,null);
assert.equal(run('report').average,null);
function finishRound(){
  let result;
  for(let d=1;d<=DAYS;d++)result=run([1,3,10].includes(d)?'buy':[2,4,22].includes(d)?'sell':'hold');
  return result;
}
const done=finishRound();
assert.deepEqual(run('report').repeated,[]);
// The previous version retained the last game's orders until "new".
delete practice.history[0].orders;
run('new');
assert.deepEqual(request(practice,'archive',0).player,done.player);
finishRound();
run('new');
run('buy');
const ongoing=structuredClone(practice);
const two=run('report');
const byKind=Object.fromEntries(two.repeated.map(g=>[g.kind,g]));
assert(byKind.buyEarly && byKind.sellEarly);
for(const group of two.repeated){
  assert.equal(group.games,2);
  const rows=done.timing.filter(t=>t.pattern===group.kind);
  assert.equal(group.count,rows.length*2);
  const moves=rows.filter(t=>t.horizon===5).map(t=>t.move);
  assert.equal(group.samples,moves.length*2);
  if(moves.length)near(group.move,moves.reduce((n,x)=>n+x,0)/moves.length);
}
for(const g of two.repeated)for(const {index,day} of g.examples){
  const round=request(practice,'archive',index);
  assert(round.timing.some(t=>t.day===day && t.pattern===g.kind && !t.auto));
}
assert.deepEqual(practice,ongoing);
delete practice.history[1].orders;
const legacy=request(practice,'archive',1);
assert(legacy.legacy && !legacy.player.log.length);
assert(legacy.timing.every(t=>t.ref && !t.mine && !t.pattern));
const mixed=run('report');
assert.equal(mixed.detailed,1);
assert.equal(mixed.average,two.average);
assert.equal(mixed.winRate,two.winRate);
assert.deepEqual(mixed.repeated,[]);
// Finish the US market first. No ticker repeats until both markets are exhausted.
const fresh=T.session(cases);
T.update(cases,fresh,{action:'market',mode:'us',version:0});
const doneTickers=new Map();
for(let i=0;i<size;i++){
  const c=cases[fresh.remaining[0]];
  assert.equal(!!c.exchange,i>=30);
  assert(!doneTickers.has(c.ticker));
  doneTickers.set(c.ticker,c.start);
  for(let j=0;j<DAYS;j++)request(fresh,j===0?'buy':'hold');
  assert.equal(T.update(cases,fresh).completed,i+1);
  request(fresh,'new');
}
assert.equal(fresh.remaining.length,size);
for(const id of fresh.remaining){
  const c=cases[id];
  if(cases.filter(v=>v.ticker===c.ticker).length>1)assert.notEqual(doneTickers.get(c.ticker),c.start);
}
request(fresh,'buy');
const original=structuredClone(fresh), base=request(fresh,'report');
const loss=base.rounds.findIndex(r=>r.profit<0);
assert(loss>=0);
assert.throws(()=>request(fresh,'retry',-1));
const firstTry=request(fresh,'retry',loss);
assert.equal(firstTry.next,base.rounds[loss].start);
assert.equal(firstTry.player.log.length,0);
assert.equal(firstTry.retry.previous,base.rounds[loss].profit);
assert.throws(()=>request(fresh,'retry',0));
assert.throws(()=>request(fresh,'new'));
for(let j=0;j<DAYS;j++){
  assert.equal(T.update(cases,fresh).player.log.length,j);
  request(fresh,'hold');
}
const after=request(fresh,'report');
assert.deepEqual(after.rounds.slice(1),base.rounds);
assert(after.rounds[0].retry && after.rounds[0].profit===0);
assert.equal(after.average,base.average);
assert.equal(after.winRate,base.winRate);
assert.equal(after.detailed,base.detailed);
assert.equal(request(fresh,'archive',0).review.ticker,base.rounds[loss].ticker);
const returned=request(fresh,'resume');
assert.deepEqual(returned.player,T.update(cases,original).player);
assert.deepEqual(fresh.remaining,original.remaining);
assert.deepEqual(fresh.orders,original.orders);
assert.equal(fresh.history.length,size+1);
assert(!T.update(cases,fresh).retry);
assert.equal(request(fresh,'hold').player.log.length,2);
request(fresh,'retry',0);
request(fresh,'buy');
request(fresh,'resume');
assert.equal(request(fresh,'hold').player.log.length,3);
assert.equal(fresh.history.length,size+1);
console.log('PASS 102 stocks, 103 profitable rounds, 10,300 decisions, indicators, 224 old charts, timing, fees, cycles and reports');
