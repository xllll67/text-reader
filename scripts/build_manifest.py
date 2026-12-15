#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""扫描 books/ 目录，生成 books.json 书单。"""
import json
import re
import sys
import time
from html.parser import HTMLParser
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BOOKS = ROOT / 'books'
EXTS = {'.md', '.txt', '.html', '.htm'}


def read_text(path):
    raw = path.read_bytes()
    if raw.startswith(b'\xff\xfe') or raw.startswith(b'\xfe\xff'):
        return raw.decode('utf-16', errors='replace')
    if raw.startswith(b'\xef\xbb\xbf'):
        return raw.decode('utf-8-sig', errors='replace')
    try:
        return raw.decode('utf-8')
    except UnicodeDecodeError:
        try:
            return raw.decode('gb18030')
        except UnicodeDecodeError:
            return raw.decode('utf-8', errors='replace')


def parse_front_matter(text):
    m = re.match(r'^\ufeff?---\r?\n(.*?)\r?\n---\s*(?:\r?\n|$)', text, re.S)
    if not m:
        return {}, text
    meta = {}
    for line in m.group(1).splitlines():
        if ':' in line:
            k, v = line.split(':', 1)
            meta[k.strip().lower()] = v.strip().strip('"').strip("'")
    return meta, text[m.end():]


def parse_html_meta(text):
    m = re.match(r'^\s*<!--(.*?)-->', text, re.S)
    if not m:
        return {}
    meta = {}
    for line in m.group(1).splitlines():
        if ':' in line:
            k, v = line.split(':', 1)
            meta[k.strip().lower()] = v.strip()
    return meta


class TextExtractor(HTMLParser):
    def __init__(self):
        super().__init__()
        self.parts = []
        self.skip = 0

    def handle_starttag(self, tag, attrs):
        if tag in ('script', 'style'):
            self.skip += 1

    def handle_endtag(self, tag):
        if tag in ('script', 'style') and self.skip:
            self.skip -= 1

    def handle_data(self, data):
        if not self.skip:
            self.parts.append(data)


def html_title(text):
    m = re.search(r'<h1[^>]*>(.*?)</h1>', text, re.S | re.I)
    if not m:
        return None
    title = re.sub(r'<[^>]+>', '', m.group(1))
    return re.sub(r'\s+', ' ', title).strip() or None


def count_chars(text, ext):
    if ext in ('.html', '.htm'):
        parser = TextExtractor()
        parser.feed(text)
        text = ''.join(parser.parts)
    return len(re.sub(r'\s+', '', text))


def parse_order(meta):
    try:
        n = float(meta.get('order', '100'))
        return int(n) if n.is_integer() else n
    except (TypeError, ValueError):
        return 100


def main():
    items = []
    if BOOKS.exists():
        for path in sorted(BOOKS.rglob('*')):
            if not path.is_file() or path.suffix.lower() not in EXTS:
                continue
            rel_parts = path.relative_to(BOOKS).parts
            if any(part.startswith('.') for part in rel_parts):
                continue
            rel = path.relative_to(BOOKS).as_posix()
            raw = read_text(path)
            ext = path.suffix.lower()
            if ext in ('.html', '.htm'):
                meta = parse_html_meta(raw)
                kind = 'html'
                title = meta.get('title') or html_title(raw) or path.stem
            else:
                meta, _body = parse_front_matter(raw)
                kind = 'md' if ext == '.md' else 'txt'
                title = meta.get('title') or path.stem
            stat = path.stat()
            items.append({
                'id': rel,
                'title': title,
                'author': meta.get('author', ''),
                'type': kind,
                'file': 'books/' + rel,
                'size': stat.st_size,
                'chars': count_chars(raw, ext),
                'mtime': int(stat.st_mtime),
                'order': parse_order(meta),
            })
    items.sort(key=lambda b: (b['order'], b['title']))
    manifest = {
        'version': int(time.time()),
        'count': len(items),
        'books': items,
    }
    out = ROOT / 'books.json'
    out.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding='utf-8')
    print('books.json: {} book(s)'.format(len(items)))
    for b in items:
        print('  [{order}] {type} {title} ({chars} chars)'.format(
            order=int(b['order']), type=b['type'], title=b['title'], chars=b['chars']))


if __name__ == '__main__':
    main()
