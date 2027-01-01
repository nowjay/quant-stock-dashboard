"""Offline checks for the close-to-ranking pipeline."""
import json
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import patch

import build_krx as kr
import build_us_daily as us
import market_close as close


class CloseTests(unittest.TestCase):
    def test_calendar(self):
        for market, utc, day in [
            ('XKRX', '2026-12-30T06:35', '2026-12-29'),
            ('XKRX', '2026-12-30T06:52', '2026-12-30'),
            ('XKRX', '2027-01-01T12:00', '2026-12-30'),
            ('XNYS', '2026-06-15T20:25', '2026-06-15'),
            ('XNYS', '2026-12-24T18:25', '2026-12-24'),
            ('XNYS', '2026-12-31T20:25', '2026-12-30'),
            ('XNYS', '2027-01-01T00:00', '2026-12-31'),
        ]:
            now = datetime.fromisoformat(utc).replace(tzinfo=timezone.utc)
            self.assertEqual(close.sessions(market, now)[-1], day)

    def test_kr_regular_session_only(self):
        row = dict(zip(close.FIELDS, [90, 105, 80, 100, '1,200']),
                   itemCode='A', marketStatus='CLOSE', localTradedAt='2026-12-30T15:30',
                   compareToPreviousClosePrice='-2', fluctuationsRatio=-1.96,
                   overMarketPriceInfo={'closePrice': 120})
        data = [row, dict(row, itemCode='B', marketStatus='OPEN'),
                dict(row, itemCode='C', localTradedAt='2026-12-29'),
                dict(row, itemCode='D', highPrice=1)]
        result = close.kr_snapshot(list('ABCD'), '20261230', lambda url: {'datas': data})
        self.assertEqual(result, {'A': [90,105,80,100,1200,-2,-1.96,0,0]})

    def test_kr_provisional_and_replacement(self):
        row = [90,105,80,100,1200,-2,-1.96,0,0,'test','KOSPI']
        table = {'20261229': {'A': row}}
        with tempfile.TemporaryDirectory() as tmp, patch.object(kr,'CACHE',tmp), \
                patch.object(close, 'kr_snapshot', return_value={'A': row[:9]}) as get:
            self.assertEqual(kr.supplement(table, ['2026-12-30']), {'20261230'})
            self.assertEqual(kr.read_cache('close','20261230')['rows']['A'], row)
            self.assertIsNone(kr.read_cache('stock','20261230'))
            table['20261230']['A'][3] = 102
            self.assertEqual(kr.supplement(table, ['2026-12-30']), set())
            self.assertEqual(table['20261230']['A'][3], 102)
            get.assert_called_once()

    def test_us_gap_and_split(self):
        end = us.day_ms('12/31/2026')
        old = [[end-i*us.DAY,100,100,100,100,20] for i in range(205,1,-1)]
        full = [[end-i*us.DAY,50,50,50,50,40] for i in range(205,-1,-1)]
        with tempfile.TemporaryDirectory() as tmp, patch.object(us,'CACHE',tmp), \
                patch.object(us,'closed_history') as get:
            (Path(tmp)/'TEST.json').write_text(json.dumps(old))
            def update():
                return us.update('TEST','stocks',now_ms=end,mapping={},required=[end-us.DAY,end])
            get.return_value = full[-1:]
            self.assertEqual(update(), (old, 'stale'))
            get.side_effect = [full[-8:], full]
            self.assertEqual(update(), (full, 'refetch'))
            self.assertEqual(update(), (full, 'current'))

    def test_reject_stale_scores(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            target = '2026-12-31'
            t = us.day_ms('12/31/2026')
            q = {'basDt':target,'items':{'A':dict(t='stock',dt=target,p=100,v=10)}}
            s = {'basDt':target,'items':{'A':dict(t=t,close=100,ta=45)},'failed':0}
            (root/'d').mkdir()
            (root/'d/A.json').write_text(json.dumps([[t,90,105,80,100,10]]))
            (root/'quotes.json').write_text(json.dumps(q))
            (root/'screen.json').write_text(json.dumps(s))
            close.verify('test',target,1,root)
            with self.assertRaises(ValueError):
                close.verify('test','2027-01-04',1,root)
            s['items']['A']['t'] -= us.DAY
            (root/'screen.json').write_text(json.dumps(s))
            with self.assertRaises(ValueError):
                close.verify('test',target,1,root)


if __name__ == '__main__':
    unittest.main()
