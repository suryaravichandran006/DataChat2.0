import sqlite3

import pytest

from .worker import request


def test_candidate_needs_approval_and_fuzzy_lookup_preserves_scope(tmp_path):
    path = str(tmp_path / "sensors.sqlite")
    conn = sqlite3.connect(path)
    conn.executescript("""
    create table routes(id integer primary key,label text);
    create table parcels(tenant int,route_id int, mass int);
    insert into routes values (1,'Amber Coast'),(2,'Amber City'),(3,'Boulder'),(4,'Hidden Road');
    insert into parcels values(1,1,3),(1,2,5),(1,3,7),(2,4,100);
    """)
    conn.close()
    policy = {
        "provider": "sqlite",
        "tables": {
            "routes": ["id", "label"],
            "parcels": ["route_id", "mass", "tenant"],
        },
        "root": "parcels",
        "rowScope": {"tenant": [1]},
        "inferSamples": 100,
        "entityFields": ["routes.label"],
    }
    case = {"policy": policy, "target": path}
    graph = request(case)
    candidate = graph["candidates"][0]
    assert candidate["matches"] == candidate["sample"] == 3 and not graph["edges"]

    def run(value):
        p = {
            "aggregation": "sum",
            "metric": "parcels.mass",
            "dimension": "",
            "order": "highest",
            "operation": "aggregate",
            "grain": "none",
            "filters": [{"field": "routes.label", "operator": "=", "value": value}],
        }
        return request({**case, "version": request(case)["version"], "plan": p})

    with pytest.raises(ValueError, match="grain"):
        run("Amber Coast")
    policy["relationships"] = [
        {k: candidate[k] for k in ("child", "parent", "left", "right")}
    ]
    assert run("Bouldr")["total"]["total"] == "7"
    assert run("amber coast")["entities"][0]["method"] == "normalized"
    for invalid in ("Amber", "Hidden Road"):
        with pytest.raises(ValueError, match="entity"):
            run(invalid)
