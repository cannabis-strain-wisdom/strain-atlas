"""Stage public news pages and append their URLs to the generated sitemap."""

import argparse
from pathlib import Path
import re
import shutil
import xml.etree.ElementTree as ET
from public_analytics_v1 import add_analytics

SITE_ROOT = 'https://cannabis-strain-wisdom.github.io/strain-atlas/'
SLUG = re.compile(r'[a-z0-9]+(?:-[a-z0-9]+)*', re.ASCII)

NEWS_IMAGES = (
    ('ak-47-lineage-2026', 'ak47.webp'),
    ('hemp-definition-2026', 'section781.webp'),
    ('high-times-sensi-seeds', 'high-times-sensi.webp'),
    ('leafly-strain-of-the-year-2026', 'leafly-candidates.webp'),
    ('mjbowl-2026', 'mjbowl.webp'),
    ('skunk-cheese-lineage-2026', 'skunk-cheese.webp'),
    ('smashburger', 'smashburger.webp'),
    ('super-silver-haze-lineage-2026', 'super-silver-haze.webp'),
    ('toad-venom', 'toad-venom.webp'),
)


def stage(source, output):
    index = source / 'index.html'
    if source.is_symlink() or not source.is_dir() or index.is_symlink() or not index.is_file():
        raise ValueError('missing or invalid news index')

    pages = {'news/': index}
    for directory in sorted(source.iterdir()):
        article = directory / 'index.html'
        if (SLUG.fullmatch(directory.name) and not directory.is_symlink()
                and directory.is_dir() and not article.is_symlink() and article.is_file()):
            pages[f'news/{directory.name}/'] = article

    sitemap = output / 'sitemap.xml'
    original = sitemap.read_bytes()
    closing = b'</urlset>\n'
    if not original.endswith(closing) or original.count(closing) != 1:
        raise ValueError('unexpected sitemap format')
    existing = [loc.text for loc in ET.fromstring(original).findall('.//{*}loc')]
    urls = [SITE_ROOT + route for route in pages]
    if len(set(existing)) != len(existing) or set(existing).intersection(urls):
        raise ValueError('duplicate sitemap URL')

    staged_news = output / 'news'
    staged_news.mkdir()
    for route, source_page in pages.items():
        destination = output / route / 'index.html'
        destination.parent.mkdir(exist_ok=True)
        destination.write_bytes(add_analytics(source_page.read_bytes()))

    for slug, filename in NEWS_IMAGES:
        image = source / slug / filename
        if f'news/{slug}/' in pages and (image.exists() or image.is_symlink()):
            if image.is_symlink() or not image.is_file():
                raise ValueError(f'invalid news image: {slug}/{filename}')
            shutil.copyfile(image, staged_news / slug / filename)

    additions = ''.join(f'  <url><loc>{url}</loc></url>\n' for url in urls).encode()
    sitemap.write_bytes(original[:-len(closing)] + additions + closing)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--out', required=True, type=Path)
    args = parser.parse_args()
    stage(Path('news'), args.out)
