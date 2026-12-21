import os

import pytest
import sqlalchemy as sa

from .connections import snapshot
from .enterprise import bigquery_constraints
from .query import duplicate_key
from .verify_provider import verify


def test_bigquery_constraint_scope():
    origin = {"projectId": "demo", "datasetId": "data", "tableId": "child"}
    fk = {
        "referencedTable": {**origin, "tableId": "parent"},
        "columnReferences": [
            {"referencingColumn": "x", "referencedColumn": "a"},
            {"referencingColumn": "y", "referencedColumn": "b"},
        ],
    }
    other = {**fk, "referencedTable": {**origin, "projectId": "outside"}}
    keys, edges = bigquery_constraints(
        {
            "tableReference": origin,
            "tableConstraints": {
                "primaryKey": {"columns": ["x", "y"]},
                "foreignKeys": [other, fk],
            },
        }
    )
    assert keys == [["x", "y"]]
    assert len(edges) == 1
    assert edges[0]["referred_columns"] == ["a", "b"]
    assert edges[0]["constrained_columns"] == ["x", "y"]


def test_unenforced_composite_key_guard():
    with sa.create_engine("sqlite://").begin() as c:
        c.exec_driver_sql("create table parent(a int,b int)")
        c.exec_driver_sql("insert into parent values (1,2),(1,3),(null,4),(null,4)")
        parent = sa.table("parent", sa.column("a"), sa.column("b"))
        stmt = sa.select(
            sa.func.count(), duplicate_key(parent, ["a", "b"])
        ).select_from(parent)
        assert tuple(c.execute(stmt).one()) == (4, None)
        c.exec_driver_sql("insert into parent values (1,2)")
        assert tuple(c.execute(stmt).one()) == (5, 1)


@pytest.mark.parametrize(
    "provider", ["mssql", "oracle", "snowflake", "databricks", "redshift", "bigquery"]
)
def test_authorized_provider(provider):
    prefix = "DC_VERIFY_" + provider.upper()
    if prefix not in os.environ:
        pytest.skip("No authorized synthetic fixture configured")
    try:
        with snapshot(provider, os.environ[prefix]) as conn:
            verify(conn, provider, os.environ[prefix + "_SCHEMA"])
    except Exception as error:  # noqa: BLE001 - suppress connection details
        pytest.fail(
            f"{provider} verification failed ({type(error).__name__})", pytrace=False
        )


@pytest.mark.parametrize(
    "provider", ["mssql", "oracle", "snowflake", "databricks", "redshift", "bigquery"]
)
def test_installed_driver_compilation(provider):
    from sqlalchemy.dialects import registry

    from .connections import DRIVERS
    from .query import bucket, validated_sql

    pytest.importorskip("sqlalchemy_bigquery")
    driver = registry.load(DRIVERS[provider].replace("+", "."))
    dialect = driver()
    t = sa.table(
        "observations", sa.column("stamp"), sa.column("flow"), schema="sandbox"
    )
    for interval in ("day", "week", "month", "quarter", "year"):
        label = bucket(provider, t.c.stamp, interval).label("label")
        stmt = (
            sa.select(label, sa.func.sum(t.c.flow).label("value"))
            .where(t.c.flow > 7)
            .group_by(label)
            .order_by("label")
            .limit(1001)
        )
        rendered = validated_sql(stmt, dialect, provider, {"observations"})
        assert "GROUP BY" in rendered
        if provider == "bigquery":
            assert "GROUP BY `label`" in rendered
        with pytest.raises(ValueError, match="policy"):
            validated_sql(stmt, dialect, provider, {"another_table"})
