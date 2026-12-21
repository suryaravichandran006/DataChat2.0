"""Run against a provisioned synthetic fixture only. Never emit connection strings."""

import os
import sys
from decimal import Decimal

from .catalog import describe
from .connections import snapshot
from .query import execute


def verify(conn, kind, schema):
    policy = {
        "provider": kind,
        "root": "readings",
        "schema": schema,
        "tables": {"readings": ["k", "flow", "stamp"], "sector": ["k", "basin"]},
    }
    graph = describe(conn, policy)
    p = {
        "aggregation": "sum",
        "metric": "readings.flow",
        "dimension": "readings.stamp",
        "order": "chronological",
        "grain": "month",
        "operation": "aggregate",
        "filters": [],
        "limit": 0,
    }
    out = execute(conn, policy, graph, p)
    assert [Decimal(x["value"]) for x in out["rows"]] == [
        Decimal("4.25"),
        Decimal("7.76"),
    ]
    assert [x["label"][:10] for x in out["rows"]] == ["2024-01-01", "2024-02-01"]
    out = execute(
        conn,
        policy,
        graph,
        {**p, "dimension": "sector.basin", "order": "highest", "grain": "none"},
    )
    assert len(out["joins"]) == 1
    assert [(x["label"], Decimal(x["value"])) for x in out["rows"]] == [
        ("B", Decimal("7.01")),
        ("A", Decimal(5)),
    ]
    assert Decimal(out["total"]["total"]) == Decimal("12.01")
    print(kind, "calendar, join, independent control passed")


if __name__ == "__main__":
    name = sys.argv[1]
    try:
        with snapshot(name, os.environ["DC_SOURCE_VERIFY"]) as connection:
            verify(connection, name, os.environ["DC_VERIFY_SCHEMA"])
    except Exception as exc:  # noqa: BLE001 - redact all driver errors
        print(name, "verification failed", type(exc).__name__)
        sys.exit(1)
