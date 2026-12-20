import sqlite3

import duckdb
import pytest

from .connections import snapshot
from .worker import request


@pytest.fixture(params=["sqlite", "duckdb"])
def case(request, tmp_path):
    kind = request.param
    path = str(tmp_path / "meters.db")
    c = (sqlite3 if kind == "sqlite" else duckdb).connect(path)
    for sql in [
        "create table precinct (tenant integer, k integer, label varchar, primary key(tenant,k))",
        "create table gauge (tenant integer, k integer, region integer, primary key(tenant,k),foreign key(tenant,region) references precinct(tenant,k))",
        "create table reading (tenant integer, g integer, units integer, stamp date, restricted varchar, foreign key(tenant,g) references gauge(tenant,k))",
        "insert into precinct values (1,1,'West'),(2,1,'East')",
        "insert into gauge values (1,3,1),(2,3,1)",
        "insert into reading values (1,3,10,'2023-01-01','secret'),(2,3,11,'2023-02-01','private'),(1,3,7,'2023-02-01',null)",
    ]:
        c.execute(sql)
    c.commit()
    c.close()
    return {
        "target": path,
        "policy": {
            "provider": kind,
            "root": "reading",
            "tables": {
                "precinct": ["tenant", "k", "label"],
                "gauge": ["tenant", "k", "region"],
                "reading": ["tenant", "g", "units", "stamp"],
            },
        },
    }


def run(case, **changes):
    p = {
        "aggregation": "sum",
        "metric": "reading.units",
        "dimension": "precinct.label",
        "filters": [],
        "order": "highest",
        "grain": "none",
        "operation": "aggregate",
        "limit": 0,
    }
    return request(dict(**case, plan=p | changes, version=request(case)["version"]))


def test_join(case):
    assert "restricted" not in str(request(case))
    result = run(case)
    assert [(x["label"], x["value"]) for x in result["rows"]] == [
        ("West", "17"),
        ("East", "11"),
    ]
    assert len(result["joins"]) == 2
    assert result["total"] == {"n": "3", "total": "28"}
    assert len(run(case, dimension="reading.stamp", grain="month")["rows"]) == 2
    assert (
        run(
            case,
            filters=[{"field": "precinct.label", "operator": "=", "value": "East"}],
        )["total"]["total"]
        == "11"
    )
    assert (
        run(
            case,
            filters=[
                {"field": "precinct.label", "operator": "=", "value": "' OR 1=1 --"}
            ],
        )["rows"]
        == []
    )


def test_guard(case):
    with pytest.raises(ValueError, match="field"):
        run(case, dimension="reading.restricted")
    with pytest.raises(ValueError, match="grain"):
        run(case, metric="gauge.k")
    with pytest.raises(ValueError, match="stale"):
        request(dict(**case, plan={}, version="old"))
    with pytest.raises(ValueError, match="grain"):
        run(
            case | {"policy": case["policy"] | {"root": "precinct"}},
            aggregation="count",
            dimension="reading.units",
        )
    with (
        snapshot(case["policy"]["provider"], case["target"]) as c,
        pytest.raises(Exception, match="(?i)read.only|readonly"),
    ):
        c.exec_driver_sql("delete from reading")
    assert run(case)["total"]["n"] == "3"


def test_nonadditive(case):
    for method, expected in [("ratio", 7), ("weighted_mean", 9.75)]:
        result = run(case, dimension="", aggregation=method, secondary="reading.tenant")
        assert float(result["rows"][0]["value"]) == expected


def test_profile_and_row_scope(case):
    case["policy"].update(rowScope={"tenant": [1]}, profileRows=50)
    meta = request(case)
    field = next(x for x in meta["fields"] if x["name"] == "reading.units")
    assert field["profile"] == {
        "method": "bounded prefix",
        "records": 2,
        "missing": 0,
        "distinct": 2,
        "min": "7",
        "max": "10",
    }
    assert run(case)["total"] == {"n": "2", "total": "17"}
    case["policy"]["minimumGroup"] = 3
    assert all("profile" not in x for x in request(case)["fields"])
    with pytest.raises(ValueError, match="suppressed"):
        run(case)
