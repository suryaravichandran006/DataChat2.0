"""One request per process. Secrets arrive on stdin. Never serialize driver errors."""

import json
import sys

from .catalog import describe
from .connections import require, snapshot
from .knowledge import infer
from .profiles import profile
from .query import execute, execute_v2


def request(data):
    policy = data["policy"]
    with snapshot(policy["provider"], data["target"]) as conn:
        graph = describe(conn, policy)
        if "plan_v2" in data:
            require(graph["version"] == data["version"], "stale")
            return execute_v2(conn, policy, graph, data["plan_v2"])
        if "plan" not in data:
            profile(conn, policy, graph)
            graph["candidates"] = infer(conn, policy, graph)
            return graph
        require(graph["version"] == data["version"], "stale")
        return execute(conn, policy, graph, data["plan"])


if __name__ == "__main__":
    try:
        print(json.dumps(request(json.load(sys.stdin)), allow_nan=False))
    except Exception as error:  # noqa: BLE001 - never expose untrusted driver diagnostics
        code = str(error) if type(error) is ValueError else ""
        print(
            json.dumps(
                {
                    "error": code
                    if code
                    in {
                        "stale",
                        "entity",
                        "suppressed",
                        "writable",
                        "grain",
                        "ambiguous",
                        "fanout",
                        "overflow",
                        "field",
                        "unsupported",
                    }
                    else "unavailable"
                }
            )
        )
