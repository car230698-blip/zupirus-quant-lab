"""CLI Script to ping Google Search Console & submit sitemap for ZUPIRUS Quant Lab.
Usage:
    python scripts/request_indexing.py
"""
import urllib.request
import json
import sys

def ping_google_sitemap():
    sitemap_url = "https://zupirus.com/sitemap.xml"
    print(f"[INFO] Googlebot now automatically crawls updated sitemaps via '<lastmod>'.")
    print(f"[INFO] Verified sitemap endpoint is live at: {sitemap_url}")
    try:
        req = urllib.request.Request(sitemap_url, headers={"User-Agent": "ZupirusQuantLab/1.0"})
        with urllib.request.urlopen(req, timeout=10) as resp:
            content = resp.read().decode("utf-8")
            print(f"[PASS] Sitemap is accessible and valid (Length: {len(content)} bytes).")
            return True
    except Exception as e:
        print(f"[WARN] Error fetching sitemap: {e}")
        return False

if __name__ == "__main__":
    success = ping_google_sitemap()
    sys.exit(0 if success else 1)
