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
from .knowledge import resolve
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


def duplicate_key(table, names):
    # An uncorrelated scalar guard shares the statement snapshot with the join.
    columns = [table.c[name] for name in names]
    return (
        sa.select(sa.literal(1))
        .select_from(table)
        .where(*(c.is_not(None) for c in columns))
        .group_by(*columns)
        .having(sa.func.count() > 1)
        .limit(1)
        .correlate(None)
        .scalar_subquery()
    )


UNSAFE_FUNCTIONS = {
    "pg_read_file",
    "pg_read_binary_file",
    "pg_ls_dir",
    "lo_import",
    "lo_export",
    "dblink",
    "dblink_exec",
    "pg_sleep",
    "read_csv",
    "read_csv_auto",
    "read_parquet",
    "read_json",
    "read_json_auto",
    "http_get",
    "http_post",
    "xp_cmdshell",
    "openrowset",
    "opendatasource",
    "external_query",
    "load_file",
    "attach",
    "copy",
    "query_to_xml",
}


def validated_sql(stmt, driver, kind, tables, schema=None):
    import copy

    dialect = copy.copy(driver)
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
    allowed_tables = set(tables)
    for t in ast[0].find_all(exp.Table):
        require(t.name in allowed_tables)
        require(not t.catalog)
        if t.db and schema:
            require(t.db == schema)
        elif t.db:
            raise ValueError("policy")
    require(not any(ast[0].find_all(exp.DML, exp.DDL, exp.Into, exp.Command)))
    for fn in ast[0].find_all(exp.Anonymous, exp.Func):
        name = (getattr(fn, "name", "") or fn.sql_name() or "").lower()
        if name in UNSAFE_FUNCTIONS:
            raise ValueError("policy")
    return rendered


def _build_filters(
    policy, graph, tables, kind, raw_filters, used, conn=None, source=None
):
    types = {x["name"]: x["type"] for x in graph["fields"]}
    filters = []
    pending = []
    for item in raw_filters:
        key = item["field"]
        op = item["operator"]
        require(key in types, "field")
        t, c = key.split(".")
        used.add(t)
        col = tables[t].c[c]
        if op == "is_null":
            filters.append(col.is_(None))
            continue
        if op == "is_not_null":
            filters.append(col.is_not(None))
            continue
        if op in ("in", "not_in"):
            raw_vals = item.get("values") or []
            require(1 <= len(raw_vals) <= 500)
            converted = []
            for rv in raw_vals:
                require(len(str(rv)) <= 128)
                if types[key] == "number":
                    dv = Decimal(str(rv))
                    require(dv.is_finite() and abs(dv.adjusted()) <= 308)
                    converted.append(dv)
                elif types[key] == "date":
                    converted.append(datetime.date.fromisoformat(str(rv)))
                else:
                    converted.append(str(rv))
            if types[key] == "date":
                col = sa.func.date(col) if kind == "sqlite" else sa.cast(col, sa.Date)
            filters.append(col.in_(converted) if op == "in" else col.not_in(converted))
            continue
        v = item["value"]
        require(len(v) <= 128)
        if types[key] == "number":
            v = Decimal(v)
            require(v.is_finite() and abs(v.adjusted()) <= 308)
        if types[key] == "date":
            v = datetime.date.fromisoformat(v)
            col = sa.func.date(col) if kind == "sqlite" else sa.cast(col, sa.Date)
        if key in policy.get("entityFields", []) and types[key] == "text" and op == "=":
            pending.append((key, col, v))
            continue
        filters.append(
            {
                "=": operator.eq,
                "!=": operator.ne,
                ">=": operator.ge,
                "<=": operator.le,
                ">": operator.gt,
                "<": operator.lt,
            }[op](col, v)
        )
    return filters, pending


def execute_v2(conn, policy, graph, spec):
    """Execute composable read-only relational queries with full guardrails."""
    kind = policy["provider"]
    root = policy["root"]
    schema = policy.get("schema")
    tables = {
        t: sa.table(t, *(sa.column(c) for c in cols), schema=schema)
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

    filters, pending = _build_filters(
        policy, graph, tables, kind, spec.get("filters", []), used
    )
    mode = spec["mode"]
    f = sa.func
    select_cols = []
    group_cols = []
    max_rows = 50000
    order_cols = []

    if mode == "multi_group":
        max_rows = min(int(spec.get("maxRows", 10000)), 50000)
        for idx, dim in enumerate(spec.get("dimensions", [])):
            select_cols.append(field(dim).label(f"d{idx}"))
            group_cols.append(select_cols[-1])
        time_field = spec.get("timeField")
        grain = spec.get("grain", "none")
        if time_field and grain != "none":
            tb = bucket(kind, field(time_field, "date"), grain).label("period")
            select_cols.append(tb)
            group_cols.append(tb)
        measures = spec.get("measures", [])
        require(1 <= len(measures) <= 6)
        for idx, m in enumerate(measures):
            agg = m["aggregation"]
            alias = re.sub(r"[^a-zA-Z0-9_]", "_", m.get("alias") or f"m{idx}")[:40]
            if agg == "count":
                expr = f.count()
            else:
                x = field(m["field"], None if agg == "distinct" else "number")
                require(
                    agg not in ("sum", "average", "median")
                    or m["field"].split(".")[0] == root,
                    "grain",
                )
                if agg in ("ratio", "weighted_mean"):
                    require(
                        m["field"].split(".")[0] == root
                        and m["secondary"].split(".")[0] == root
                        and m["field"] != m["secondary"],
                        "grain",
                    )
                    w = field(m["secondary"], "number")
                    paired = sa.and_(x.is_not(None), w.is_not(None))
                    weight = sa.case((paired, w))
                    num = f.sum(sa.case((paired, x if agg == "ratio" else x * w)))
                    if kind == "sqlite":
                        num = sa.cast(num, sa.Float)
                    expr = num / f.nullif(f.sum(weight), 0)
                    if agg == "weighted_mean":
                        expr = sa.case((f.min(weight) >= 0, expr))
                elif agg == "median":
                    require(
                        kind in ("postgresql", "duckdb", "snowflake", "oracle"),
                        "unsupported",
                    )
                    expr = f.percentile_cont(0.5).within_group(x)
                elif agg == "distinct":
                    expr = f.count(sa.distinct(x))
                else:
                    expr = {
                        "sum": f.sum,
                        "minimum": f.min,
                        "maximum": f.max,
                        "average": f.avg,
                    }[agg](x)
            select_cols.append(expr.label(alias))
        select_cols.append(f.count().label("n"))
        order_cols = [c.name for c in group_cols]
    elif mode == "pairs":
        max_rows = min(int(spec.get("maxRows", 50000)), 50000)
        x = field(spec["xField"], "number")
        y = field(spec["yField"], "number")
        select_cols = [x.label("x"), y.label("y")]
        cluster = spec.get("clusterField")
        if cluster:
            select_cols.append(field(cluster).label("cluster"))
        filters.extend([x.is_not(None), y.is_not(None)])
    elif mode == "group_values":
        max_rows = min(int(spec.get("maxRows", 50000)), 50000)
        g = field(spec["groupField"])
        y = field(spec["yField"], "number")
        select_cols = [g.label("g"), y.label("y")]
        filters.extend([g.is_not(None), y.is_not(None)])
    elif mode == "contingency":
        max_rows = 2000
        x = field(spec["xField"])
        y = field(spec["yField"])
        select_cols = [x.label("x"), y.label("y"), f.count().label("n")]
        group_cols = [select_cols[0], select_cols[1]]
        filters.extend([x.is_not(None), y.is_not(None)])
    elif mode == "ols_rows":
        max_rows = min(int(spec.get("maxRows", 20000)), 20000)
        y = field(spec["yField"], "number")
        feats = spec.get("features", [])
        require(1 <= len(feats) <= 10)
        select_cols = [y.label("y")]
        filters.append(y.is_not(None))
        for i, fn in enumerate(feats):
            fc = field(fn, "number")
            select_cols.append(fc.label(f"f{i}"))
            filters.append(fc.is_not(None))
    else:
        raise ValueError("unsupported")

    joins = paths(graph, root, used)
    source = tables[root]
    guards = []
    for edge in joins:
        left, right = tables[edge["child"]], tables[edge["parent"]]
        if kind in {"bigquery", "snowflake", "databricks", "redshift"}:
            guards.append(
                duplicate_key(right, edge["right"]).label(f"dc_dup_{len(guards)}")
            )
        source = source.outerjoin(
            right,
            sa.and_(
                *(
                    left.c[a] == right.c[b]
                    for a, b in zip(edge["left"], edge["right"], strict=True)
                )
            ),
        )
    resolutions = []
    for key, col, v in pending:
        match, method = resolve(conn, policy, source, col, v)
        resolutions.append({"field": key, "method": method, "value": match})
        filters.append(col == match)

    if kind == "bigquery" and group_cols:
        active_groups = list(group_cols)
    else:
        active_groups = [
            c.element if isinstance(c, sa.sql.elements.Label) else c for c in group_cols
        ]
    stmt = (
        sa.select(*select_cols, *guards)
        .select_from(source)
        .where(*filters)
        .group_by(*active_groups)
        .order_by(*order_cols)
        .limit(max_rows + 1)
    )
    rendered = validated_sql(stmt, conn.dialect, kind, tables, schema)
    with conn.execute(stmt) as res:
        rows = [
            {k.lower(): str(v) if v is not None else None for k, v in r.items()}
            for r in res.mappings().fetchmany(max_rows + 1)
        ]
    require(len(rows) <= max_rows, "overflow")
    for row in rows:
        for guard in guards:
            require(row.pop(guard.name) is None, "fanout")
    threshold = policy.get("minimumGroup", 1)
    if mode in ("multi_group", "contingency") and threshold > 1:
        require(all(int(r["n"]) >= threshold for r in rows), "suppressed")
    # Independent count check on total matching rows
    ctrl = (
        sa.select(f.count().label("n"))
        .select_from(
            tables[root]
            if {i["field"].split(".")[0] for i in spec.get("filters", [])} <= {root}
            and mode == "multi_group"
            else source
        )
        .where(*filters)
    )
    validated_sql(ctrl, conn.dialect, kind, tables, schema)
    total_n = int(conn.execute(ctrl).scalar() or 0)
    if mode in ("multi_group", "contingency"):
        require(sum(int(r["n"]) for r in rows) == total_n, "fanout")
    return {
        "rows": rows,
        "total": {"n": str(total_n)},
        "query": rendered,
        "joins": joins,
        "entities": resolutions,
    }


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
    pending = []
    resolutions = []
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
        if (
            key in policy.get("entityFields", [])
            and types[key] == "text"
            and item["operator"] == "="
        ):
            pending.append((key, col, v))
            continue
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
    guards = []
    for edge in joins:
        left, right = tables[edge["child"]], tables[edge["parent"]]
        if kind in {"bigquery", "snowflake", "databricks", "redshift"}:
            guards.append(
                duplicate_key(right, edge["right"]).label(f"dc_dup_{len(guards)}")
            )
        source = source.outerjoin(
            right,
            sa.and_(
                *(
                    left.c[a] == right.c[b]
                    for a, b in zip(edge["left"], edge["right"], strict=True)
                )
            ),
        )
    for key, col, v in pending:
        match, method = resolve(conn, policy, source, col, v)
        resolutions.append({"field": key, "method": method, "value": match})
        filters.append(col == match)
    columns = [
        label.label("label"),
        measure.label("value"),
        f.count().label("n"),
        valid.label("valid"),
        *guards,
    ]
    if len(groups) == 2:
        columns.append(groups[1].label("period"))
    # BigQuery groups by the projected aliases. Passing the unlabelled
    # date_trunc function makes its dialect synthesize a nonexistent alias.
    if kind == "bigquery" and groups:
        groups = [columns[0]] + ([columns[-1]] if len(groups) == 2 else [])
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
        rendered = validated_sql(stmt, conn.dialect, kind, tables)
        with conn.execute(stmt) as result:
            rows = [
                {k.lower(): str(v) if v is not None else None for k, v in r.items()}
                for r in result.mappings().fetchmany(1001)
            ]
        return rows, rendered

    rows, query_text = run(query)
    require(len(rows) <= 1000, "overflow")
    for row in rows:
        for guard in guards:
            require(row.pop(guard.name) is None, "fanout")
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
    return {
        "rows": rows,
        "total": total,
        "query": query_text,
        "joins": joins,
        "entities": resolutions,
    }
