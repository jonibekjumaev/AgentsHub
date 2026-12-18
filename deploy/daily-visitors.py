#!/usr/bin/env python3
"""D-73: yesterday's visitors (Tashkent day) from nginx's access log, as one Telegram message to the owner.

Run by aihubs-visitors.timer every morning (docs/DEPLOY.md §6). Reads /var/log/nginx/access.log* (the default
`combined` format), so the site and the API need no code for it. Counts page views (HTML pages and Next.js
client-side page loads, /_next/data/...json), unique visitors (address + browser), the top pages and where visitors
came from. Bots and link previews are left out. The bot token and chat id come from deploy/api.env
(ALERT_TELEGRAM_BOT_TOKEN, ALERT_TELEGRAM_CHAT_ID); the token is never printed.

Usage: python3 daily-visitors.py [--day YYYY-MM-DD] [--dry-run]
"""
import argparse
import glob
import gzip
import json
import re
import sys
import urllib.parse
import urllib.request
from collections import Counter
from datetime import datetime, timedelta, timezone
from pathlib import Path

TASHKENT = timezone(timedelta(hours=5))
LOG_GLOB = '/var/log/nginx/access.log*'
API_ENV = Path(__file__).resolve().parent / 'api.env'

LINE = re.compile(
    r'^(?P<ip>\S+) \S+ \S+ \[(?P<time>[^\]]+)\] "(?P<method>[A-Z]+) (?P<path>\S+)[^"]*" '
    r'(?P<status>\d{3}) \S+ "(?P<referer>[^"]*)" "(?P<agent>[^"]*)"'
)
BOT = re.compile(
    r'bot|crawl|spider|slurp|preview|facebookexternalhit|curl|wget|python|go-http|httpclient|headless|lighthouse'
    r'|monitor|uptime|scan|okhttp|axios|node-fetch|java/',
    re.I,
)
NEXT_DATA = re.compile(r'^/_next/data/[^/]+(?P<page>/.*)\.json$')
NOT_PAGES = ('/_next/', '/graphql', '/uploads/', '/assistant/', '/client-errors', '/locales/', '/api/', '/socket')
ASSET = re.compile(r'\.(js|css|map|png|jpe?g|gif|svg|ico|webp|avif|json|txt|xml|woff2?|ttf|mp3|webmanifest)$', re.I)
LOCALES = ('/en', '/ko', '/uz')


def page_of(path):
    """The page a request shows, '' for anything else (assets, API, files)."""
    path = urllib.parse.unquote(path.split('?')[0].split('#')[0])
    data = NEXT_DATA.match(path)
    if data:
        path = data.group('page')
        if path.endswith('/index'):
            path = path[: -len('/index')] or '/'
    elif path.startswith(NOT_PAGES) or ASSET.search(path):
        return ''
    for locale in LOCALES:  # /uz/agents and /agents are the same page
        if path == locale or path.startswith(locale + '/'):
            path = path[len(locale):] or '/'
    return path.rstrip('/') or '/'


def source_of(referer, agent):
    host = urllib.parse.urlparse(referer).hostname or ''
    if 'telegram' in agent.lower() or host in ('t.me', 'telegram.me', 'web.telegram.org'):
        return 'Telegram'
    if 'google.' in host:
        return 'Google'
    if host in ('instagram.com', 'www.instagram.com', 'l.instagram.com') or 'instagram' in agent.lower():
        return 'Instagram'
    if not host or host.endswith('aihubs.uz'):
        return "To'g'ridan"
    return host


def read_lines(pattern):
    for name in sorted(glob.glob(pattern)):
        opener = gzip.open if name.endswith('.gz') else open
        try:
            with opener(name, 'rt', encoding='utf-8', errors='replace') as handle:
                yield from handle
        except OSError as err:
            print(f'skipped {name}: {err}', file=sys.stderr)


def report(day, lines):
    views, visitors, pages, sources = 0, set(), Counter(), Counter()
    for line in lines:
        match = LINE.match(line)
        if not match or match['method'] != 'GET' or match['status'] not in ('200', '304'):
            continue
        if BOT.search(match['agent']):
            continue
        at = datetime.strptime(match['time'], '%d/%b/%Y:%H:%M:%S %z').astimezone(TASHKENT)
        if at.strftime('%Y-%m-%d') != day:
            continue
        page = page_of(match['path'])
        if not page:
            continue
        views += 1
        pages[page] += 1
        visitor = (match['ip'], match['agent'])
        if visitor not in visitors:
            visitors.add(visitor)
            sources[source_of(match['referer'], match['agent'])] += 1
    return views, len(visitors), pages, sources


def message(day, views, visitors, pages, sources):
    lines = [f'📊 AiHubs, {day}: {visitors} tashrifchi, {views} sahifa ko\'rildi']
    if pages:
        lines.append('Top: ' + ', '.join(f'{page} ({count})' for page, count in pages.most_common(5)))
    if visitors:
        lines.append(
            'Manba: '
            + ', '.join(f'{name} {round(count * 100 / visitors)}%' for name, count in sources.most_common(4))
        )
    return '\n'.join(lines)


def env_value(text, key):
    for line in text.splitlines():
        name, _, value = line.partition('=')
        if name.strip() == key:
            return value.strip().strip('"').strip("'")
    return ''


def send(text):
    env = API_ENV.read_text(encoding='utf-8') if API_ENV.exists() else ''
    token, chat = env_value(env, 'ALERT_TELEGRAM_BOT_TOKEN'), env_value(env, 'ALERT_TELEGRAM_CHAT_ID')
    if not token or not chat:
        print('ALERT_TELEGRAM_BOT_TOKEN or ALERT_TELEGRAM_CHAT_ID missing in deploy/api.env: nothing sent')
        return 1
    body = json.dumps({'chat_id': chat, 'text': text, 'disable_web_page_preview': True}).encode()
    request = urllib.request.Request(
        f'https://api.telegram.org/bot{token}/sendMessage', data=body, headers={'Content-Type': 'application/json'}
    )
    try:
        with urllib.request.urlopen(request, timeout=20) as response:
            print('sent' if response.status == 200 else f'Telegram answered {response.status}')
            return 0 if response.status == 200 else 1
    except Exception as err:  # never print the URL: it holds the token
        print(f'not sent: {type(err).__name__}')
        return 1


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--day', help='YYYY-MM-DD in Tashkent; default yesterday')
    parser.add_argument('--dry-run', action='store_true', help='print the message, send nothing')
    parser.add_argument('--log', default=LOG_GLOB, help=argparse.SUPPRESS)
    args = parser.parse_args()
    day = args.day or (datetime.now(TASHKENT) - timedelta(days=1)).strftime('%Y-%m-%d')
    text = message(day, *report(day, read_lines(args.log)))
    print(text)
    return 0 if args.dry_run else send(text)


if __name__ == '__main__':
    sys.exit(main())
