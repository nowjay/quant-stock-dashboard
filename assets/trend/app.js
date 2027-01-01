'use strict';
const $ = s=>document.querySelector(s);
const paths = {
  history:'M3 4v6h6 M3.6 10a9 9 0 1 1 1 7 M12 7v5l3 2',
  help:'M21.5 12a9.5 9.5 0 1 1-19 0 9.5 9.5 0 1 1 19 0 M9 9a3 3 0 1 1 4 2.83q-1 .5-1 2 M12 17h.01',
  info:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 11v5M12 8h.01',
  book:'M5 4a2 2 0 0 1 2-2h12v20H7a2 2 0 0 1-2-2V4M5 20a2 2 0 0 1 2-2h12M9 7h6M9 11h4',
  up:'M5 18L18 5M7 5h11v11',down:'M5 6l13 13M7 19h11V8',hold:'M7 5v14M16 5v14',next:'M3 12h17M14 5l7 7-7 7',
  expand:'M3 9V3h6 M15 3h6v6M21 15v6h-6M9 21H3v-6',
  close:'M5 5l14 14M5 19L19 5',clock:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0 M12 6v6l4 2',
  lock:'M5 10h14v11H5z M8 10V7a4 4 0 1 1 8 0v3M12 14v3',
  calendar:'M3 5h18v16H3zM8 3v4M16 3v4M3 10h18',
  chart:'M3 19h18M6 14V9M12 14V4M18 14V7',
  empty:'M5 5h3M16 5h3v16H5V5M9 3h6v4H9zM9 12h6M9 16h4'
};
const icon=k=>`<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[k]}"/></svg>`;
document.querySelectorAll('i[data-icon]').forEach(i=>i.outerHTML=icon(i.dataset.icon));
const chart=createChart($('#plot'));
const won = new Intl.NumberFormat('ko-KR',{maximumFractionDigits:0});
const dollars = new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'});
const money=(n,country=game.country)=>country==='kr'?won.format(n)+'원':dollars.format(n);
const qty=n=>n.toLocaleString('en-US',{maximumFractionDigits:4});
const sign=n=>n>0?'+':'';
const pct=n=>sign(n)+n.toFixed(2)+'%';
const tone=n=>n>0?'pos':n<0?'neg':'flat';
const percent=n=>`<b class="${tone(n)}">${pct(n)}</b>`;
const date=d=>d.replaceAll('-','.');
const labels={buy:'매수',sell:'매도',hold:'홀드'};
const item=(k,v)=>`<dt>${k}</dt><dd>${v}</dd>`;
let game, size=100, locked=false, live=null, historyScroll=0;
const key=trendCases?'qt.trend.static.v1':'qt.trend.id.v1';
if(!trendCases){
  $('#brand').removeAttribute('href');
  $('#brand').removeAttribute('title');
}
async function send(cmd) {
  const saved=localStorage.getItem(key);
  if(trendCases) {
    const session=saved?JSON.parse(saved):Trend.session(trendCases);
    if(['archive','report'].includes(cmd?.action) && session.history.some(r=>!r.days))
      await import('./archive.js');
    const result=Trend.update(trendCases,session,cmd);
    localStorage.setItem(key,JSON.stringify(session));
    return result;
  }
  const res=await fetch('/game',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:saved,cmd})});
  const result=await res.json();
  if(!res.ok)throw Error(result.error);
  localStorage.setItem(key,result.id);
  return result;
}
async function play(action,index) {
  if(locked||game?.archived) return;
  locked=true;
  $('#region').disabled=true;
  try {
    game=await send(action?{version:game.version,action,index,pct:size,mode:$('#region').value}:null);
    if(!action && location.protocol!=='file:'){
      const url=new URL(location.href);
      const mode=url.searchParams.get('market');
      if(['kr','us','all'].includes(mode)){
        if(!game.retry && game.mode!==mode && (mode==='all'||game.markets.includes(mode)))game=await send({version:game.version,action:'market',mode});
        url.searchParams.delete('market');
        history.replaceState(null,'',url);
      }
    }
    $('#notice').textContent='';
    if(['retry','resume','new'].includes(action)||(action==='market'&&!game.review)) {
      setSize(100);
      $('#only').checked=false;
      $('[data-range="60"]').click();
      window.scrollTo(0,0);
    }
    render();
    if(game.review && action && action!=='market') {
      $('[data-range="round"]').click();
      $('#panel').scrollIntoView({block:'nearest'});
    }
  } catch(e) {
    $('#notice').textContent=e.message+' · 새로고침 후 다시 시도해 주세요.';
    console.error(e);
  } finally { locked=false; $('#region').disabled=!!game?.retry; }
}

function render() {
  $('main').hidden=false;
  const {player:p,bars,next,review:r}=game;
  const kr=game.country==='kr';
  $('#region').disabled=!!game.archived||!!game.retry;
  for(const option of $('#region').options){
    option.disabled=option.value!=='all' && game.markets.length>0 && !game.markets.includes(option.value);
  }
  $('#cycle').textContent=game.archived?'':'일반 연습 '+game.completed+' / '+game.total+'종목 완료';
  $('#retryBar').hidden=!game.retry||!!game.archived;
  if(game.retry){
    const diff=p.profit-game.retry.previous;
    $('#compare').innerHTML='이전 '+percent(game.retry.previous)+(r?' → 이번 '+percent(p.profit)+' ('+sign(diff)+diff.toFixed(2)+'%p)':' · 같은 '+game.days+'거래일');
    $('#resume').textContent=r?'일반 게임으로':'재도전 종료';
  }
  $('#archiveBar').hidden=!game.archived;
  if(game.archived){
    $('#roundTitle').textContent='지난 게임 복기 · '+(game.historyCount-game.index)+'판';
    $('#roundInfo').textContent=date(r.start)+' – '+date(r.end);
  }
  $('#journal').hidden=!!game.legacy;
  $('[data-layer=mine]').hidden=!!game.legacy;
  $('#region').value=game.retry?game.country:game.mode;
  $('#source').textContent=game.days===Trend.DAYS?(kr?'국내':'미국')+' 일봉 · 네이버 증권':kr?'국내 일봉 · 금융위원회 주식시세정보':'미국 일봉 · Nasdaq';
  const [asof,,,,close]=bars.at(-1), prev=bars.at(-2)[4], delta=close-prev;
  const day=r?game.days:p.log.length+1;
  $('#totalDays').textContent='/ '+game.days+'일';
  $('[data-range="round"]').hidden=!r;
  $('#symbol').innerHTML=r?icon('chart'):'?';
  $('#name').textContent=r?r.name:'블라인드 종목';
  $('#ticker').innerHTML=r?r.ticker:icon('lock')+(kr?'국내':'미국')+' · 비공개';
  $('#price').textContent=money(close);
  $('#change').className=tone(delta);
  $('#change').textContent=sign(delta)+(kr?won.format(Math.round(close)-Math.round(prev)):delta.toFixed(2))+' ('+pct(delta/prev*100)+')';
  $('#asof').innerHTML=icon('calendar')+date(asof)+' 종가';
  $('#stageLabel').textContent=game.archived?'지난 게임':r?'게임 완료':'거래일';
  $('#date').textContent=date(next||asof);
  $('#day').textContent=String(day).padStart(2,'0');
  $('#progress').style.width=day/game.days*100+'%';
  $('#equityLabel').textContent=r?'최종 자산':'총 자산';
  $('#equity').textContent=money(p.equity);
  $('#profit').className=tone(p.profit);
  $('#profit').textContent=pct(p.profit);
  $('#stats').innerHTML=r?
    item('내 수익률',percent(p.profit))+item('단순 보유',percent(r.passive))+item('기준 전략',percent(r.benchmark))+item('최대 낙폭',percent(p.drawdown)):
    item('보유 현금',money(p.cash))+item('보유 수량',qty(p.shares)+'주')+item('평균 매수가',p.avg?money(p.avg):'—')+
    item('평가 금액',money(p.shares*close));
  $('#orders').hidden=!!r;
  $('#finish').hidden=!r||!!game.archived;
  $('#again').innerHTML=(game.retry?'일반 게임으로':game.completed===game.total?'새 회차 시작':!game.markets.includes(game.mode)&&game.mode!=='all'?'남은 시장으로':'다음 게임')+icon('next');
  $('[data-action=sell]').disabled=!p.shares;
  $('[data-action=buy]').disabled=!p.cash;
  $('#hint span').textContent=day===game.days?'마지막 거래일 종가에 전량 자동 청산됩니다':'선택하면 다음 거래일 시가에 체결됩니다';
  $('#analysis').hidden=!r;
  $('#analysis').innerHTML=r?'<h2>종목과 시장 배경</h2>'+review(r):'';
  renderIndices(game.indices);
  renderTiming(game.timing);
  chart(game);
  journal();
}
function journal(){
  if(!game)return;
  const rows=[];
  for(const t of game.player.log.slice().reverse()){
    if(t.exit) rows.push({...t,...t.exit,auto:true});
    if(!$('#only').checked||t.qty)rows.push(t);
  }
  $('#count').textContent=rows.length;
  const head='<thead><tr><th>거래일</th><th>선택</th><th>체결가</th><th class="minor">수량</th><th class="minor">거래 비용</th><th>총 자산</th><th>수익률</th></tr></thead>';
  const body=rows.map(t=>`<tr>
    <td>${t.day}일차<small>${date(t.date)}</small></td>
    <td><b class="${t.action==='buy'?'pos':t.action==='sell'?'neg':'flat'}">${t.auto?'자동 청산':labels[t.action]}</b>${t.qty?'<small>'+t.pct+'%</small>':''}</td>
    <td>${t.qty?money(t.price):'—'}</td><td class="minor">${t.qty?qty(t.qty)+'주':'—'}</td>
    <td class="minor">${t.qty?money(t.fee):'—'}</td><td>${money(t.equity)}</td><td>${percent(Trend.rate(t.equity,game.player.initial))}</td></tr>`).join('');
  $('#rows').innerHTML=`<table>${head}<tbody>${body}</tbody></table>`+(body?'':`<div class="empty">${icon('empty')}${$('#only').checked?'체결된 주문이 없습니다':'첫 선택을 하면 이곳에 기록됩니다'}</div>`);
  $('#rows').scrollTop=0;
}
function review(r){
  const diff=r.profit-r.benchmark;
  const event=r.eventReturn;
  return `<div class="review"><div>
    <h3>${date(r.event)} · ${r.name} ${percent(event)}</h3>
    <small>${r.exchange||'미국'} · ${r.ticker}</small>
    <p>${r.reason}</p>
    ${r.volumeRatio==null?'':`<p>이날 거래량은 직전 20일 평균의 <b>${r.volumeRatio.toFixed(2)}배</b>였습니다. 이날 종가부터 ${r.afterDays}거래일 동안 주가는 ${percent(r.afterReturn)} 움직였습니다.</p>`}
    ${r.exposure==null?'':`<p>전일 종가 기준 주식 비중 <b>${r.exposure.toFixed(1)}%</b> · 개장 시 평가손익 <b class="${tone(r.gapPnl)}">${sign(r.gapPnl)+money(r.gapPnl,r.country||'us')}</b></p>`}
    <a href="${r.url}" target="_blank" rel="noopener noreferrer">${r.source} 원문 ↗</a>
    <small>변동일 전후의 주요 배경으로, 전체 기간을 설명하는 단일 원인은 아닙니다.</small>
    </div><div>
    <h3>${r.benchmark>0?'돌파 후 수익이 난 구간':'돌파 후 손실이 난 구간'}</h3>
    <p>${date(r.start)} – ${date(r.end)}<br>내 수익률 ${percent(r.profit)} · 단순 보유 ${percent(r.passive)}<br>
    기준 전략 ${percent(r.benchmark)} · 내 최대 낙폭 ${percent(r.drawdown)}</p>
    <p>기준 전략 대비 ${sign(diff)+diff.toFixed(2)}%p</p>
    <small>20일 고점 돌파 매수 · 10일 저점 이탈 매도<br>${r.trades.map(t=>t.day+'일차 '+labels[t.action]).join(' → ')}${r.trades.at(-1)?.action==='buy'?' → 종가 청산':''}</small>
    </div></div>`;
}
function modal(title,html) {
  $('dialog').classList.toggle('records',title==='연습 기록');
  $('#dialogTitle').textContent=title;
  $('#content').innerHTML=html;
  $('dialog').showModal();
  $('dialog').scrollTop=0;
}
const sizeText='매수는 남은 현금, 매도는 보유 수량을 기준으로 선택한 비중만큼 거래합니다. 100%는 전액 매수 또는 전량 매도입니다. 홀드는 현재 상태를 유지하고 하루를 넘깁니다.';
$('#sizeHelp').onclick=()=>modal('주문 비중','<p>'+sizeText+'</p>');
$('#help').onclick=()=>modal('게임 방법',`
<h3>100거래일 동안 하루에 한 번 선택하세요</h3>
<p>국내 주식은 1,000만 원, 미국 주식은 1만 달러로 시작합니다. 상단에서 시장을 바꾸면 하던 게임은 자동 저장됩니다. 원래 시장을 선택하면 이어서 할 수 있습니다. 완료 화면에서는 다음 게임부터 적용됩니다.</p>
<p>차트는 직전 거래일 종가까지만 보여 줍니다. 매수·매도는 표시된 다음 거래일 시가에 체결되고 일봉이 하나씩 공개됩니다. 마지막 날 남은 주식은 종가에 자동으로 매도합니다.</p>
<p>${sizeText}</p>
<h3>시장 지수</h3>
<p>상단에는 종목의 마지막 종가 시점까지 마감한 각 지수의 종가, 전일 등락률과 최근 20거래일 흐름이 표시됩니다. 지수를 누르면 60거래일 추이를 볼 수 있습니다. 국내 장 마감 시점에는 미국의 같은 날짜 종가가 아직 나오지 않습니다.</p>
<h3>진입과 청산 기준선</h3>
<p>20일 전고점과 10일 저점은 마지막으로 공개된 봉을 제외한 직전 20일의 최고가와 10일의 최저가입니다. 52주 최고가는 공개된 마지막 봉을 포함한 최근 252거래일 고가 중 가장 높은 값입니다.</p>
<p>각 비율은 해당 가격 대비 종가의 등락률입니다. 지표를 누르면 차트의 점선이 바뀌고, 다시 누르면 숨겨집니다. 복기표에서 거래를 고르면 주문을 결정한 날 기준으로 바뀝니다.</p>
<h3>차트와 거래</h3>
<p>빨강은 양봉, 파랑은 음봉입니다. 선은 종가의 단순 이동평균입니다. 차트에서 각 봉을 짚으면 시세, 거래량, 직전 20일 고가와 10일 저가가 표시됩니다. B는 매수, S는 매도입니다.</p>
<p>게임 종료 후 원은 내 체결, 마름모는 기준 전략 체결입니다. ×는 마지막 날 자동 청산입니다. 표시나 비교표의 행을 누르면 해당 거래를 복기할 수 있습니다. 두 시점이 다르면 연결되는 기준 체결일도 함께 강조합니다.</p>
<p>이슈가 발생한 거래일을 차트에 표시합니다. 개장 시 평가손익은 전날 보유 수량에 전날 종가와 당일 시가의 차이를 반영한 금액입니다.</p>
<p>단축키 1 매수 · 2 매도 · 3 홀드. 게임은 이 브라우저에 자동으로 저장됩니다.</p>
<h3>결과 비교</h3>
<p>단순 보유는 첫 시가에 전액 매수합니다. 기준 전략은 종가가 직전 20일 고가를 넘으면 전액 매수하고 직전 10일 저가를 밑돌면 전량 매도합니다. 두 전략 모두 같은 체결 시점과 비용을 적용합니다. 최대 낙폭은 시작 자산을 포함한 일별 자산 고점 대비 가장 큰 하락률입니다.</p>
<p>소수점 거래로 모의 체결하며 비용은 매수·매도 각각 0.1%입니다. 수량과 금액은 반올림해 표시합니다. 배당, 환율, 세금과 추가 슬리피지는 제외합니다.</p>
<h3>연습 기록</h3>
<p>완료한 판의 차트와 매매 일지를 다시 열 수 있습니다. 복기 중에는 주문할 수 없고, 현재 게임으로 돌아가면 중단한 거래일부터 이어집니다. 기존 기록에 내 주문이 남아 있지 않으면 종목 차트와 기준 전략, 저장된 성과만 표시합니다.</p>
<p>일반 게임에서는 102종목을 한 번씩 마칠 때까지 같은 종목이 다시 나오지 않습니다. 선택한 시장을 다 풀면 남은 시장으로 이어집니다. 연습 기록에서 수익률이 낮은 순으로 정렬한 뒤 재도전하면 같은 기간을 다시 풀 수 있습니다. 재도전은 일반 게임의 순서나 통계에 영향을 주지 않습니다.</p>
<h3>연습 구간</h3>
<p>국내 72종목과 미국 30종목의 103개 구간입니다. 기준 전략으로 100거래일 동안 비용을 뺀 수익률이 5% 이상이었던 구간만 골랐습니다. 진입 시점에 따라 손실이 날 수 있으며 연습 승률을 실제 시장에 그대로 적용할 수 없습니다. 이전 50일 기록은 복기만 가능합니다.</p>`);
$('#close').onclick=()=>$('dialog').close();
$('dialog').onclick=e=>{if(e.target===$('dialog'))$('dialog').close();};
$('#only').onchange=journal;
$('#region').onchange=()=>play('market');
function setSize(n){
  size=n;
  document.querySelectorAll('[data-size]').forEach(b=>b.setAttribute('aria-pressed',Number(b.dataset.size)===size));
}
document.querySelectorAll('[data-size]').forEach(b=>b.onclick=()=>setSize(Number(b.dataset.size)));
document.querySelectorAll('[data-action]').forEach(b=>b.onclick=()=>play(b.dataset.action));
$('#again').onclick=()=>play(game.retry?'resume':'new');
$('#resume').onclick=()=>{
  if(!game.review && game.player.log.length && !confirm('진행 중인 재도전 주문은 저장되지 않습니다. 일반 게임으로 돌아갈까요?'))return;
  play('resume');
};
$('#expand').onclick=()=>{
  const big=$('#market').classList.toggle('big');
  const text=big?'차트 축소':'차트 확대';
  $('#expand').setAttribute('aria-label',text);
  $('#expand').title=text;
  $('#expand').innerHTML=icon(big?'close':'expand');
  $('#panel').inert=big;
};
document.addEventListener('keydown',e=>{
  if($('dialog').open||e.repeat||e.metaKey||e.ctrlKey||e.altKey)return;
  if($('#market').classList.contains('big')){
    if(e.key==='Escape')$('#expand').click();
    return;
  }
  if(game&&!game.review&&['1','2','3'].includes(e.key))document.querySelectorAll('[data-action]')[+e.key-1].click();
});
const indexNames={KOSPI:'코스피',KOSDAQ:'코스닥',IXIC:'나스닥'};
const indexValue=n=>n.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
function spark(rows,key,large=false){
  const values=rows.map(r=>r[1]), lo=Math.min(...values), hi=Math.max(...values);
  const w=large?420:106, h=large?138:34;
  const y=v=>4+(h-8)*(hi-v)/(hi-lo||1);
  const curve=values.map((v,i)=>`${w*i/(values.length-1)},${y(v)}`).join(' ');
  const id=key+(large?'detail':'line');
  return `<svg viewBox="-3 0 ${w+6} ${h}" aria-hidden="true">
    <defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop stop-color="currentColor" stop-opacity=".16"/><stop offset="100%" stop-color="currentColor" stop-opacity="0"/></linearGradient></defs>
    <polygon points="0,${h} ${curve} ${w},${h}" fill="url(#${id})"/>
    <line x1="0" y1="${y(values[0])}" x2="${w}" y2="${y(values[0])}" stroke="#c4ccdc" stroke-dasharray="3 3"/>
    <polyline points="${curve}" stroke="currentColor" stroke-width="${large?2.5:1.8}" stroke-linejoin="round" fill="none"/>
    <circle cx="${w}" cy="${y(values.at(-1))}" r="2.6" fill="currentColor"/></svg>`;
}
function renderIndices(indices){
  $('#indices').innerHTML=Object.entries(indices).map(([key,rows])=>{
    const [d,value]=rows.at(-1), change=Trend.rate(value,rows.at(-2)[1]);
    return `<button data-index="${key}" title="${date(d)} 종가 · 60거래일 보기">
      <span class="idxName">${indexNames[key]} <small>${date(d).slice(5)}</small></span>
      <span class="idxValue">${indexValue(value)} ${percent(change)}</span>
      <span class="spark ${tone(change)}">${spark(rows.slice(-20),key)}</span></button>`;
  }).join('');
}
$('#indices').onclick=e=>{
  const button=e.target.closest('[data-index]');
  if(!button)return;
  const key=button.dataset.index, rows=game.indices[key], [d,v]=rows.at(-1);
  const change=n=>Trend.rate(v,rows.at(-1-n)[1]);
  modal(key==='IXIC'?'나스닥 종합지수':indexNames[key],`
    <div class="idxDetail"><small>${date(d)} 현지 종가</small>
    <h2>${indexValue(v)} ${percent(change(1))}</h2>
    <div class="${tone(change(60))}">${spark(rows,key,true)}</div>
    <div class="idxDates"><span>${date(rows[0][0])}</span><span>${date(d)}</span></div>
    <dl>${[5,20,60].map(n=>item(n+'거래일 등락률',percent(change(n)))).join('')}</dl></div>
    <p>종목의 마지막 종가 시점에 마감된 지수까지만 반영했습니다. 시차와 휴장일로 기준일이 다를 수 있습니다.</p>
    <small>${key==='IXIC'?'Nasdaq · FRED NASDAQCOM':'네이버 금융 · '+key} 일별 종가</small>`);
};

function timingText(t){
  if(t.auto) return '마지막 날 남은 주식을 종가로 정산했습니다. 매도 신호와는 별개입니다.';
  const buy=(t.ref||t.mine.action)==='buy';
  const level=buy?t.high:t.low;
  const passed=buy?t.close>level:t.close<level;
  const rule=buy?'20일 고가':'10일 저가';
  const condition=buy?(passed?'넘었습니다':'넘지 못했습니다'):(passed?'밑돌았습니다':'밑돌지 않았습니다');
  let text=`${date(t.signalDate).slice(5)} 종가(${money(t.close)})가 직전 <span class="boundary">${rule}(${money(level)})</span>를 ${condition}.`;
  if(t.relative){
    const gap=t.day-t.relative.day, diff=t.relative.diff;
    const priceDiff=Math.abs(diff)<.005?'같은 가격에':`${Math.abs(diff).toFixed(2)}% ${diff>0?'높게':'낮게'}`;
    text+=` 기준 ${labels[t.mine.action]}일(${t.relative.day}일차)보다 ${Math.abs(gap)}거래일 ${gap>0?'늦게':'일찍'}, ${priceDiff} 체결됐습니다.`;
  } else if(t.ref && t.mine?.action===t.ref && t.mine.pct<100){
    text+=t.ref==='sell'?' 기준은 전량 매도했고 나는 일부를 남겼습니다.':' 기준은 전액 매수했고 나는 현금을 남겼습니다.';
  } else if(t.ref && t.mine && t.mine.action!==t.ref) {
    text+=` 기준의 ${labels[t.ref]} 신호와 반대로 거래했습니다.`;
  }
  return text;
}
function aftermath(t){
  if(t.auto)return '';
  const side=t.mine?.action||t.ref;
  const duration=t.horizon?`${t.horizon}거래일 뒤`:'당일';
  let note='';
  if(t.mine && Math.abs(t.move)>=.005)note=labels[side]+' 뒤 '+(t.move>0?'상승':'하락');
  return `<span class="effect">시가 → ${duration} 종가 ${percent(t.move)} ${note?'· '+note:''}</span>`;
}
function tradeLabel(action,portion,auto){
  if(!action)return '—';
  return `<b class="${auto?'flat':action==='buy'?'pos':'neg'}">${auto?'정산':labels[action]}</b>${portion&&!auto?' '+portion+'%':''}`;
}
function insights(timing){
  return ['buy','sell'].map(side=>{
    const buy=side==='buy';
    const own=timing.filter(t=>!t.auto&&t.mine?.action===side);
    const missed=timing.find(t=>!t.auto&&t.ref===side&&!t.mine&&['진입하지 않음','이탈 후 보유'].includes(t.tag));
    const t=own.find(t=>t.ref!==side)||missed||own[0]||timing.find(t=>t.ref===side);
    const heading=buy?'진입':'청산';
    if(!t)return '<p>청산 신호가 없었고 직접 매도한 거래도 없습니다.</p>';
    let msg;
    if(t.auto)msg='10일 저가 이탈 신호가 없어 기준 전략은 마지막 종가까지 보유했습니다.';
    else if(t===missed)msg=buy?'돌파 매수 신호가 있었지만 현금을 유지했습니다.':'10일 저가 이탈을 확인한 뒤에도 주식을 보유했습니다.';
    else if(!t.mine)msg=buy?'기준 전략이 진입할 때 이미 주식을 보유하고 있었습니다.':'기준 전략이 청산할 때 보유 주식이 없었습니다.';
    else if(t.ref===side)msg=`기준 ${labels[side]}일에 ${t.mine.pct}%를 거래했습니다.${t.mine.pct<100?' 기준은 100%입니다.':''}`;
    else if(t.ref)msg=`기준은 ${labels[t.ref]}했지만 나는 ${labels[side]}했습니다. 전일 종가와 돌파·이탈선을 확인해 보세요.`;
    else if(t.relative){
      const lag=t.day-t.relative.day;
      msg=`기준 ${labels[side]}일보다 ${Math.abs(lag)}거래일 ${lag>0?'늦게':'일찍'} ${labels[side]}했습니다. ${t.relative.day}일차 시가와 비교해 보세요.`;
    } else if(buy)msg='종가가 20일 고가를 넘기 전에 진입했고, 이후에도 돌파는 없었습니다.';
    else if(t.close<t.low)msg='10일 저가 이탈을 확인하고 매도했습니다. 기준 전략은 당시 현금 상태였습니다.';
    else msg='10일 저가를 이탈하기 전에 매도했습니다. 이때 기준 전략은 '+(t.tag==='기준은 관망'?'현금을':'주식을')+' 보유했습니다.';
    return `<button data-row="${timing.indexOf(t)}"><b>${heading} · ${t.day}일차　↗</b>${msg}</button>`;
  }).join('');
}
function renderTiming(timing){
  $('#insights').hidden=!timing;
  $('#timing').hidden=$('#legend').hidden=!timing;
  $('#selection').hidden=true;
  if(!timing){$('#timing').innerHTML=$('#insights').innerHTML='';return;}
  if(game.legacy){
    $('#insights').innerHTML='<p>이전 버전에 내 주문이 저장되지 않아 기준 전략만 표시합니다. 당시 수익률과 최대 낙폭은 기록에 남아 있습니다.</p>';
    $('#timing').hidden=true;
    $('#timing').innerHTML='';
    return;
  }
  $('#insights').innerHTML=insights(timing);
  const manual=timing.filter(t=>t.mine&&!t.auto);
  const refs=timing.filter(t=>t.ref&&!t.auto);
  const same=manual.filter(t=>t.mine.action===t.ref);
  const summary=manual.length?
    `내 주문 ${manual.length}건 중 ${same.length}건이 기준 전략과 같은 날, 같은 방향으로 체결됐습니다.`:
    '직접 체결한 주문이 없습니다. 아래에서 관망한 날의 기준 신호를 확인하세요.';
  $('#timing').innerHTML=`<div class="sectionHead"><h2>매매 시점 비교</h2><span>기준 매수 ${refs.filter(t=>t.ref==='buy').length}회 · 매도 ${refs.filter(t=>t.ref==='sell').length}회</span></div>
    <p>${summary} 행을 선택하면 차트에 해당 날짜가 표시됩니다.</p>
    <div class="timeHead"><span>체결일 · 체결가</span><span>내 매매</span><span>기준 전략</span><span>판단 근거와 이후 흐름</span></div>
    <div id="timeRows">${timing.map((t,i)=>`<button class="timeRow" data-row="${i}">
      <span><b>${t.day}일차</b> ${date(t.date).slice(5)}<small>${money(t.price)} · ${t.auto?'종가':'시가'}</small></span>
      <span>${tradeLabel(t.mine?.action,t.mine?.pct,t.auto)}</span>
      <span>${tradeLabel(t.ref,null,t.auto)}</span>
      <span class="detail"><b>${t.tag}</b> ${timingText(t)}${aftermath(t)}</span>
      </button>`).join('')}</div>
    <p>기준 전략은 전일 종가의 20일 고가 돌파·10일 저가 이탈을 확인하고 다음 시가에 거래합니다. 이후 등락률은 거래 비용을 제외한 주가 변화이며, 신호 판단에는 사용하지 않습니다.</p>`;
}
function showTiming(i,scroll=true){
  const t=game.timing?.[i];
  if(!t)return;
  chart.select(t);
  document.querySelectorAll('.timeRow').forEach((b,j)=>b.classList.toggle('chosen',i===j));
  $('#selection').hidden=false;
  $('#selection').innerHTML=`<div><b>${t.day}일차 · ${date(t.date)} · ${money(t.price)}</b>
    <span>${game.legacy?'':'내 매매 '+tradeLabel(t.mine?.action,t.mine?.pct,t.auto)+'　'}기준 ${tradeLabel(t.ref,null,t.auto)}</span></div>
    <div><b>${t.tag}</b> ${timingText(t)}${aftermath(t)}</div>
    <div class="steps"><button data-step="${i-1}" ${i===0?'disabled':''}>‹ 이전</button>${i+1} / ${game.timing.length}<button data-step="${i+1}" ${i===game.timing.length-1?'disabled':''}>다음 ›</button></div>`;
  if(scroll)$('#market').scrollIntoView({block:'center'});
}
$('#insights').onclick=$('#timing').onclick=e=>{
  const row=e.target.closest('[data-row]');
  if(row)showTiming(+row.dataset.row);
};
$('#selection').onclick=e=>{
  const step=e.target.closest('[data-step]');
  if(step)showTiming(+step.dataset.step,false);
};


const habits={
  buyEarly:['돌파 확인 전 매수','직전 20일 고가를 넘지 않은 상태에서 샀습니다. 다음 판에서는 종가가 고가를 넘었는지 먼저 확인해 보세요.'],
  buyChase:['돌파 뒤 더 높은 가격에 진입','기준 매수일을 넘긴 뒤 새 돌파 없이 더 비싸게 샀습니다. 늦게 진입한 이유와 기준 매수일의 시가를 비교해 보세요.'],
  buyBreakdown:['저가 이탈 직후 매수','전일 종가가 10일 저가를 밑돌았을 때 샀습니다. 반등을 예상한 매수와 상승 추세를 확인한 매수를 구분해 보세요.'],
  buySkip:['돌파일 관망','현금을 보유한 채 기준 매수일을 넘겼습니다. 관망한 날의 거래량과 이후 주가를 함께 확인해 보세요.'],
  sellEarly:['이탈 확인 전 전량 매도','10일 저가 이탈을 확인하기 전에 전량 매도했습니다. 매도 직전 종가와 차트의 저가선을 비교해 보세요.'],
  sellDelay:['이탈 신호 뒤에도 보유','기준 매도일에 주식을 일부 또는 전부 남겼습니다. 남은 물량을 언제 정리했는지 매매 일지에서 확인해 보세요.'],
  sellBreakout:['돌파일 전량 매도','기준 전략이 새로 매수한 날 전량 매도했습니다. 수익을 확정한 이유와 당시 돌파 신호를 비교해 보세요.']
};
function patternColumn(report,side){
  const list=report.repeated.filter(g=>g.kind.startsWith(side));
  return `<section><h3>${labels[side]} 점검</h3>${list.map(g=>{
    const [name,tip]=habits[g.kind];
    const links=g.examples.map(({index,day})=>`<button data-open="${index}" data-day="${day}">${report.rounds[index].name} · ${day}일차 ↗</button>`).join('');
    return `<article><div><b>${name}</b><span>${g.games}판 · ${g.count}회</span></div>
      <p>${tip}</p>
      ${g.samples?`<small>5거래일 뒤 평균 ${percent(g.move)} · ${g.samples}건 중 상승 ${g.up}건, 하락 ${g.down}건</small>`:''}
      <div class="examples">${links}</div></article>`;
  }).join('')||'<p>두 판 이상 반복된 행동이 없습니다.</p>'}</section>`;
}
function reportHTML(r){
  const n=r.rounds.length, normal=r.count;
  if(!n)return '<div class="noRounds"><h3>아직 완료한 게임이 없습니다.</h3><p>100거래일을 마치면 차트와 승률을 확인할 수 있습니다. 주문 기록이 두 판 이상 쌓이면 반복한 매매 행동도 분석합니다.</p></div>';
  const summary=`<div class="totals">
    <div>일반 게임<strong>${normal}판</strong></div>
    <div>승률<strong>${r.winRate.toFixed(1)}%</strong></div>
    <div>평균 수익률<strong class="${tone(r.average)}">${pct(r.average)}</strong></div>
  </div>
  <div class="winLine"><b>${r.wins}승 · ${r.losses}패 · ${r.ties}무</b>
    <span><i style="width:${r.winRate}%"></i><i style="width:${100*r.losses/normal}%"></i></span></div>
  <small>비용을 뺀 수익률이 양수면 승, 0%면 무승부입니다. 일반 게임 전체를 기준으로 승률과 평균 수익률을 계산합니다. 재도전은 통계와 반복 실수 점검에서 제외됩니다.</small>`;
  const patterns=`<h3 class="reportHeading">반복한 매매 행동 <small>주문 기록 ${r.detailed}판 기준</small></h3>
    ${r.detailed<2?`<p>앞으로 ${2-r.detailed}판 더 완료하면 매수와 매도를 나누어 분석합니다.</p>`:`
      <p>20일 고가 돌파와 10일 저가 이탈을 기준으로 비교했습니다. 같은 행동도 결과는 다를 수 있습니다. 종목을 누르면 해당 거래일로 이동합니다.</p>
      <div class="patterns">${patternColumn(r,'buy')}${patternColumn(r,'sell')}</div>
      <small>같은 행동을 두 판 이상 반복한 경우만 표시합니다. 자동 청산은 제외합니다. 등락률은 해당일 시가에서 5거래일 뒤 종가까지의 주가 변화이며, 5거래일이 남지 않은 사례는 평균에서 제외합니다.</small>`}`;
  const busy=(live?.game||game).retry && !(live?.game||game).review;
  const rows=r.rounds.map((v,i)=>`<div class="roundRow" data-profit="${v.profit}" data-order="${i}">
    <button class="roundLink" data-open="${i}" ${v.available?'':'disabled'}>
    <span class="roundNo">${n-i}판</span>
    <span class="roundName">${v.retry?'<em>재도전</em>':''}<b>${v.name}</b> <small>${v.ticker} · ${v.days}일</small>
      <small>${date(v.start)} – ${date(v.end)}</small></span>
    <span class="roundProfit">${percent(v.profit)}<small>${v.retry?'이전 '+pct(v.previous):'기준 '+pct(v.benchmark)}</small></span>
    <span class="openRound">${v.available?'차트 복기 ›':'데이터 없음'}${!v.hasOrders&&v.available?'<small>내 주문 없음</small>':''}</span></button>
    <button class="retryBtn" data-retry="${i}" aria-label="${v.name} 재도전" ${v.available&&v.days===Trend.DAYS&&!busy?'':'disabled'}>${v.days===Trend.DAYS?'재도전':'복기 전용'}</button></div>`).join('');
  return summary+`<div class="reportTabs">
    <button data-tab="rounds" aria-pressed="true" aria-controls="roundsPanel">지난 게임 ${n}</button>
    <button data-tab="patterns" aria-pressed="false" aria-controls="patternsPanel">반복 실수 점검 ${r.repeated.length}</button>
    </div>
    <div id="patternsPanel" hidden>${patterns}</div>
    <div id="roundsPanel">
    <div class="recordFilter"><label><input id="lossOnly" type="checkbox"> 손실만 보기</label>
      <select id="roundSort" aria-label="기록 정렬"><option value="recent">최근 완료순</option><option value="low">수익률 낮은 순</option></select></div>
    ${busy?'<p>진행 중인 재도전을 마치거나 종료하면 다른 종목에 도전할 수 있습니다.</p>':''}
    <p class="noLoss" hidden>손실로 마친 게임이 없습니다.</p>
    ${r.detailed<normal?'<p>내 주문이 남아 있지 않은 판은 승률과 평균 수익률에만 반영했습니다. 차트에서는 기준 전략을 볼 수 있습니다.</p>':''}
    <div class="rounds">${rows}</div></div>`;
}
let sortLow=false, lossOnly=false;
function filterRounds(){
  const rows=$('.rounds');
  if(!rows)return;
  $('#roundSort').value=sortLow?'low':'recent';
  $('#lossOnly').checked=lossOnly;
  const list=Array.from(rows.children).sort((a,b)=>(sortLow && a.dataset.profit-b.dataset.profit)||a.dataset.order-b.dataset.order);
  for(const el of list)el.hidden=lossOnly && Number(el.dataset.profit)>=0;
  rows.replaceChildren(...list);
  $('.noLoss').hidden=list.some(el=>!el.hidden);
}
$('#content').onchange=e=>{
  if(!e.target.matches('#roundSort,#lossOnly'))return;
  sortLow=$('#roundSort').value==='low';
  lossOnly=$('#lossOnly').checked;
  filterRounds();
};
async function openRecords(restore=false){
  if(locked||!game)return;
  locked=true;
  try{
    const report=await send({action:'report',version:game.version});
    modal('연습 기록',reportHTML(report));
    filterRounds();
    if(restore)$('dialog').scrollTop=historyScroll;
  }catch(e){$('#notice').textContent=e.message;}
  finally{locked=false;}
}
$('#history').onclick=()=>openRecords();
$('#allRounds').onclick=()=>openRecords(true);
$('#content').onclick=async e=>{
  const tab=e.target.closest('[data-tab]');
  if(tab){
    document.querySelectorAll('.reportTabs button').forEach(btn=>{
      btn.setAttribute('aria-pressed',btn===tab);
      document.getElementById(btn.getAttribute('aria-controls')).hidden=btn!==tab;
    });
    return;
  }
  const retry=e.target.closest('[data-retry]');
  if(retry && !locked){
    $('dialog').close();
    if(live)$('#returnGame').click();
    await play('retry',Number(retry.dataset.retry));
    return;
  }
  const b=e.target.closest('[data-open]');
  if(!b||locked)return;
  locked=true;
  try{
    const snapshot=await send({action:'archive',index:Number(b.dataset.open),version:game.version});
    historyScroll=b.dataset.day?0:$('dialog').scrollTop;
    $('dialog').close();
    if(!live)live={game,range:$('[data-range][aria-pressed=true]').dataset.range,
      only:$('#only').checked,scroll:window.scrollY,rows:$('#rows').scrollTop,
      averages:Array.from(document.querySelectorAll('[data-ma][aria-pressed=true]'),el=>el.dataset.ma)};
    game=snapshot;
    $('#only').checked=false;
    render();
    $('[data-range="round"]').click();
    window.scrollTo(0,0);
    if(b.dataset.day)showTiming(game.timing.findIndex(t=>!t.auto&&t.day===Number(b.dataset.day)));
  }catch(e){
    $('dialog').close();
    $('#notice').textContent=e.message;
  }finally{locked=false;}
};
$('#returnGame').onclick=()=>{
  if(!live||locked)return;
  game=live.game;
  $('#only').checked=live.only;
  render();
  document.querySelectorAll('[data-ma]').forEach(el=>{
    if(live.averages.includes(el.dataset.ma)!==(el.getAttribute('aria-pressed')==='true'))el.click();
  });
  $('[data-range="'+live.range+'"]').click();
  $('#rows').scrollTop=live.rows;
  window.scrollTo(0,live.scroll);
  live=null;
};


play().then(()=>{
  const url=new URL(location.href);
  if(game && url.searchParams.get('history')==='1'){
    url.searchParams.delete('history');
    if(location.protocol!=='file:')history.replaceState(null,'',url);
    openRecords();
  }
});
