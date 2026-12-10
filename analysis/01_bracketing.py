#!/usr/bin/env python3
"""E1 — How often does one shopper buy the same Amazon clothing item in two or more colours, and do those
shoppers talk about returning one?

Input : Ni, Li & McAuley (EMNLP 2019) Amazon Review Data (2018), category Clothing_Shoes_and_Jewelry
        https://mcauleylab.ucsd.edu/public_datasets/data/amazon_v2/categoryFiles/Clothing_Shoes_and_Jewelry.json.gz
        (3.48 GB gzip, streamed from stdin — nothing raw is written to disk; reviewer ids are hashed in memory only).
Usage : curl -s <url> | gzip -dc | python3 01_bracketing.py results/bracketing.json

Definitions (fixed before the run):
- a review counts when verified == true and style has a 「Color:」 value;
- group = (reviewer, asin). Amazon shows one review page per parent listing, so two reviews from one reviewer on
  one asin with different 「Color:」 values = that reviewer bought (at least) two colours of the same item;
- colour multi-buy   = group with >= 2 distinct colours;
- size multi-buy     = group with 1 colour and >= 2 distinct sizes (the case KeepOne does NOT address);
- same-order proxy   = the group's reviews are <= 3 days apart (reviewTime is day resolution);
- return mention     = /\\breturn(ed|ing|s)?\\b/i in summary or text.
Every group count is a lower bound: most buyers never review, and a shopper who sent one colour back rarely
reviews it.
"""
import sys, json, re, zlib, collections
import numpy as np

RET = re.compile(r'\breturn(ed|ing|s)?\b', re.I)
CH = 2_000_000


def h64(s):
    return (zlib.crc32(s.encode()) << 32) | zlib.adler32(s.encode()[::-1])


def h32(s):
    return zlib.crc32(s.strip().lower().encode())


def main(out):
    bufs = {k: [] for k in ('key', 'col', 'siz', 'day', 'ret')}
    cur = {k: [] for k in bufs}
    n_lines = n_verified_color = n_color = 0
    for line in sys.stdin:
        n_lines += 1
        try:
            d = json.loads(line)
        except ValueError:
            continue
        st = d.get('style') or {}
        col = st.get('Color:')
        if col is None:
            continue
        n_color += 1
        if not d.get('verified'):
            continue
        n_verified_color += 1
        cur['key'].append(h64(d.get('reviewerID', '') + '|' + d.get('asin', '')))
        cur['col'].append(h32(col))
        cur['siz'].append(h32(st.get('Size:', '')))
        cur['day'].append(int(d.get('unixReviewTime', 0)) // 86400)
        cur['ret'].append(1 if RET.search((d.get('summary') or '') + ' ' + (d.get('reviewText') or '')) else 0)
        if len(cur['key']) >= CH:
            for k, dt in (('key', np.uint64), ('col', np.uint32), ('siz', np.uint32), ('day', np.int32), ('ret', np.uint8)):
                bufs[k].append(np.array(cur[k], dtype=dt)); cur[k] = []
            print(f'.. {n_lines:,} lines, {n_verified_color:,} kept', file=sys.stderr, flush=True)
    for k, dt in (('key', np.uint64), ('col', np.uint32), ('siz', np.uint32), ('day', np.int32), ('ret', np.uint8)):
        if cur[k]:
            bufs[k].append(np.array(cur[k], dtype=dt))
    A = {k: np.concatenate(v) for k, v in bufs.items()}
    o = np.argsort(A['key'], kind='stable')
    A = {k: v[o] for k, v in A.items()}
    key = A['key']
    starts = np.flatnonzero(np.r_[True, key[1:] != key[:-1]])
    ends = np.r_[starts[1:], len(key)]
    sizes = ends - starts

    cnt = collections.Counter()
    ret = collections.Counter()
    ncol_hist = collections.Counter()
    rv_n = collections.Counter(); rv_r = collections.Counter()
    for s, e in zip(starts[sizes >= 2], ends[sizes >= 2]):
        cols = set(A['col'][s:e].tolist()); sizs = set(A['siz'][s:e].tolist())
        span = int(A['day'][s:e].max() - A['day'][s:e].min())
        anyret = int(A['ret'][s:e].max())
        if len(cols) >= 2:
            kind = 'colour_multi'
            ncol_hist[min(len(cols), 5)] += 1
        elif len(sizs) >= 2:
            kind = 'size_multi'
        else:
            kind = 'repeat_same_variant'
        cnt[kind] += 1; ret[kind] += anyret
        rv_n[kind] += e - s; rv_r[kind] += int(A['ret'][s:e].sum())
        if span <= 3:
            cnt[kind + '_same_order'] += 1; ret[kind + '_same_order'] += anyret
    single = sizes == 1
    single_ret = int(A['ret'][starts[single]].sum())
    res = {
        'source': 'Amazon Review Data (2018), Clothing_Shoes_and_Jewelry — Ni, Li & McAuley, EMNLP 2019',
        'lines_read': n_lines,
        'reviews_with_colour': n_color,
        'verified_reviews_with_colour': n_verified_color,
        'reviewer_item_groups': int(len(starts)),
        'single_review_groups': int(single.sum()),
        'single_review_return_mention': single_ret,
        'groups': {k: cnt[k] for k in sorted(cnt)},
        'groups_with_return_mention': {k: ret[k] for k in sorted(ret)},
        'colour_multi_by_n_colours': {str(k): v for k, v in sorted(ncol_hist.items())},
    }
    for k in list(cnt):
        res.setdefault('return_mention_rate', {})[k] = round(ret[k] / cnt[k], 4) if cnt[k] else None
    res['return_mention_rate']['single_review'] = round(single_ret / max(1, int(single.sum())), 4)
    res['per_review_return_mention_rate'] = {k: round(rv_r[k] / rv_n[k], 4) for k in rv_n}
    res['per_review_return_mention_rate']['single_review'] = res['return_mention_rate']['single_review']
    json.dump(res, open(out, 'w'), indent=2)
    print(json.dumps(res, indent=2))


if __name__ == '__main__':
    main(sys.argv[1])
