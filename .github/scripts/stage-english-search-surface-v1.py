"""Stage the verified English bundle and append its URLs to the Pages sitemap."""

import argparse
import shutil
from hashlib import sha256
from html import escape
from pathlib import Path
from tempfile import TemporaryDirectory
from public_analytics_v1 import add_analytics

# Original seven profiles imported from strain-atlas-core@4d9e953411df6abf400899dfecdb83afbd0001d7.
# Batch two reuses primary visuals from the published asset tree.
# No runtime credentials, network access, or shared generator.
expected = {
    'cultivars/ak-47/index.html': 'ade007d7a32ca6be4361967595615325452e456502ac5ac579e4d20a9cdd7d19',
    'cultivars/do-si-dos/index.html': 'ab5b2102113f926e4522c5e5822f9c4561c6de0fda26fba46adf0f6b4e46c12d',
    'cultivars/green-poison/index.html': '51ac6d7d96786a7fa32804c988b744305683273ad5ea57836ef4349549d4ae14',
    'cultivars/jack-herer/index.html': 'dca041c5c05e88d3bd3044374126134623b7060c975990f145a820213ec49ffa',
    'cultivars/northern-lights/index.html': '410c0ac2cc546efacc603a9e156191705f1740dadcb22f6e8ced0fe04818d2a3',
    'cultivars/panama-x-bangi-haze/index.html': 'd6833db3ce3d29b1ac3ba9219bb5a09a847fcfe82bbeef44ea9a79500b59e019',
    'cultivars/super-lemon-haze/index.html': '795e8e9a88f6a56c7c5db6b7036e8d2038f5aac514e3014c29689da6ad44958b',
    'cultivars/white-widow/index.html': 'd776142b63ce57842cbdaae25dace19dcf7c2550b6468b034566eace594c3861',
    'cultivars/og-kush/index.html': 'ba02768a6db39bfb45ec43e0904c7780dbbc56978d43ac15374f581277678e6e',
    'cultivars/amnesia-haze/index.html': '3271fd58c9add51221431ae0d3303ac8e0823483a4d451d0f58dda57dcc7d278',
    'cultivars/blueberry/index.html': 'df8bcf8c41f6947c494594e7fd748d8a77296cf4efaf8d9aaaeec5c475e6c534',
    'cultivars/super-silver-haze/index.html': 'e4e7977d6473f9154cb76e739160e949b617928737259d0720029ac67c107d0d',
    'cultivars/sour-diesel/index.html': 'f53f380c34b96af187dd09594a8fcb99fddac5bc3bcab44150c472bb10b8bb47',
    'cultivars/durban-poison/index.html': 'd9f2a7ae602585f0c1d76a8133f9aefa9dce026e061b151d122ba219981b2b61',
    'images/ak-47.webp': 'efb741d4fc462aefa277851b529a39c447c8f6608a7acc7676ae12580d47eab5',
    'images/do-si-dos.webp': '5723f370e9483a904177d8abeca8db7589a69ea360cef4e2a68ee81f825079e3',
    'images/green-poison.webp': 'b6ddda98a24a9b30b97c7a3dbdc4bbfc2aebe708fb25d3fa56807359d8c1e6d9',
    'images/jack-herer.webp': '1c03ade1ccf1732344573d500c94bf23ca9f17d96b7329f88fb24465e886bfe2',
    'images/northern-lights.webp': '8ec6ea7dee8e28d7427387c6b5eb12bc22067783d2cfaa8c63fbdbd98644f824',
    'images/panama-x-bangi-haze.webp': '80bfbd5f0863f629a3b6fbcd66916095fef10b8f6d158d1e8d6feec50bf08d6e',
    'images/super-lemon-haze.webp': 'f90188aecdd9b5c49304ede9be607fc75eac452624d878b1ce66531e18e5edbd',
    'index.html': '3a7594d654fd825a4bf03bbf386ab4ff959f199a29f92f4cdd7a7a75fd613341',
}
SITE_ROOT = 'https://cannabis-strain-wisdom.github.io/strain-atlas/'
ROBOTS_ORIGINAL = b'<meta name="robots" content="noindex,nofollow,noarchive">'
ROBOTS_INDEXABLE = b'<meta name="robots" content="noarchive">'

DESCRIPTIONS = {
    'index.html': (
        'Explore fourteen English cannabis cultivar profiles, with sources for individual claims '
        'and clear labels for what the evidence does not confirm.'
    ),
    'cultivars/ak-47/index.html': (
        'Read the Serious Seeds AK-47 profile: documented breeding-stock origins, '
        'combined taste and aroma notes, and what is not known about its direct parents.'
    ),
    'cultivars/do-si-dos/index.html': (
        'Trace Do-Si-Dos to Archive Seed Bank’s OGKB × Face Off OG BX1 cross, '
        'with a separately attributed aroma description.'
    ),
    'cultivars/green-poison/index.html': (
        'Explore Sweet Seeds’ original Green Poison (SWS14), its documented sweet aroma '
        'with a Skunk background, and what the sources leave unconfirmed.'
    ),
    'cultivars/jack-herer/index.html': (
        'Read the profile of Sensi Seeds’ Jack Herer Regular, including its hybrid classification '
        'and sharp, savoury and earthy aroma.'
    ),
    'cultivars/northern-lights/index.html': (
        'Explore Sensi Seeds’ Northern Lights Regular, from its Afghani × Thai background '
        'to its musky, sweet and earthy aroma with a hint of honey.'
    ),
    'cultivars/panama-x-bangi-haze/index.html': (
        'Trace Panama x Bangi Haze to ACE Seeds’ Panama Goddess × Bangi Haze cross '
        'and read the breeder’s combined bouquet description.'
    ),
    'cultivars/super-lemon-haze/index.html': (
        'Read about Green House Seed Co.’s feminised Super Lemon Haze, '
        'the Lemon Skunk × Super Silver Haze cross, and why aroma remains unconfirmed.'
    ),
    'cultivars/white-widow/index.html': (
        'White Widow’s Brazilian × South Indian lineage, competing accounts of its creator, and the aroma described by High Times.'
    ),
    'cultivars/og-kush/index.html': (
        'Trace the documented Florida-to-Los Angeles history of OG Kush, its disputed parentage, and the aroma notes in Josh D’s accounts.'
    ),
    'cultivars/amnesia-haze/index.html': (
        'Read Soma’s account of Amnesia Haze ancestry and its published ratio, with the exact crossing sequence and aroma marked as unconfirmed.'
    ),
    'cultivars/blueberry/index.html': (
        'Explore DJ Short’s historical Blueberry, the alternative Thai parent routes in his breeding account, and the recorded fresh-blueberry aroma.'
    ),
    'cultivars/super-silver-haze/index.html': (
        'Explore Green House Seed Company’s Super Silver Haze, its Skunk × Northern Lights × Haze lineage, and its recorded Cannabis Cup results.'
    ),
    'cultivars/sour-diesel/index.html': (
        'Read the lineage and sour, earthy and diesel aroma of the current Barney’s Farm Sour Diesel line alongside the unresolved historical origin.'
    ),
    'cultivars/durban-poison/index.html': (
        'Read the Dutch Passion Durban Poison profile, including its South African background and the undisclosed indica parent in the breeder’s lineage.'
    ),
}


def search_metadata(name, route):
    ja = SITE_ROOT + route
    en = SITE_ROOT + 'en/' + route
    links = [('ja', ja), ('en', en), ('x-default', ja)]
    tags = [
        f'<meta name="description" content="{escape(DESCRIPTIONS[name], quote=True)}">',
        f'<link rel="canonical" href="{escape(en, quote=True)}">',
        *(f'<link rel="alternate" hreflang="{language}" href="{escape(url, quote=True)}">'
          for language, url in links),
    ]
    return ''.join(tags).encode('utf-8')


def stage(source, output):
    destination = output / 'en'
    sitemap = output / 'sitemap.xml'
    if source.is_symlink() or not source.is_dir():
        raise ValueError('missing or invalid en/ directory')
    if destination.exists() or destination.is_symlink():
        raise ValueError('en/ already exists in the Japanese artifact')

    allowed_dirs = {p for name in expected for p in Path(name).parents if p != Path('.')}
    found = set()
    for item in source.rglob('*'):
        rel = item.relative_to(source)
        if item.is_symlink():
            raise ValueError('symbolic link in en/ bundle')
        if item.is_dir() and rel in allowed_dirs:
            continue
        if not item.is_file() or rel.as_posix() not in expected:
            raise ValueError('unexpected path in en/ bundle')
        found.add(rel.as_posix())
    if found != expected.keys():
        raise ValueError('missing file in en/ bundle')

    with TemporaryDirectory(dir=output) as temporary:
        temporary = Path(temporary)
        staging = temporary / 'en'
        pages = []
        for name, digest in expected.items():
            data = (source / name).read_bytes()
            if sha256(data).hexdigest() != digest:
                raise ValueError(f'checksum mismatch: {name}')
            if name.endswith('/index.html') or name == 'index.html':
                head, closing, rest = data.partition(b'</head>')
                if not closing or head.count(ROBOTS_ORIGINAL) != 1 or name not in DESCRIPTIONS:
                    raise ValueError(f'unexpected English metadata input: {name}')
                route = name.removesuffix('index.html')
                head = head.replace(ROBOTS_ORIGINAL, ROBOTS_INDEXABLE + search_metadata(name, route), 1)
                preview = b'<span class="flag">Private English preview</span>'
                if rest.count(preview) != 1:
                    raise ValueError(f'unexpected English header: {name}')
                if not (output / name).is_file():
                    raise ValueError(f'missing Japanese return destination: {name}')
                back = '../' * len(Path(name).parts) + route
                edition = ('<span class="flag">English edition · <a lang="ja" href="' +
                           escape(back, quote=True) + '">日本語版</a></span>').encode('utf-8')
                data = add_analytics(head + closing + rest.replace(preview, edition, 1))
                pages.append(SITE_ROOT + 'en/' + route)
            target = staging / name
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(data)

        if len(set(pages)) != 15:
            raise ValueError('expected exactly fifteen English page URLs')
        existing = sitemap.read_bytes()
        closing = b'</urlset>\n'
        if not existing.endswith(closing) or existing.count(closing) != 1:
            raise ValueError('unexpected Japanese sitemap format')
        if (SITE_ROOT + 'en/').encode() in existing:
            raise ValueError('English URLs already present in sitemap')
        additions = ''.join(f'  <url><loc>{url}</loc></url>\n' for url in sorted(pages)).encode()
        staged_sitemap = temporary / 'sitemap.xml'
        staged_sitemap.write_bytes(existing[:-len(closing)] + additions + closing)

        staging.rename(destination)
        try:
            staged_sitemap.replace(sitemap)
        except OSError:
            shutil.rmtree(destination)
            raise


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--out', required=True, type=Path)
    parser.add_argument('--source', default=Path('en'), type=Path)
    args = parser.parse_args()
    try:
        stage(args.source, args.out)
    except (OSError, ValueError) as error:
        # Optional bundle: a failed stage leaves the Japanese artifact alone.
        print(f'::warning::English bundle omitted: {error}')
    else:
        print('English bundle staged: 15 indexable pages and 7 pinned images')
