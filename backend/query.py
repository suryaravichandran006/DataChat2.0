"""Compile typed operations only. No SQL text or expressions accepted from callers."""

import datetime
import operator
import re
from decimal import Decimal

import sqlalchemy as sa
import sqlglot
from sqlglot import exp

from .catalog import paths
from .connections import DIALECTS, require
from .profiles import scoped_root


def bucket(kind, x, grain):
    require(grain in ("day", "week", "month", "quarter", "year"))
    f = sa.func
    if kind == "sqlite":
        if grain == "quarter":
            return f.printf(
                "%04d-%02d-01",
                f.strftime("%Y", x),
                sa.cast(
                    (sa.cast(f.strftime("%m", x), sa.Integer) - 1).op("/")(3),
                    sa.Integer,
                )
                * 3
                + 1,
            )
        if grain == "week":
            return f.date(x, "-6 days", "weekday 1")
        return f.date(
            x,
            *(
                {"day": [], "month": ["start of month"], "year": ["start of year"]}[
                    grain
                ]
            ),
        )
    if kind in ("mysql", "mariadb"):
        if grain == "week":
            return f.subdate(f.date(x), f.weekday(x))
        if grain == "quarter":
            return f.concat(
                f.year(x), "-", f.lpad((f.quarter(x) - 1) * 3 + 1, 2, "0"), "-01"
            )
        return f.date_format(
            x, {"day": "%Y-%m-%d", "month": "%Y-%m-01", "year": "%Y-01-01"}[grain]
        )
    if kind == "oracle":
        return f.trunc(
            x,
            {"day": "DD", "week": "IW", "month": "MM", "quarter": "Q", "year": "YYYY"}[
                grain
            ],
        )
    if kind == "mssql":
        return sa.cast(
            f.datetrunc(sa.literal_column("iso_week" if grain == "week" else grain), x),
            sa.Date,
        )
    if kind == "bigquery":
        return f.date_trunc(
            f.date(x),
            sa.literal_column("WEEK(MONDAY)" if grain == "week" else grain.upper()),
        )
    return sa.cast(f.date_trunc(sa.literal_column("'" + grain + "'"), x), sa.Date)


def execute(conn, policy, graph, p):
    kind = policy["provider"]
    root = policy["root"]
    tables = {
        t: sa.table(t, *(sa.column(c) for c in cols), schema=policy.get("schema"))
        for t, cols in policy["tables"].items()
    }
    tables[root] = scoped_root(policy, tables[root])
    types = {x["name"]: x["type"] for x in graph["fields"]}
    used = {root}

    def field(name, typ=None):
        require(name in types and (not typ or types[name] == typ), "field")
        t, c = name.split(".")
        used.add(t)
        return tables[t].c[c]

    filters = []
    for item in p["filters"]:
        key, v = item["field"], item["value"]
        col = field(key)
        require(len(v) <= 128)
        if types[key] == "number":
            v = Decimal(v)
            require(v.is_finite() and abs(v.adjusted()) <= 308)
        if types[key] == "date":
            v = datetime.date.fromisoformat(v)
            col = sa.func.date(col) if kind == "sqlite" else sa.cast(col, sa.Date)
        filters.append(
            {
                "=": operator.eq,
                ">=": operator.ge,
                "<=": operator.le,
                ">": operator.gt,
                "<": operator.lt,
            }[item["operator"]](col, v)
        )
    f = sa.func
    agg = p["aggregation"]
    metric = p["metric"]
    if agg == "count":
        measure = valid = f.count()
    else:
        x = field(metric, None if agg == "distinct" else "number")
        valid = f.count(x)
        require(
            agg not in ("sum", "average", "median") or metric.split(".")[0] == root,
            "grain",
        )
        if agg in ("ratio", "weighted_mean"):
            require(
                metric.split(".")[0] == root
                and p["secondary"].split(".")[0] == root
                and metric != p["secondary"]
                and p["operation"] != "correlation",
                "grain",
            )
            w = field(p["secondary"], "number")
            paired = sa.and_(x.is_not(None), w.is_not(None))
            valid = f.count(sa.case((paired, 1)))
            weight = sa.case((paired, w))
            numerator = f.sum(sa.case((paired, x if agg == "ratio" else x * w)))
            if kind == "sqlite":
                numerator = sa.cast(numerator, sa.Float)
            measure = numerator / f.nullif(f.sum(weight), 0)
            if agg == "weighted_mean":
                measure = sa.case((f.min(weight) >= 0, measure))
        elif agg == "median":
            require(
                kind in ("postgresql", "duckdb", "snowflake", "oracle"), "unsupported"
            )
            measure = f.percentile_cont(0.5).within_group(x)
        elif agg == "distinct":
            measure = f.count(sa.distinct(x))
        else:
            measure = {
                "sum": f.sum,
                "minimum": f.min,
                "maximum": f.max,
                "average": f.avg,
            }[agg](x)
    op = p["operation"]
    if op == "correlation":
        require(
            kind not in ("sqlite", "mysql", "mariadb", "mssql")
            and agg != "count"
            and not p["dimension"]
            and metric != p["secondary"],
            "unsupported",
        )
        y = field(p["secondary"], "number")
        x = field(metric, "number")
        valid = f.count(sa.case((sa.and_(x.is_not(None), y.is_not(None)), 1)))
        measure = sa.case((valid >= 3, f.corr(x, y)))
    groups = []
    if p["dimension"]:
        label = field(p["dimension"])
        if p["grain"] != "none" and op != "contribution":
            label = bucket(kind, field(p["dimension"], "date"), p["grain"])
        groups.append(label)
    else:
        label = sa.literal("Total")
    if op == "contribution":
        require(agg in ("count", "sum") and groups and not p["limit"])
        groups.append(bucket(kind, field(p["secondary"], "date"), p["grain"]))
    if op in ("forecast", "growth"):
        require(
            groups
            and p["grain"] != "none"
            and p["order"] == "chronological"
            and not p["limit"]
        )
    joins = paths(graph, root, used)
    source = tables[root]
    for edge in joins:
        left, right = tables[edge["child"]], tables[edge["parent"]]
        source = source.outerjoin(
            right,
            sa.and_(
                *(
                    left.c[a] == right.c[b]
                    for a, b in zip(edge["left"], edge["right"], strict=True)
                )
            ),
        )
    columns = [
        label.label("label"),
        measure.label("value"),
        f.count().label("n"),
        valid.label("valid"),
    ]
    if len(groups) == 2:
        columns.append(groups[1].label("period"))
    query = sa.select(*columns).select_from(source).where(*filters).group_by(*groups)
    if len(groups) == 2:
        query = query.order_by("period", "label")
    elif groups:
        if p["order"] != "chronological":
            query = query.order_by(
                (sa.desc if p["order"] == "highest" else sa.asc)("value")
            )
        query = query.order_by("label")
    query = query.limit(1001)
    # Independent control excludes dimension joins when no dimension filter is needed.
    filtered = {i["field"].split(".")[0] for i in p["filters"]}
    control = tables[root] if filtered <= {root} else source
    check = (
        sa.select(
            f.count().label("n"),
            (
                measure
                if agg in ("sum", "count") and op != "correlation"
                else f.count()
            ).label("total"),
        )
        .select_from(control)
        .where(*filters)
    )

    def run(stmt):
        import copy

        dialect = copy.copy(conn.dialect)
        dialect.paramstyle = "named"
        dialect.positional = False
        rendered = str(
            stmt.compile(dialect=dialect, compile_kwargs={"render_postcompile": True})
        )
        parsed_sql = (
            re.sub(r"(?<!:):([a-zA-Z_]\w*)", r"$\1", rendered)
            if kind == "duckdb"
            else rendered
        )
        ast = sqlglot.parse(parsed_sql, read=DIALECTS[kind])
        require(len(ast) == 1 and isinstance(ast[0], exp.Select))
        require(all(t.name in tables for t in ast[0].find_all(exp.Table)))
        require(not any(ast[0].find_all(exp.DML, exp.DDL, exp.Into, exp.Command)))
        with conn.execute(stmt) as result:
            rows = [
                {k.lower(): str(v) if v is not None else None for k, v in r.items()}
                for r in result.mappings().fetchmany(1001)
            ]
        return rows, rendered

    rows, query_text = run(query)
    require(len(rows) <= 1000, "overflow")
    threshold = policy.get("minimumGroup", 1)
    require(
        all(
            (threshold == 1 or int(r["n"]) >= threshold)
            and (threshold == 1 or int(r["valid"]) >= threshold)
            for r in rows
        ),
        "suppressed",
    )
    total = run(check)[0][0]
    require(sum(int(x["n"]) for x in rows) == int(total["n"]), "fanout")
    return {"rows": rows, "total": total, "query": query_text, "joins": joins}
