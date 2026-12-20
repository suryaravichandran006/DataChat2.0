"""TLS integration against a prepared read-only meter fixture."""

import os

from .worker import request


def verify(kind, url):
    data = {
        "target": url,
        "policy": {
            "provider": kind,
            "root": "readings",
            "tables": {"sector": ["k", "basin"], "readings": ["k", "flow", "stamp"]},
        },
    }
    graph = request(data)
    plan = {
        "aggregation": "sum",
        "metric": "readings.flow",
        "dimension": "sector.basin",
        "order": "highest",
        "grain": "none",
        "operation": "aggregate",
        "filters": [],
        "limit": 0,
    }
    out = request({**data, "plan": plan, "version": graph["version"]})
    assert [(x["label"], x["value"]) for x in out["rows"]] == [
        ("B", "7.01"),
        ("A", "5.00"),
    ]
    assert len(out["joins"]) == 1 and out["total"]["total"] == "12.01"
    plan.update(dimension="readings.stamp", grain="month", order="chronological")
    out = request({**data, "plan": plan, "version": graph["version"]})
    assert [r["value"] for r in out["rows"]] == ["4.25", "7.76"]
    print(kind, "verified TLS, grouped decimal join, calendar months")


if __name__ == "__main__":
    for kind in ["mysql", "mariadb"]:
        verify(kind, os.environ[kind.upper() + "_TEST_URL"])
