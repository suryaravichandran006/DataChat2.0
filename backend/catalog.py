import hashlib
import json
import re

import sqlalchemy as sa

from .connections import require


def describe(conn, policy):
    tables = policy["tables"]
    schema = policy.get("schema")
    require(policy["root"] in tables)
    for name in [
        *tables,
        *(x for cols in tables.values() for x in cols),
        *([schema] if schema else []),
    ]:
        require(re.fullmatch(r"[\w ][\w ]{0,127}", name))
    inspector = sa.inspect(conn)
    fields = []
    keys = {}
    edges = []
    allowed = set(inspector.get_table_names(schema=schema))
    require(set(tables) <= allowed, "stale")
    duck = policy["provider"] == "duckdb"
    for table, permitted in sorted(tables.items()):
        columns = {c["name"]: c for c in inspector.get_columns(table, schema=schema)}
        require(permitted and set(permitted) <= columns.keys(), "stale")
        if policy["provider"] == "postgresql":
            ident = conn.dialect.identifier_preparer
            q = ".".join(ident.quote_identifier(x) for x in [schema, table] if x)
            require(
                not conn.scalar(
                    sa.text(
                        "select has_table_privilege(:q,'INSERT,UPDATE,DELETE,TRUNCATE') or has_any_column_privilege(:q,'INSERT,UPDATE')"
                    ),
                    {"q": q},
                ),
                "writable",
            )
        for col in permitted:
            meta = columns[col]
            typ = meta["type"]
            category = (
                "number"
                if isinstance(typ, (sa.Numeric, sa.Integer, sa.Float))
                else "date"
                if isinstance(typ, (sa.Date, sa.DateTime))
                else "text"
            )
            fields.append(
                {
                    "name": f"{table}.{col}",
                    "type": category,
                    "native": str(typ),
                    "nullable": meta["nullable"],
                }
            )
        if duck:
            constraints = conn.execute(
                sa.text(
                    "select constraint_type, constraint_column_names, referenced_table, referenced_column_names from duckdb_constraints() where schema_name=:s and table_name=:t and database_name=current_database()"
                ),
                {"s": schema or "main", "t": table},
            ).all()
            unique = [
                cols
                for kind, cols, _, _ in constraints
                if kind in ("PRIMARY KEY", "UNIQUE")
            ]
            fks = [
                {
                    "constrained_columns": cols,
                    "referred_table": parent,
                    "referred_columns": ref,
                }
                for kind, cols, parent, ref in constraints
                if kind == "FOREIGN KEY"
            ]
        else:
            unique = [
                inspector.get_pk_constraint(table, schema=schema).get(
                    "constrained_columns", []
                )
            ]
            unique.extend(
                x["column_names"]
                for x in inspector.get_unique_constraints(table, schema=schema)
            )
            fks = inspector.get_foreign_keys(table, schema=schema)
        keys[table] = [cols for cols in unique if cols and set(cols) <= set(permitted)]
        for fk in fks:
            parent = fk["referred_table"]
            if (
                parent in tables
                and fk.get("referred_schema") in (None, schema)
                and set(fk["constrained_columns"]) <= set(permitted)
                and set(fk["referred_columns"]) <= set(tables[parent])
            ):
                edges.append(
                    {
                        "child": table,
                        "parent": parent,
                        "left": fk["constrained_columns"],
                        "right": fk["referred_columns"],
                    }
                )
    for edge in edges:
        require(edge["right"] in keys[edge["parent"]], "grain")
    graph = {"fields": fields, "keys": keys, "edges": edges}
    graph["version"] = hashlib.sha256(
        json.dumps(graph, sort_keys=True).encode()
    ).hexdigest()
    return graph


def paths(graph, root, needed):
    """Only declared, unambiguous many-to-one paths preserve the root grain."""
    chosen = []
    for target in sorted(needed - {root}):
        found = []
        stack = [(root, {root}, [])]
        budget = 4096
        while stack:
            budget -= 1
            require(budget >= 0, "ambiguous")
            node, seen, path = stack.pop()
            for e in graph["edges"]:
                nxt = e["parent"]
                if e["child"] != node or nxt in seen:
                    continue
                if nxt == target:
                    found.append(path + [e])
                    require(len(found) == 1, "ambiguous")
                else:
                    stack.append((nxt, seen | {nxt}, path + [e]))
        require(found, "grain")
        for e in found[0]:
            if e not in chosen:
                chosen.append(e)
    return chosen
