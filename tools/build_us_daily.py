# -*- coding: utf-8 -*-
"""
미국 주식 일봉 5년치 — S&P500 · NASDAQ-100 구성 종목 + 대표 종목 + 지수 대용 ETF(SPY · QQQ)

  · 배포 워크플로(pages.yml)가 실행해 assets/data/us/ 를 만든다. 커밋하지 않는다
    (수백 개 파일을 매일 다시 쓰면 저장소가 계속 불어난다 — 국내 공공데이터 일봉과 같은 방식)
  · 받은 원본은 .cache/us/<티커>.json (actions/cache) 에 두고, 다음 실행부터는 마지막 날짜 근처만 받아 이어 붙인다.
    겹치는 날의 종가가 0.5% 넘게 다르면(주식 분할 · 수정주가 재계산) 그 종목은 5년치를 다시 받는다
  · 네이버 증권 해외 일봉을 우선 사용하고 실패 시 Nasdaq의 과거 시세를 조회한다
  · SEPA 의 52주 고저 · 200일선 · 1년 상대강도(RS)와 과거 검증(tools/backtest_sepa.js --market us)에 쓴다

결과
  assets/data/us/d/<티커>.json   [[t, 시가, 고가, 저가, 종가, 거래량], …]  t = 거래일의 UTC 0시(ms), 최대 1,262개(약 5년)
  assets/data/us/quotes.json     { updated, basDt, first, source, count, items:{ 티커:{ n, m, t, p, d, r, v, k } } }

실행
  python3 tools/build_us_daily.py              네트워크 (처음 약 7분 · 이후 1~3분)
  python3 tools/build_us_daily.py --offline    받아 둔 캐시만으로 생성
  python3 tools/build_us_daily.py --limit 20   앞 20종목만 (시험용)
  python3 tools/build_us_daily.py --budget 900 네트워크에 쓰는 시간 상한(초, 기본 1200). 넘으면 남은 종목은 받아 둔 캐시로 만들고 끝낸다
                                               — 처음 배포처럼 오래 걸려도 받은 만큼은 캐시에 남아 다음 배포가 이어서 받는다
종료 코드: 0 정상(일부 실패는 경고) · 1 목표 마감일의 데이터 부족
GITHUB_OUTPUT 에 changed=true — 새로 받은 데이터가 있을 때 (그때만 캐시 저장)
"""
import json, os, sys, time, calendar, threading
from collections import Counter
from concurrent.futures import ThreadPoolExecutor

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import build_dataset as B
import market_close as close
from datetime import datetime, timezone

ROOT = os.path.dirname(HERE)
DATA = os.path.join(ROOT, 'assets', 'data')
OUT = os.path.join(DATA, 'us')
CACHE = os.path.join(ROOT, '.cache', 'us')
YEARS = 5
KEEP = 1262                       # 약 5년 거래일
WORKERS = 4                       # 동시에 받는 종목 수 (nasdaq.com 에 부담을 주지 않을 정도)
OVERLAP_TOL = 0.005               # 겹치는 날 종가 차이 허용 (넘으면 수정주가가 바뀐 것으로 보고 다시 받음)
INDEX_SETS = ('S&P500', 'NASDAQ100', 'S&P500·NDX')
FEATURED = ['AAPL', 'MSFT', 'NVDA', 'GOOGL', 'AMZN', 'META', 'TSLA', 'AVGO', 'NFLX', 'AMD',
            'PLTR', 'COIN', 'JPM', 'LLY', 'COST', 'ORCL', 'MU', 'INTC', 'UBER', 'CRM']   # build_us.py 대표 종목
PROXIES = [('SPY', 'SPDR S&P 500 ETF Trust', 'S&P500'), ('QQQ', 'Invesco QQQ Trust', 'NASDAQ100')]
DAY = 86400000


def day_ms(mmddyyyy):
    """'11/25/2026' → 그 날짜 UTC 0시 (ms) — 실행 컴퓨터의 시간대와 무관"""
    try:
        return calendar.timegm(time.strptime(mmddyyyy.strip(), '%m/%d/%Y')) * 1000
    except Exception:
        return None


def money(s):
    if s is None: return None
    s = str(s).replace('$', '').replace(',', '').strip()
    try:
        return float(s)
    except ValueError:
        return None


def parse(raw):
    """nasdaq.com historical 응답 → 날짜 오름차순 [[t, o, h, l, c, v]]. 형식이 다르면 None"""
    try:
        rows = json.loads(raw)['data']['tradesTable']['rows']
    except Exception:
        return None
    bars = {}
    for r in rows or []:
        t = day_ms(r.get('date', ''))
        o, h, l, c = money(r.get('open')), money(r.get('high')), money(r.get('low')), money(r.get('close'))
        v = money(r.get('volume')) or 0
        if t is None or not c or c <= 0: continue
        o = o if o and o > 0 else c                      # 일부 날은 시가 · 고가 · 저가가 비어 있다 (종가로 채움)
        h = max(h if h and h > 0 else c, o, c)
        l = min(l if l and l > 0 else c, o, c)
        bars[t] = [t, o, h, l, c, int(v)]
    return [bars[t] for t in sorted(bars)]


def fetch(sym, cls, frm_ms, get=None):
    """frm_ms(UTC ms) 부터 오늘까지 — 실패하면 None"""
    get = get or B.get
    frm = time.strftime('%Y-%m-%d', time.gmtime(frm_ms / 1000))
    to = time.strftime('%Y-%m-%d', time.gmtime(time.time() + DAY / 1000))
    api = sym.replace('-', '.')                          # 종목 마스터 'BRK-B' → nasdaq.com 'BRK.B'
    url = 'https://api.nasdaq.com/api/quote/%s/historical?assetclass=%s&fromdate=%s&todate=%s&limit=1400' % (api, cls, frm, to)
    raw = get(url, timeout=40)
    return parse(raw) if raw else None


def merge(old, new):
    """캐시(old) 뒤에 새 봉(new)을 잇는다. 겹치는 날 종가가 허용치를 넘게 다르면 (None, False) — 처음부터 다시 받아야 함"""
    if not old: return (new or [])[-KEEP:], True
    if not new: return old[-KEEP:], True
    by = {b[0]: b for b in old}
    for b in new:
        o = by.get(b[0])
        if o and abs(o[4] - b[4]) > OVERLAP_TOL * max(abs(o[4]), 1e-9):
            return None, False
    for b in new: by[b[0]] = b
    return [by[t] for t in sorted(by)][-KEEP:], True


def symbols(targets, get=close.json_get):
    # An index membership is not a listing venue. Resolve the actual Reuters codes.
    result = {'QQQ':'QQQ.O', 'SPY':'SPY', 'CBOE':'CBOE.K', 'BRK-B':'BRKb', 'BF-B':'BFb'}
    todo = {x[0] for x in targets}
    for page in range(1, 11):
        for exchange in ('NYSE', 'NASDAQ'):
            url = f'https://api.stock.naver.com/stock/exchange/{exchange}/marketValue?page={page}&pageSize=100'
            data = get(url)
            for item in (data or {}).get('stocks', []):
                code = (item.get('symbolCode') or '').replace(' ', '-').replace('.', '-')
                if code in todo and item.get('reutersCode'):
                    result[code] = item['reutersCode']
            time.sleep(.15)
        if todo.issubset(result):
            break
    return result


def closed_history(sym, cls, frm, end, mapping):
    start = ymd(frm).replace('-', '')
    stop = ymd(end).replace('-', '')
    options = [mapping[sym]] if sym in mapping else [sym, sym+'.O', sym+'.K']
    for ric in options:
        rows = close.history(ric, start, stop)
        if rows and stop in rows:
            return [[calendar.timegm(time.strptime(d, '%Y%m%d')) * 1000, *bar]
                    for d,bar in rows.items()]
    # Do not spend minutes retrying a failed upstream for every symbol.
    rows = fetch(sym, cls, frm, get=lambda url,timeout:B.get(url, tries=1, timeout=7))
    return [b for b in rows if b[0]<=end] if rows else None


def update(sym, cls, offline=False, get=None, now_ms=None, mapping=None, required=()):
    """한 종목 — 캐시를 읽고 필요한 만큼 받아 합친다. 반환: (봉 목록 또는 None, 상태)"""
    now_ms = now_ms or int(time.time() * 1000)
    path = os.path.join(CACHE, sym + '.json')
    old = None
    if os.path.exists(path):
        try:
            with open(path, encoding='utf-8') as f: old = json.load(f)
        except Exception:
            old = None
    if offline:
        return (old, 'cache') if old else (None, 'none')
    if mapping is not None and old and old[-1][0] == now_ms:
        return old, 'current'
    def load(frm):
        if mapping is None:
            return fetch(sym, cls, frm, get)
        rows = closed_history(sym, cls, frm, now_ms, mapping)
        if not rows or rows[-1][0]!=now_ms:
            return None
        if old:
            dates = {bar[0] for bar in rows}
            if any(old[-1][0] < day <= now_ms and day not in dates for day in required):
                return None
        return rows
    full_from = now_ms - (YEARS * 365 + 10) * DAY
    if old and len(old) >= 200 and now_ms - old[-1][0] < 300 * DAY:
        new = load(old[-1][0] - 10 * DAY)
        if not new or new[-1][0] < old[-1][0]:
            return old, 'stale'                           # 받지 못하면 받아 둔 것으로
        merged, ok = merge(old, new)
        if ok and new[0][0]<=old[-1][0]:
            status = 'update'
        else:
            full = load(full_from)        # 분할 등으로 과거 가격이 바뀜 → 다시 받음
            if not full or len(full)<0.9*len(old): return old, 'stale'
            merged, status = full[-KEEP:], 'refetch'
    else:
        full = load(full_from)
        if not full: return (old, 'stale') if old else (None, 'fail')
        merged, status = full[-KEEP:], 'full'
    os.makedirs(CACHE, exist_ok=True)
    with open(path + '.tmp', 'w', encoding='utf-8') as f: json.dump(merged, f, separators=(',', ':'))
    os.replace(path + '.tmp', path)
    return merged, status


def universe(limit=None):
    with open(os.path.join(DATA, 'symbols.json'), encoding='utf-8') as f:
        items = json.load(f)['items']
    out, seen = [], set()
    for s in items:
        if s.get('cur') == 'USD' and s.get('t') == 'stock' and (s.get('m') in INDEX_SETS or s.get('c') in FEATURED) and s['c'] not in seen:
            out.append((s['c'], 'stocks', s.get('n') or s['c'], s.get('m') or 'US', 'stock')); seen.add(s['c'])
    if limit: out = out[:limit]
    for code, name, m in PROXIES:
        out.append((code, 'etf', name, m + ' ETF', 'etf'))
    return out


def ymd(t):
    return time.strftime('%Y-%m-%d', time.gmtime(t / 1000))


def main(argv):
    offline = '--offline' in argv
    limit = int(argv[argv.index('--limit') + 1]) if '--limit' in argv else None
    budget = float(argv[argv.index('--budget') + 1]) if '--budget' in argv else 1200.0
    targets = universe(limit)
    days = [] if offline else (os.environ.get('US_SESSIONS', '').split(',') if os.environ.get('US_SESSIONS') else close.sessions('XNYS'))
    target = days[-1] if days else None
    required = [int(datetime.fromisoformat(d).replace(tzinfo=timezone.utc).timestamp()*1000) for d in days]
    end = required[-1] if required else None
    mapping = {} if offline else symbols(targets)
    t0 = time.time()
    print('미국 일봉 %d종목 (주식 %d · 지수 대용 ETF %d) · %s' % (len(targets), len(targets) - len(PROXIES), len(PROXIES), '캐시만' if offline else '네트워크'))
    lock, done = threading.Lock(), [0]
    results = {}

    def work(t):
        sym, cls = t[0], t[1]
        late = not offline and time.time() - t0 > budget           # 시간 상한을 넘기면 캐시로만
        bars, status = update(sym, cls, offline or late, now_ms=end, mapping=mapping, required=required)
        if late and status in ('cache', 'none'): status = 'budget'
        if not offline and not late and status != 'current': time.sleep(0.25)
        with lock:
            results[sym] = (bars, status)
            done[0] += 1
            if done[0] % 100 == 0: print('  %d/%d · %.0f초' % (done[0], len(targets), time.time() - t0))

    with ThreadPoolExecutor(max_workers=1 if offline else WORKERS) as ex:
        list(ex.map(work, targets))

    os.makedirs(os.path.join(OUT, 'd'), exist_ok=True)
    items, stat = {}, Counter()
    for sym, cls, name, market, kind in targets:
        bars, status = results.get(sym, (None, 'fail'))
        stat[status] += 1
        if not bars or len(bars) < 2: continue
        with open(os.path.join(OUT, 'd', sym + '.json'), 'w', encoding='utf-8') as f:
            json.dump(bars, f, separators=(',', ':'))
        last, prev = bars[-1], bars[-2]
        items[sym] = {'n': name, 'm': market, 't': kind, 'p': last[4], 'd': round(last[4] - prev[4], 4),
                      'r': round((last[4] - prev[4]) / prev[4] * 100, 4) if prev[4] else 0, 'v': last[5], 'k': len(bars), 'dt': ymd(last[0])}
    if not items:
        print('::error::미국 일봉을 하나도 만들지 못했습니다 (%s)' % dict(stat))
        return 1
    bas = Counter(it['dt'] for it in items.values()).most_common(1)[0][0]
    first = min(ymd(json.load(open(os.path.join(OUT, 'd', s + '.json')))[0][0]) for s in list(items)[:50])
    out = {'updated': time.strftime('%Y-%m-%dT%H:%M:%S+00:00', time.gmtime()), 'basDt': bas, 'first': first,
           'source': '네이버 증권 · Nasdaq 일봉 (S&P500 · NASDAQ-100 · 대표 종목, 최대 5년)', 'count': len(items), 'items': items}
    with open(os.path.join(OUT, 'quotes.json.tmp'), 'w', encoding='utf-8') as f:
        json.dump(out, f, ensure_ascii=False, separators=(',', ':'))
    os.replace(os.path.join(OUT, 'quotes.json.tmp'), os.path.join(OUT, 'quotes.json'))
    lag = sum(1 for it in items.values() if it['dt'] < bas)
    if stat['budget']: print('::warning::시간 상한(%.0f초)을 넘겨 %d종목은 받지 않았습니다 — 다음 배포가 이어서 받습니다' % (budget, stat['budget']))
    print('미국 일봉: 기준일 %s · %d종목 (5년치 %d) · 상태 %s · 기준일보다 늦은 종목 %d · %.0f초'
          % (bas, len(items), sum(1 for it in items.values() if it['k'] >= 1200), dict(stat), lag, time.time() - t0))
    missing = len(targets) - len(items)
    if missing: print('::warning::미국 일봉 %d종목을 만들지 못했습니다' % missing)
    changed = any(s in ('update', 'full', 'refetch') for s in stat)
    if os.environ.get('GITHUB_OUTPUT'):
        with open(os.environ['GITHUB_OUTPUT'], 'a') as f: f.write('changed=%s\n' % ('true' if changed else 'false'))
    if not offline and (bas!=target or sum(it['dt']==target for it in items.values()) < len(targets)*0.95):
        print(f'::error::미국 목표 마감일 {target}의 일봉이 부족합니다. 이전 캐시 기준 배포를 중단합니다.')
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
