#!/usr/bin/env python3
"""Install permanent redirects for articles that moved to another site.

Run as root on the site host:  configure-moved-redirects.py <siteId>
Reads /etc/scholay-sites/<siteId>/moved-redirects.json:
  {"version": 1, "siteId": "metho",
   "redirects": [{"from": "/news/<slug>/", "to": "https://help.scholay.com/news/<slug>/"}]}
Writes /etc/nginx/snippets/scholay-moved-<siteId>.conf with exact-match locations, which win
over the site's /news/ prefix route, and includes it from scholay-site-<siteId>.conf. nginx is
tested before reload; on any failure both files are restored. Pages and releases are untouched.
"""
import json
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import time
from urllib.parse import urlparse

SITE_ID = re.compile(r'[a-z][a-z0-9-]{1,30}')
ARTICLE_PATH = re.compile(r'/(?:en/)?news/[A-Za-z0-9][A-Za-z0-9-]{2,120}/')
HOST = re.compile(r'[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+')
MAX_REDIRECTS = 5000


def validate(config, site_id, site_host):
    """Return the checked (from, to) pairs, or raise ValueError."""
    if not SITE_ID.fullmatch(site_id or ''):
        raise ValueError('Invalid site ID')
    if not isinstance(config, dict) or config.get('version') != 1 or config.get('siteId') != site_id:
        raise ValueError('Redirect list must be version 1 for ' + site_id)
    entries = config.get('redirects')
    if not isinstance(entries, list) or len(entries) > MAX_REDIRECTS:
        raise ValueError('Invalid redirect list')
    pairs, seen = [], set()
    for entry in entries:
        if not isinstance(entry, dict) or set(entry) != {'from', 'to'}:
            raise ValueError('Each redirect has exactly "from" and "to"')
        source, target = entry['from'], entry['to']
        if not isinstance(source, str) or not ARTICLE_PATH.fullmatch(source):
            raise ValueError('Invalid moved path: ' + repr(source))
        if source in seen:
            raise ValueError('Duplicate moved path: ' + source)
        seen.add(source)
        url = urlparse(target) if isinstance(target, str) else None
        if (not url or url.scheme != 'https' or not HOST.fullmatch(url.netloc or '') or url.netloc == site_host
                or not ARTICLE_PATH.fullmatch(url.path) or url.params or url.query or url.fragment):
            raise ValueError('Invalid redirect target: ' + repr(target))
        pairs.append((source, target))
    return pairs


def render(site_id, pairs):
    lines = ['# Managed by configure-moved-redirects.py for ' + site_id + '; edit moved-redirects.json instead.']
    for source, target in sorted(pairs):
        bare = source[:-1]
        for path in (source, bare, source + 'index.html'):
            lines.append('location = ' + path + ' { return 301 ' + target + '; }')
    return '\n'.join(lines) + '\n'


def install(site_id, etc=Path('/etc/scholay-sites'), snippets=Path('/etc/nginx/snippets'),
            backups=Path('/var/backups/scholay-moved-redirects'), run=subprocess.run):
    site = json.loads((etc / site_id / 'site.json').read_text())
    host = urlparse(site['origin']).hostname
    pairs = validate(json.loads((etc / site_id / 'moved-redirects.json').read_text()), site_id, host)
    snippet = snippets / ('scholay-moved-' + site_id + '.conf')
    site_snippet = snippets / ('scholay-site-' + site_id + '.conf')
    if not site_snippet.exists():
        raise ValueError('Site routes are not installed: ' + str(site_snippet))
    (backups / site_id).mkdir(parents=True, exist_ok=True, mode=0o700)
    backup = Path(tempfile.mkdtemp(prefix=time.strftime('%Y%m%d-%H%M%S-', time.gmtime()), dir=backups / site_id))
    prior = {path: (path.read_bytes() if path.exists() else None) for path in (snippet, site_snippet)}
    for path, data in prior.items():
        if data is not None:
            (backup / path.name).write_bytes(data)
    try:
        snippet.write_text(render(site_id, pairs))
        text = site_snippet.read_text()
        include = 'include ' + str(snippet) + ';'
        glob_include = 'include ' + str(snippets / ('scholay-moved-' + site_id + '*.conf')) + ';'
        if include not in text and glob_include not in text:
            site_snippet.write_text(text.rstrip('\n') + '\n' + include + '\n')
        run(['nginx', '-t'], check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        run(['systemctl', 'reload', 'nginx'], check=True)
    except BaseException:
        for path, data in prior.items():
            if data is None:
                path.unlink(missing_ok=True)
            else:
                path.write_bytes(data)
        raise
    return {'siteId': site_id, 'redirects': len(pairs), 'snippet': str(snippet), 'backup': str(backup)}


if __name__ == '__main__':
    if len(sys.argv) != 2:
        sys.exit('Usage: configure-moved-redirects.py <siteId>')
    print(json.dumps(install(sys.argv[1])))
