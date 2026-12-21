import sqlite3

import pytest
import sqlalchemy as sa

from .query import validated_sql
from .worker import request


def test_execute_v2_modes_and_bound_filters(tmp_path):
    path = str(tmp_path / "v2.sqlite")
    conn = sqlite3.connect(path)
    conn.executescript(
        """
        create table items(id integer primary key, grp text, dt date, x real, y real);
        insert into items values
          (1,'A','2024-01-01',10,2),
          (2,'A','2024-02-01',20,4),
          (3,'B','2024-01-01',30,6),
          (4,'B','2024-02-01',40,8),
          (5,'C','2024-01-01',50,10);
        """
    )
    conn.close()
    policy = {
        "provider": "sqlite",
        "root": "items",
        "tables": {"items": ["id", "grp", "dt", "x", "y"]},
    }
    graph = request({"policy": policy, "target": path})
    v = graph["version"]

    mg = request(
        {
            "policy": policy,
            "target": path,
            "version": v,
            "plan_v2": {
                "mode": "multi_group",
                "dimensions": ["items.grp"],
                "timeField": "items.dt",
                "grain": "month",
                "measures": [{"field": "items.x", "aggregation": "sum", "alias": "sx"}],
                "filters": [
                    {"field": "items.grp", "operator": "not_in", "values": ["C"]}
                ],
            },
        }
    )
    assert len(mg["rows"]) == 4
    assert mg["total"]["n"] == "4"

    pairs = request(
        {
            "policy": policy,
            "target": path,
            "version": v,
            "plan_v2": {
                "mode": "pairs",
                "xField": "items.x",
                "yField": "items.y",
                "clusterField": "items.grp",
                "filters": [],
            },
        }
    )
    assert len(pairs["rows"]) == 5


def test_validated_sql_blocks_unsafe_functions_and_cross_schema():
    tbl = sa.table("items", sa.column("x"))
    dialect = sa.create_engine("sqlite://").dialect
    unsafe = sa.select(sa.func.pg_read_file("/etc/passwd"))
    with pytest.raises(ValueError, match="policy"):
        validated_sql(unsafe, dialect, "sqlite", {"items"})
    other = sa.table("items", sa.column("x"), schema="secret_schema")
    with pytest.raises(ValueError, match="policy"):
        validated_sql(
            sa.select(other.c.x), dialect, "sqlite", {"items"}, schema="public"
        )
    ok_stmt = sa.select(sa.func.sum(tbl.c.x)).select_from(tbl)
    assert "sum" in validated_sql(ok_stmt, dialect, "sqlite", {"items"}).lower()
