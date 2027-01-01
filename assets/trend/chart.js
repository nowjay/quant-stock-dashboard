'use strict';
function createChart(plot) {
  const svg = plot.querySelector('svg'), tip = plot.querySelector('#tip');
  const averages = [5,20,60], enabled = new Set(averages);
  const color = rise => rise ? 'var(--red)' : 'var(--blue)';
  const line = (x,y,x2,y2,c='#edf0f6',extra='') =>
    `<line x1="${x}" y1="${y}" x2="${x2}" y2="${y2}" stroke="${c}" ${extra}/>`;
  const label = (x,y,t,anchor='start',c='#78869d') =>
    `<text x="${x}" y="${y}" text-anchor="${anchor}" fill="${c}">${t}</text>`;
  let data, range=60, visible, step, w, h, selected;
  let level='high';
  const options=Array.from(document.querySelectorAll('[data-level]'));
  const layers={mine:true,ref:true};
  const won=new Intl.NumberFormat('ko-KR',{maximumFractionDigits:0});
  const usd=new Intl.NumberFormat('en-US',{minimumFractionDigits:2,maximumFractionDigits:2,useGrouping:false});
  const px=v=>data.country==='kr'?won.format(v):usd.format(v);
  function draw() {
    if (!data || !plot.clientWidth) return;
    tip.hidden = true;
    const {bars,player,timing}=data, compact=plot.clientWidth<540;
    const margin=data.country==='kr'?(compact?63:81):(compact?53:70);
    w=plot.clientWidth-margin;
    h=plot.clientHeight-27;
    const volumeTop=h*.8, last=bars.at(-1);
    const limit=range==='round'?data.days+21:range;
    const offset=Math.max(0,bars.length-limit);
    visible=bars.slice(offset);
    step=w/(visible.length+1);
    const x=i=>(i+.6)*step;
    const curves=averages.filter(n=>enabled.has(n)).map(n=>({
      n, values:visible.map((_,i)=>{
        const end=i+offset+1;
        return end<n ? null : bars.slice(end-n,end).reduce((s,b)=>s+b[4],0)/n;
      })
    }));
    const values=curves.flatMap(m=>m.values).filter(v=>v!==null);
    // For a selected fill, stop at the previous close when the order was decided.
    const end=selected&&!selected.auto?bars.length-data.days+selected.day-1:bars.length;
    const levels=Trend.indicators(bars,end);
    const basis=levels[level];
    const asOf=document.querySelector('#levelDate');
    asOf.hidden=!selected || !!selected.auto;
    if(!asOf.hidden)asOf.textContent=selected.day+'일차 주문 판단 기준 · '+levels.signalDate.replaceAll('-','.')+' 종가 '+money(levels.close,data.country);
    options.forEach(btn=>{
      const k=btn.dataset.level, value=levels[k];
      btn.disabled=value==null;
      btn.setAttribute('aria-pressed',level===k && !btn.disabled);
      btn.querySelector('b').textContent=value==null?'—':money(value,data.country);
      const change=btn.querySelector('small');
      const gap=Trend.rate(levels.close,value||levels.close);
      change.textContent=value==null?'자료 부족':pct(gap);
      change.className=tone(gap);
      btn.title=levels.signalDate+' 종가 기준 · '+btn.querySelector('span').textContent+' 대비 '+change.textContent+' · 차트 기준선 전환';
    });
    if(basis && end>offset)values.push(basis);
    const boundary=selected&&!selected.auto && level===((selected.ref||selected.mine.action)==='buy'?'high':'low') ? ((selected.ref||selected.mine.action)==='buy'
      ? {value:selected.high,lookback:20} : {value:selected.low,lookback:10}) : null;
    const selectedIndex=visible.findIndex(b=>b[0]===selected?.date);
    if(boundary && selectedIndex>0) values.push(boundary.value);
    const lo=Math.min(...visible.map(b=>b[3]),...values);
    const hi=Math.max(...visible.map(b=>b[2]),...values);
    const spread=hi-lo||1;
    const pad=timing?Math.min(48,volumeTop*.22):18;
    const y=p=>pad+(hi-p)*(volumeTop-2*pad-14)/spread;
    const volumeMax=Math.max(...visible.map(b=>b[5]),1);
    const scale=Math.pow(10,Math.floor(Math.log10(spread/5)));
    const tick=[1,2,2.5,5,10].map(k=>k*scale).find(k=>k>=spread/5);
    const bid=y(last[4]), fill=color(last[4]>=bars.at(-2)[4]);
    const grid=[], candles=[], overlays=[];
    for(let p=Math.floor(lo/tick)*tick;y(p)>0;p+=tick) {
      const cy=y(p);
      if(cy>=volumeTop-14)continue;
      grid.push(line(0,cy,w,cy));
      if(Math.abs(cy-bid)>17)grid.push(label(w+10,cy+4,px(p)));
    }
    grid.push(line(0,volumeTop,w,volumeTop),line(0,h,w,h));
    if(basis && end>offset && !boundary){
      const annual=level==='year', to=end-(annual?0:1);
      const pos=bars.slice(0,to).findLastIndex(b=>b[level==='low'?3:2]===basis);
      const left=selected && pos>=offset?x(pos-offset):0;
      const right=selected?x(end-1-offset):w;
      const yy=y(basis), ink='#3b5989';
      grid.push(line(left,yy,right,yy,ink,'data-guide="'+level+'" stroke-width="1.5" stroke-dasharray="6 4"'));
      if(pos>=offset)overlays.push(`<circle cx="${left}" cy="${yy}" r="3.5" fill="${ink}" stroke="white"/>`);
    }
    const every=Math.ceil(visible.length/(w/(compact?58:91)));
    const logs=new Map((data.legacy?timing:player.log).map(r=>[r.date,r]));
    if(boundary && selectedIndex>0){
      const left=x(Math.max(0,selectedIndex-1-boundary.lookback)), right=x(selectedIndex-1);
      const height=y(boundary.value);
      overlays.push(line(left,height,right,height,'#42349c','stroke-dasharray="5 3" stroke-width="2"'),
        `<circle cx="${right}" cy="${height}" r="3" fill="#42349c" stroke="white" pointer-events="none"/>`);
    }
    const points=[];
    function marker(row,layer,side,cx,base) {
      if (!side || !layers[layer]) return;
      const isRef=layer==='ref', buy=side==='buy';
      const r=compact?6.3:8, fill=row.auto?'#52617b':color(buy);
      const direction=buy?1:-1;
      let cy=base+direction*(r+6);
      // Stack simultaneous trades, including a final open and closing liquidation.
      const crowded=()=>points.some(p=>Math.abs(p.x-cx)<2*r && Math.abs(p.y-cy)<2*r);
      if(crowded())cy+=direction*(2*r+4);
      if(crowded() || cy<8 || cy>volumeTop-10) {
        cy=base-direction*(r+7);
        if(crowded())cy-=direction*(2*r+4);
      }
      points.push({x:cx,y:cy});
      const size=r*1.72;
      const shape=isRef
        ? `<rect x="${-size/2}" y="${-size/2}" width="${size}" height="${size}" rx="2" transform="rotate(45)" stroke="${fill}" stroke-width="1.7" fill="white"/>`
        : `<circle r="${r}" fill="${fill}" stroke="white"/>`;
      overlays.push(`<g data-trade="${layer}" data-day="${row.day}" ${row.auto?'data-auto=""':''} transform="translate(${cx},${cy})" font-size="${compact?8:10}" style="cursor:${timing?'pointer':'crosshair'}">
        ${shape}${label(0,compact?2.8:3.4,row.auto?'×':buy?'B':'S','middle',isRef?fill:'white')}</g>`);
    }
    visible.forEach(([date,open,high,low,close,vol],i)=>{
      const cx=x(i), cw=Math.max(1,Math.min(22,step*.69)), c=color(close>=open);
      if ((visible.length-1-i)%every===0) {
        if (cx>22) grid.push(label(cx,h+20,date.slice(5).replace('-','/'),'middle'));
        grid.push(line(cx,2,cx,h,'#f1f3f8','stroke-dasharray="3 4"'));
      }
      const v=vol/volumeMax*(h-volumeTop-17);
      candles.push(line(cx,y(high),cx,y(low),c),
        `<rect x="${cx-cw/2}" y="${y(Math.max(open,close))}" width="${cw}" height="${Math.max(1,Math.abs(y(open)-y(close)))}" fill="${c}"/>
         <rect x="${cx-cw/2}" y="${h-v}" width="${cw}" height="${v}" fill="${c}" opacity=".45"/>`);
      const log=logs.get(date);
      if (selected && log && [selected.day,selected.relative?.day].includes(log.day)) {
        const ink=log.day===selected.day?'#335dfa':'#7960d8';
        grid.push(`<rect x="${cx-step/2}" width="${step}" height="${h}" fill="${ink}" opacity=".14"/>`,line(cx,0,cx,h,ink,'stroke-dasharray="3 2"'));
      }
      if (date===data.review?.event) {
        grid.push(line(cx,12,cx,h,'#5772df','stroke-dasharray="3 3"'));
        overlays.push(`<rect x="${cx-18}" y="-3" width="36" height="17" rx="5" fill="#425cd6"/>`,
          label(cx,9,'이슈','middle','white'));
      }
      if (log && timing) {
        for(const row of timing.filter(t=>t.day===log.day)) {
          const anchor=side=>side==='buy'?y(low):y(high);
          marker(row,'mine',row.mine?.action,cx,anchor(row.mine?.action));
          marker(row,'ref',row.ref,cx,anchor(row.ref));
        }
      } else if(log?.qty) {
        marker(log,'mine',log.action,cx,y(log.action==='buy'?low:high));
      }
    });
    curves.forEach(({n,values})=>{
      const pts=values.map((p,i)=>p===null?'':x(i)+','+y(p)).join(' ');
      if(pts.trim()) overlays.unshift(`<polyline points="${pts}" stroke="var(--ma${n})" stroke-width="${compact?1.35:1.85}" fill="none" stroke-linejoin="round"/>`);
    });
    const avg=player.avg;
    if(avg && y(avg)>10 && y(avg)<volumeTop-12){
      overlays.push(line(0,y(avg),w,y(avg),'#404e72','stroke-dasharray="6 5"'),label(2,y(avg)-4,'평단 '+px(avg),'start','#435078'));
    }
    svg.innerHTML=`<g font-size="${compact?10:12}">${grid.join('')}${candles.join('')}${overlays.join('')}
      ${line(0,bid,w,bid,fill,'stroke-dasharray="4 3"')}
      <rect x="${w}" y="${bid-11}" width="${margin}" height="22" rx="5" fill="${fill}"/>
      ${label(w+margin/2,bid+4,px(last[4]),'middle','white')}
      ${label(2,volumeTop+13,'거래량  '+last[5].toLocaleString('en-US'))}
      <g id="cursor" visibility="hidden">${line(0,0,0,h,'#7889a5','stroke-dasharray="4 3"')}</g></g>`;
  }
  function inspect(e) {
    if (!visible) return;
    const idx=Math.min(visible.length-1,Math.max(0,Math.floor((e.clientX-plot.getBoundingClientRect().left)/step)));
    const [date,...vals]=visible[idx];
    const end=data.bars.length-visible.length+idx;
    const {high,low,year}=end>=20?Trend.indicators(data.bars,end+1):{};
    const orders=(data.timing||[]).filter(t=>t.date===date).map(t=>{
      const sides=[t.mine&&layers.mine?'나 '+labels[t.mine.action]:'',t.ref&&layers.ref?'기준 '+labels[t.ref]:''].filter(Boolean);
      return sides.length?`<div class="tip-order">${sides.join(' · ')}<br>${t.auto?'자동 청산':'시가 체결'} ${px(t.price)}</div>`:'';
    }).join('');
    const cursor=svg.querySelector('#cursor');
    cursor.setAttribute('transform',`translate(${(idx+.6)*step},0)`);
    cursor.setAttribute('visibility','visible');
    tip.hidden=false;
    tip.style.left=idx*step>w/2?'0':'auto';
    tip.style.right=idx*step>w/2?'auto':'0';
    tip.innerHTML=`<b>${date.replaceAll('-','.')}</b><dl>${['시가','고가','저가','종가','거래량'].map((v,i)=>
      `<dt>${v}</dt><dd>${i===4?vals[i].toLocaleString('en-US'):px(vals[i])}</dd>`).join('')}
      ${end>=20?`<dt>직전 20일 고가</dt><dd>${px(high)}</dd>
      ${year?`<dt>52주 최고가</dt><dd>${px(year)}</dd>`:''}
      <dt>직전 10일 저가</dt><dd>${px(low)}</dd>`:''}</dl>${orders}`;
  }
  plot.onpointermove=plot.onpointerdown=inspect;
  plot.onpointerleave=()=>{ tip.hidden=true; svg.querySelector('#cursor')?.setAttribute('visibility','hidden'); };
  options.forEach(btn=>btn.onclick=()=>{
    level=level===btn.dataset.level?null:btn.dataset.level;
    draw();
  });
  document.querySelectorAll('[data-ma]').forEach(el=>el.onclick=()=>{
    const n=+el.dataset.ma;
    if(enabled.has(n))enabled.delete(n);else enabled.add(n);
    el.setAttribute('aria-pressed',enabled.has(n));draw();
  });
  document.querySelectorAll('[data-range]').forEach(el=>el.onclick=()=>{
    document.querySelectorAll('[data-range]').forEach(b=>b.setAttribute('aria-pressed',b===el));
    range=el.dataset.range==='round'?'round':Number(el.dataset.range)||Infinity;draw();
  });
  new ResizeObserver(draw).observe(plot);
  const buttons=document.querySelectorAll('[data-layer]');
  function updateLayers(){
    buttons.forEach(el=>el.setAttribute('aria-pressed',layers[el.dataset.layer]));
  }
  buttons.forEach(el=>el.onclick=()=>{
    const key=el.dataset.layer;
    layers[key]=!layers[key];
    updateLayers();draw();
  });
  svg.onclick=e=>{
    const point=e.target.closest('[data-trade]');
    if(point && data.timing) showTiming(data.timing.findIndex(t=>t.day===Number(point.dataset.day)&&!!t[point.dataset.trade]&&!!t.auto===point.hasAttribute('data-auto')),false);
  };
  function render(state){
    if(!data || !!state.review!==!!data.review || state.archived!==data.archived){
      range=state.review?'round':60;
      document.querySelectorAll('[data-range]').forEach(b=>b.setAttribute('aria-pressed',b.dataset.range===String(range)));
    }
    data=state;
    selected=null;
    layers.mine=layers.ref=true;
    updateLayers();draw();
  }
  render.select=row=>{
    selected=row;
    layers.mine=layers.ref=true;
    updateLayers();
    level=row.auto?null:(row.ref||row.mine.action)==='buy'?'high':'low';
    if(data.days-Math.min(row.day,row.relative?.day??row.day)+22>range)
      document.querySelector('[data-range="round"]').click();
    draw();
  };
  return render;
}
