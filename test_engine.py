import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from app import app, ingest
from engine import analyze, observe


class ResearchTest(unittest.TestCase):
    def setUp(self):
        self.event = json.loads(Path('examples/0.json').read_text())

    def test_lifecycle(self):
        r = analyze(self.event)
        self.assertEqual(r['state'],'watch')
        active = observe(self.event,r,'2025-05-19T16:00:00Z',(r['trigger']+r['target'])/2)
        self.assertEqual(active['state'],'active')
        self.assertEqual(observe(self.event,active,'2025-05-20T16:00:00Z',r['target'])['state'],'target')
        with self.assertRaises(ValueError):
            observe(self.event,active,active['time'],active['last'])

    def test_future_source(self):
        self.event['sources'][0]['published'] = self.event['expires']
        with self.assertRaises(ValueError):
            analyze(self.event)

    def test_disk_to_browser(self):
        with tempfile.TemporaryDirectory() as tmp, patch.dict(os.environ,ZUPIRUS_DB=tmp+'/data'):
            client=app.test_client()
            self.assertIn('Chưa có hồ sơ',client.get('/').text)
            ingest(self.event)
            self.assertIn(self.event['title'],client.get('/').text)
            self.assertEqual(client.get('/api/cases/gold/latest').json['price'],self.event['bars'][-1]['close'])
            self.assertEqual(client.get('/?case=missing').status_code,404)
