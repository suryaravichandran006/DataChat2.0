"""Candidate relationships and entity resolution within approved row scopes."""

import re
import unicodedata
from difflib import SequenceMatcher

import sqlalchemy as sa

from .connections import require
from .profiles import scoped_root


def table_for(policy, table):
    t = sa.table(
        table,
        *(sa.column(n) for n in policy["tables"][table]),
        schema=policy.get("schema"),
    )
    return scoped_root(policy, t) if table == policy["root"] else t


def infer(conn, policy, graph):
    budget = policy.get("inferSamples", 0)
    if not budget or policy.get("minimumGroup", 1) > 1:
        return []
    require(1 <= budget <= 1000)
    child = policy["root"]
    root = table_for(policy, child)
    types = {f["name"]: f["type"] for f in graph["fields"]}

    def norm(x):
        return re.sub(r"[^a-z0-9]", "", x.lower()).rstrip("s")

    candidates = []
    trials = 0
    for parent, keys in graph["keys"].items():
        if parent == child:
            continue
        for columns in keys:
            if len(columns) != 1:
                continue
            right = columns[0]
            for left in policy["tables"][child]:
                if norm(left) not in {
                    norm(right),
                    norm(parent) + norm(right),
                    norm(parent) + "id",
                    norm(parent),
                }:
                    continue
                if types[f"{child}.{left}"] != types[f"{parent}.{right}"]:
                    continue
                edge = {
                    "child": child,
                    "parent": parent,
                    "left": [left],
                    "right": [right],
                }
                if edge in graph["edges"]:
                    continue
                if trials >= 12:
                    return candidates
                trials += 1
                col = root.c[left]
                sample = (
                    sa.select(col.label("v"))
                    .where(col.is_not(None))
                    .limit(budget)
                    .subquery()
                )
                lookup = table_for(policy, parent)
                key = lookup.c[right]
                n, unique, hits = conn.execute(
                    sa.select(
                        sa.func.count(),
                        sa.func.count(sa.distinct(sample.c.v)),
                        sa.func.count(key),
                    ).select_from(sample.outerjoin(lookup, sample.c.v == key))
                ).one()
                if unique >= 2 and hits:
                    candidates.append(
                        {
                            **edge,
                            "sample": n,
                            "matches": hits,
                            "distinct": unique,
                            "evidence": "compatible type, name, unique target and bounded overlap",
                        }
                    )
    return candidates


def canonical(s):
    return " ".join(unicodedata.normalize("NFKC", s).casefold().split())


def resolve(conn, policy, source, col, term):
    # Materially ambiguous fuzzy matches are never used to compute a result.
    threshold = policy.get("minimumGroup", 1)

    def choices(predicate, limit):
        stmt = (
            sa.select(col)
            .select_from(source)
            .where(predicate)
            .group_by(col)
            .having(sa.func.count() >= threshold)
            .limit(limit)
        )
        return [r for r in conn.scalars(stmt) if isinstance(r, str) and len(r) <= 128]

    exact = choices(col == term, 2)
    if len(exact) == 1:
        return exact[0], "exact"
    key = canonical(term)
    require(key, "entity")
    same = choices(sa.func.lower(sa.func.trim(col)) == key, 2)
    if len(same) == 1:
        return same[0], "normalized"
    require(not same and len(key) >= 3, "entity")
    possible = choices(col.is_not(None), 257)
    require(len(possible) < 257, "entity")
    scores = []
    for label in possible:
        v = canonical(label)
        abbr = "".join(x[0] for x in v.split())
        score = (
            1
            if key == v
            else 0.96
            if abbr == key or v.startswith(key)
            else SequenceMatcher(None, v, key).ratio()
        )
        scores.append((score, label))
    scores.sort(reverse=True)
    require(
        scores
        and scores[0][0] >= 0.80
        and (len(scores) == 1 or scores[0][0] - scores[1][0] >= 0.1),
        "entity",
    )
    return scores[0][1], "fuzzy"
