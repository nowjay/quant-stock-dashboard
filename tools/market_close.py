"""Closed sessions and regular-session OHLCV. Never use the extended-hours quote."""
import json
import math
import os
import subprocess
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import quote

ROOT = Path(__file__).resolve().parents[1]
NAVER = 'https://api.stock.naver.com/chart'
FIELDS = ('openPrice', 'highPrice', 'lowPrice', 'closePrice', 'accumulatedTradingVolume')


def sessions(exchange, now=None):
    # Loaded only in the deployment workflow. Use actual early closes, DST and holidays.
    import exchange_calendars as xc
    now = now or datetime.now(timezone.utc)
    cal = xc.get_calendar(exchange, start=now.date()-timedelta(days=100),
                          end=now.date()+timedelta(days=15))
    closed = cal.schedule[cal.schedule['close'] <= now - timedelta(minutes=10)]
    return [day.strftime('%Y-%m-%d') for day in closed.index]


def json_get(url, timeout=12):
    for attempt in range(2):
        result = subprocess.run(['curl', '-fsSL', '--compressed', '--max-time', str(timeout),
                                 '-A', 'Mozilla/5.0 QUANT', url], capture_output=True)
        if not result.returncode:
            try:
                return json.loads(result.stdout)
            except (ValueError, UnicodeError):
                pass
        if not attempt:
            time.sleep(0.7)
    return None


def number(value):
    return float(str(value).replace(',', ''))


def ohlcv(row):
    try:
        o, h, l, c, v = (number(row[k]) for k in FIELDS)
        if all(map(math.isfinite, (o,h,l,c,v))) and 0 < l <= min(o,c) <= max(o,c) <= h and v >= 0:
            return [o,h,l,c,int(v)]
    except (KeyError, ValueError, TypeError, OverflowError):
        pass
    return None


def history(code, start, end, foreign=True, get=json_get):
    kind = 'foreign' if foreign else 'domestic'
    raw = get(f'{NAVER}/{kind}/item/{quote(code)}/day?startDateTime={start}&endDateTime={end}')
    if not isinstance(raw, list):
        return {}
    out = {}
    for item in raw:
        day = item.get('localDate', '') if isinstance(item, dict) else ''
        if isinstance(day, str) and len(day)==8 and day.isdigit() and start <= day <= end:
            bar = ohlcv(item)
            if bar:
                out[day] = bar
    return dict(sorted(out.items()))


def kr_snapshot(codes, day, get=json_get):
    def fetch(batch):
        obj = get('https://polling.finance.naver.com/api/realtime/domestic/stock/'+','.join(batch))
        time.sleep(0.2)
        return batch, (obj or {}).get('datas', [])

    items = {}
    batches = [codes[pos:pos+80] for pos in range(0, len(codes), 80)]
    with ThreadPoolExecutor(3) as pool:
        responses = list(pool.map(fetch, batches))
    for batch, quotes in responses:
        for row in quotes:
            code = row.get('itemCode')
            if code not in batch or row.get('marketStatus') != 'CLOSE':
                continue
            if (row.get('localTradedAt') or '')[:10].replace('-', '') != day:
                continue
            bar = ohlcv(row)
            if not bar:
                continue
            try:
                items[code] = bar + [number(row['compareToPreviousClosePrice']),
                                     number(row['fluctuationsRatio']),
                                     number(row.get('accumulatedTradingValueRaw') or 0),
                                     number(row.get('marketValueFullRaw') or 0)]
            except (ValueError, KeyError, TypeError):
                continue
    return items


def verify(market, target, expected, directory=None):
    folder = Path(directory or ROOT/'assets/data'/market)
    quotes = json.loads((folder/'quotes.json').read_text())
    scores = json.loads((folder/'screen.json').read_text())
    stocks = {k:v for k,v in quotes['items'].items() if v['t']=='stock'}
    current = {k for k,v in stocks.items() if v['dt']==target}
    scored = 0
    if quotes['basDt'] != target or scores['basDt'] != target:
        raise ValueError(f"{market} 마감일 {target}, 시세 {quotes['basDt']}, 기술점수 {scores['basDt']}")
    for key, row in scores['items'].items():
        if key not in quotes['items']:
            raise ValueError(f'{market} {key} 시세 누락')
        q = quotes['items'][key]
        last = json.loads((folder/'d'/(key+'.json')).read_text())[-1]
        day = datetime.fromtimestamp(last[0]/1000, timezone.utc).date().isoformat()
        if (day != q['dt'] or day != target or row['t'] != last[0] or row.get('close') != last[4]
                or q['p'] != last[4] or not -100 <= row.get('ta', -101) <= 100):
            raise ValueError(f'{market} {key} 일봉·시세·기술점수 불일치')
        if key in current:
            scored += 1
    print(f'{market} {target} 당일 종가 {len(current)}/{len(stocks)} · 점수 {scored}종목')
    # Suspensions, delistings and short histories do not have a usable new score.
    active = {k for k,v in stocks.items() if v.get('v') or market == 'us'}
    if (len(current) < expected * 0.95 or len(current & active) < len(active) * 0.98
            or scored < len(current)*0.85 or scores['failed']):
        raise ValueError(f'{market} 최신 일봉 또는 기술점수 수집률 미달')
    missing = sorted(stocks.keys()-current)
    if missing:
        print(f'::warning::{market} 당일 종가가 없는 {len(missing)}종목 {missing[:20]}')


if __name__ == '__main__':
    import sys
    if sys.argv[1]=='dates':
        with open(os.environ['GITHUB_ENV'], 'a') as out:
            for key, exchange in [('KR','XKRX'), ('US','XNYS')]:
                days = sessions(exchange)
                print(exchange, days[-1])
                print(f'{key}_SESSIONS={",".join(days)}', file=out)
    elif sys.argv[1]=='verify':
        import build_us_daily
        verify('krx', os.environ['KR_SESSIONS'].split(',')[-1], 2400)
        verify('us', os.environ['US_SESSIONS'].split(',')[-1], len(build_us_daily.universe())-2)
