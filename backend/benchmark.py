"""Run using python -m backend.benchmark. No external data or credentials."""

import json
import resource
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import duckdb

from .worker import request


def measure(path, n):
    with duckdb.connect(str(path)) as c:
        c.execute("create table area(k bigint primary key, district varchar)")
        c.execute("insert into area select i, 'D'||i from range(20) t(i)")
        c.execute(
            "create table relay(k bigint primary key, a bigint references area(k))"
        )
        c.execute("insert into relay select i,i%20 from range(1000) t(i)")
        c.execute("create table pulse(r bigint references relay(k), energy bigint)")
        c.execute("insert into pulse select i%1000,i%100 from range(?) t(i)", [n])
    policy = {
        "provider": "duckdb",
        "root": "pulse",
        "tables": {
            "area": ["k", "district"],
            "relay": ["k", "a"],
            "pulse": ["r", "energy"],
        },
    }
    data = {"policy": policy, "target": str(path)}
    version = request(data)["version"]
    plan = {
        "metric": "pulse.energy",
        "aggregation": "sum",
        "dimension": "area.district",
        "operation": "aggregate",
        "filters": [],
        "grain": "none",
        "order": "highest",
        "limit": 0,
    }
    truth = {"D" + str(k): (k + 40) * (n // 20) for k in range(20)}

    def query(_):
        start = time.perf_counter()
        out = request({**data, "plan": plan, "version": version})
        assert len(out["joins"]) == 2 and int(out["total"]["n"]) == n
        assert {x["label"]: int(x["value"]) for x in out["rows"]} == truth
        return round(1000 * (time.perf_counter() - start))

    for workers in (1, 4):
        start = time.perf_counter()
        with ThreadPoolExecutor(max_workers=workers) as pool:
            ms = list(pool.map(query, range(workers)))
        print(
            json.dumps(
                {
                    "n": n,
                    "concurrency": workers,
                    "ms": ms,
                    "qps": round(workers / (time.perf_counter() - start), 2),
                    "ru_maxrss": resource.getrusage(resource.RUSAGE_SELF).ru_maxrss,
                }
            ),
            flush=True,
        )


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as tmp:
        for size in (1000000, 10000000):
            measure(Path(tmp) / f"{size}.duckdb", size)
