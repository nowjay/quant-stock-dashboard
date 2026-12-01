# -*- coding: utf-8 -*-
"""
미국 5년 일봉 수집기(tools/build_us_daily.py) 검증 — 네트워크 없이 가짜 응답으로
  python3 tools/verify_us.py      실패하면 종료 코드 1
검사: 날짜(UTC 0시) · 응답 해석(빈 시가 · 달러 표기) · 처음 받기 · 이어 받기 · 분할로 과거 가격이 바뀌면 다시 받기 ·
     받지 못하면 캐시 유지 · 캐시만 모드 · 5년(1,262개) 자르기 · 'BRK-B' → 'BRK.B'
"""
import json, os, sys, tempfile, shutil
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_us_daily as U

DAY = 86400000
passed, failed = 0, 0


def check(name, fn):
    global passed, failed
    try:
        fn(); passed += 1
    except AssertionError as e:
        failed += 1; print('✗', name, '\n ', e)


def resp(bars):
    """[(t_ms, o, h, l, c, v)] → nasdaq.com 응답 모양 (최신이 위)"""
    import time
    rows = [{'date': time.strftime('%m/%d/%Y', time.gmtime(t / 1000)), 'open': '$%.2f' % o if o else '', 'high': '$%.2f' % h,
             'low': '$%.2f' % l, 'close': '$%.2f' % c, 'volume': '{:,}'.format(v)} for t, o, h, l, c, v in reversed(bars)]
    return json.dumps({'data': {'tradesTable': {'rows': rows}}})


def series(n, start, price=100.0, step=0.1):
    return [(start + i * DAY, price + i * step, price + i * step + 1, price + i * step - 1, price + i * step + 0.5, 1000 + i) for i in range(n)]


def t_basic():
    assert U.day_ms('11/25/2026') == 1795996800000 - 5 * DAY, U.day_ms('11/25/2026')     # 2026-11-25T00:00Z
    b = U.parse(resp([(1795996800000, 0, 11, 9, 10.5, 1234)]))
    assert b == [[1795996800000, 10.5, 11.0, 9.0, 10.5, 1234]], b                       # 빈 시가는 종가로
    assert U.parse('not json') is None
    seen = []
    U.fetch('BRK-B', 'stocks', 0, get=lambda url, timeout: seen.append(url) or resp([]))
    assert '/quote/BRK.B/historical' in seen[0], seen[0]


def t_update():
    tmp = tempfile.mkdtemp()
    old_cache = U.CACHE
    U.CACHE = tmp
    try:
        now = 1795996800000
        hist = series(1300, now - 1299 * DAY)
        calls = []
        def get_full(url, timeout):
            calls.append(url); return resp(hist)
        bars, st = U.update('AAA', 'stocks', get=get_full, now_ms=now)
        assert st == 'full' and len(bars) == U.KEEP and bars[-1][0] == now, (st, len(bars))
        assert os.path.exists(os.path.join(tmp, 'AAA.json'))
        # 이어 받기: 마지막 날 근처만 요청, 새 날짜 1개 추가
        nxt = hist[-5:] + [(now + DAY, 300, 301, 299, 300.5, 9)]
        bars, st = U.update('AAA', 'stocks', get=lambda url, timeout: resp(nxt), now_ms=now + DAY)
        assert st == 'update' and bars[-1][0] == now + DAY and len(bars) == U.KEEP, (st, len(bars))
        # 분할: 겹치는 날 종가가 절반 → 5년치를 다시 받는다
        split = [(t, o / 2, h / 2, l / 2, c / 2, v * 2) for (t, o, h, l, c, v) in hist + [(now + DAY, 300, 301, 299, 300.5, 9)]]
        seen = []
        def get_split(url, timeout):
            seen.append(url); return resp(split[-3:] if len(seen) == 1 else split)
        bars, st = U.update('AAA', 'stocks', get=get_split, now_ms=now + DAY)
        assert st == 'refetch' and len(seen) == 2 and abs(bars[-1][4] - 150.25) < 1e-9, (st, len(seen), bars[-1])
        # 받지 못하면 캐시 그대로 (stale)
        bars, st = U.update('AAA', 'stocks', get=lambda url, timeout: None, now_ms=now + 2 * DAY)
        assert st == 'stale' and abs(bars[-1][4] - 150.25) < 1e-9, st
        # 캐시만 모드
        bars, st = U.update('AAA', 'stocks', offline=True, get=lambda url, timeout: 1 / 0, now_ms=now)
        assert st == 'cache' and bars, st
        bars, st = U.update('ZZZ', 'stocks', offline=True)
        assert (bars, st) == (None, 'none')
        # 처음인데 받지 못하면 실패
        bars, st = U.update('NEW', 'stocks', get=lambda url, timeout: None, now_ms=now)
        assert (bars, st) == (None, 'fail')
    finally:
        U.CACHE = old_cache
        shutil.rmtree(tmp, ignore_errors=True)


def t_merge():
    a = [[1, 1, 1, 1, 10, 1], [2, 1, 1, 1, 11, 1]]
    m, ok = U.merge(a, [[2, 1, 1, 1, 11.02, 1], [3, 1, 1, 1, 12, 1]])            # 0.2% 차이는 허용
    assert ok and [x[0] for x in m] == [1, 2, 3] and m[1][4] == 11.02
    m, ok = U.merge(a, [[2, 1, 1, 1, 12, 1]])                                    # 9% 차이 → 다시 받아야 함
    assert (m, ok) == (None, False)


check('날짜 · 응답 해석 · 티커 변환', t_basic)
check('처음 받기 · 이어 받기 · 분할 재수집 · 캐시 유지 · 캐시만 모드', t_update)
check('겹치는 날 종가 비교', t_merge)
print('미국 일봉 수집기 검증 %s (%d개 항목)' % ('실패' if failed else '통과', passed + failed))
sys.exit(1 if failed else 0)
