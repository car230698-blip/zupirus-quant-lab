"""CLI Script to ping Google Search Console & submit sitemap for ZUPIRUS Quant Lab.
Usage:
    python scripts/request_indexing.py
"""
import urllib.request
import json
import sys

def ping_google_sitemap():
    sitemap_url = "https://zupirus.com/sitemap.xml"
    ping_url = f"https://www.google.com/ping?sitemap={sitemap_url}"
    print(f"[INFO] Pinging Google with sitemap: {sitemap_url}")
    try:
        req = urllib.request.Request(ping_url, headers={"User-Agent": "ZupirusQuantLab/1.0"})
        with urllib.request.urlopen(req, timeout=10) as resp:
            print(f"[PASS] Google ping returned HTTP {resp.status}")
            return True
    except Exception as e:
        print(f"[WARN] Ping error (fail-open): {e}")
        return False

if __name__ == "__main__":
    success = ping_google_sitemap()
    sys.exit(0 if success else 1)
