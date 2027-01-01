// Daily chart scores precomputed by tools/build_screen.js. Apply the same market cap as Scoring.at.
(function(QT){
  'use strict';
  const M=QT.Market, S=QT.Scoring;
  const $=id=>document.getElementById(id);
  const esc=value=>String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
  const count=n=>n.toLocaleString('ko-KR');
  const price=(value,usd)=>usd?'$'+value.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2}):count(Math.round(value))+'원';
  let ready=false, loading=false, selected='all', rows=[], signature=null;
  const active=()=>document.body.dataset.view==='ranking';
  function render(){
    const pool=rows.filter(r=>selected==='all'||selected===r.market);
    const floor=Number($('rank-min').value);
    const query=$('rank-search').value.trim().toLowerCase();
    const matches=pool.filter(r=>r.score>=floor && (!query||r.search.includes(query)));
    const stale=matches.filter(r=>r.stale).length;
    const capped=pool.filter(r=>r.capped).length;
    $('rank-metrics').innerHTML=`<span>분석 종목<b>${count(pool.length)}</b></span><span>+55점 이상<b>${count(pool.filter(r=>r.score>=55).length)}</b></span>`;
    $('rank-state').textContent=[
      '총 '+count(matches.length)+'종목', '기술점수 높은 순',capped?'시장 급락 상한 적용 '+count(capped)+'종목':'',
      stale?'일봉 지연 '+count(stale)+'종목 포함':''
    ].filter(Boolean).join(' · ');
    $('rank-list').innerHTML=matches.map(({st,data:d,score,market,day,stale,capped},i)=>{
      const usd=market==='US';
      const tone=d.change>0?'up':d.change<0?'down':'flat';
      return `<button class="rank-grid rank-row" data-code="${esc(st.code)}">
        <span class="rank-no">${i+1}</span>
        <span class="rank-stock"><b>${esc(st.name)}</b><small>${esc(st.code)} · ${usd?'미국':market==='KOSPI'?'코스피':'코스닥'}</small></span>
        <span class="rank-score"><b>+${score}</b><i><i style="width:${score}%"></i></i>${capped?'<small>시장 상한</small>':''}</span>
        <span class="rank-price num">${price(d.close,usd)}</span>
        <span class="rank-change num ${tone}">${d.change>0?'+':''}${d.change.toFixed(2)}%</span>
        <span class="rank-signals">${d.buy} / ${d.signals}</span>
        <span class="rank-date">${day}${stale?'<small>일봉 지연</small>':''}</span>
      </button>`;
    }).join('')||`<p class="rank-empty">${pool.length?'조건에 맞는 종목이 없습니다. 점수 기준이나 검색어를 변경해 보세요.':'이 시장의 일봉 점수를 불러오지 못했습니다. 잠시 후 새로고침해 주세요.'}</p>`;
  }
  function refresh(){
    if(!ready || !active() || loading || M.screenMeta().state==='idle')return;
    const markets=new Map();
    const next=[];
    for(const st of M.UNIVERSE){
      if(st.type!=='stock')continue;
      const d=M.screenOf(st.code);
      if(!d || !Number.isFinite(d.ta) || !Number.isFinite(d.change) || !(d.close>0))continue;
      const market=st.cur==='USD'?'US':st.market;
      const day=new Date(d.t).toISOString().slice(0,10);
      const key=st.market+day;
      if(!markets.has(key)){
        const status=S.marketAt(QT.Markets.benchmark(st),S.dayOf(d.t),true);
        markets.set(key,!!status?.risk);
      }
      const capped=markets.get(key)&&d.ta>S.MARKET.cap;
      const stale=Date.now()-d.t>5*86400000;
      next.push({st,data:d,market,day,stale,capped,score:capped?S.MARKET.cap:d.ta,
        search:[st.name,st.code,st.en].join(' ').toLowerCase()});
    }
    const sig=JSON.stringify([...markets])+next.filter(r=>r.stale).length;
    if(signature===sig)return;
    signature=sig;
    rows=next.sort((a,b)=>b.score-a.score||a.stale-b.stale||b.data.ta-a.data.ta||a.st.code.localeCompare(b.st.code));
    const meta=M.screenMeta();
    $('rank-dates').textContent='일봉 기준　국내 '+(meta.basDt||'자료 없음')+'　·　미국 '+(meta.usBasDt||'자료 없음');
    render();
  }
  async function show(){
    if(!ready||loading||!active())return;
    loading=true;
    try{await M.loadScreen();}
    finally{loading=false;}
    refresh();
  }
  function init(select){
    ready=true;
    $('rank-market').onclick=e=>{
      const b=e.target.closest('button[data-market]');
      if(!b)return;
      selected=b.dataset.market;
      for(const btn of $('rank-market').children)btn.setAttribute('aria-pressed',btn===b);
      render();
    };
    $('rank-min').onchange=$('rank-search').oninput=render;
    $('rank-list').onclick=e=>{
      const b=e.target.closest('[data-code]');
      if(b)select(b.dataset.code);
    };
    show();
  }
  QT.Ranking={init,show,refresh};
})(window.QT);
