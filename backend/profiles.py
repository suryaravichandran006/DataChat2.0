"""Bounded database-side summaries, never model samples or exact totals."""

import sqlalchemy as sa

from .connections import require


def scoped_root(policy, root):
    filters = policy.get("rowScope", {})
    require(set(filters) <= set(policy["tables"][policy["root"]]))
    if not filters:
        return root
    terms = []
    for key, values in filters.items():
        require(values)
        terms.append(root.c[key].in_(values))
    return sa.select(root).where(*terms).subquery("dc_scope")


def profile(conn, policy, graph):
    n = policy.get("profileRows", 0)
    if not n or policy.get("minimumGroup", 1) > 1:
        return
    require(0 < n <= 10000)
    table = policy["root"]
    root = scoped_root(
        policy,
        sa.table(
            table,
            *(sa.column(k) for k in policy["tables"][table]),
            schema=policy.get("schema"),
        ),
    )
    fields = [x for x in graph["fields"] if x["name"].split(".")[0] == table][:48]
    sample = (
        sa.select(*(root.c[x["name"].split(".")[1]] for x in fields))
        .limit(n)
        .subquery()
    )
    expr = [sa.func.count()]
    for x in fields:
        col = sample.c[x["name"].split(".")[1]]
        expr.extend([sa.func.count(col), sa.func.count(sa.distinct(col))])
        if x["type"] in ("date", "number"):
            expr.extend([sa.func.min(col), sa.func.max(col)])
    row = iter(conn.execute(sa.select(*expr).select_from(sample)).one())
    size = next(row)
    for x in fields:
        observed, distinct = next(row), next(row)
        sample_stats = {
            "method": "bounded prefix",
            "records": size,
            "missing": size - observed,
            "distinct": distinct,
        }
        if x["type"] in ("date", "number"):
            lo, hi = next(row), next(row)
            if observed:
                sample_stats.update(min=str(lo), max=str(hi))
        x["profile"] = sample_stats
