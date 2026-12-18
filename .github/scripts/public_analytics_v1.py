"""Apply the existing homepage analytics tag once per staged page."""
import re
from pathlib import Path

SCRIPT = re.compile(rb'<script\b[^>]*\bsrc="https://cloud\.umami\.is/script\.js"[^>]*></script>')


def add_analytics(page):
    tags = SCRIPT.findall(Path('index.html').read_bytes())
    head, closing, body = page.partition(b'</head>')
    if len(tags) != 1 or b'data-do-not-track="true"' not in tags[0] or not closing:
        raise ValueError('unexpected Umami/head markup')
    if SCRIPT.search(page):
        raise ValueError('duplicate or conflicting Umami tag')
    return head + tags[0] + b'\n' + closing + body
