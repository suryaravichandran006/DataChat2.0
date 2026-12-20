"""Operator-owned targets only. Connection material never crosses the model boundary."""

import sqlite3
import ssl
import time
from contextlib import contextmanager
from pathlib import Path

import sqlalchemy as sa
from sqlalchemy.pool import NullPool

DIALECTS = {
    "sqlite": "sqlite",
    "duckdb": "duckdb",
    "postgresql": "postgres",
    "mysql": "mysql",
    "mariadb": "mysql",
    "mssql": "tsql",
    "oracle": "oracle",
    "snowflake": "snowflake",
    "bigquery": "bigquery",
    "redshift": "redshift",
    "databricks": "databricks",
}
DRIVERS = {
    "postgresql": "postgresql+psycopg",
    "mysql": "mysql+pymysql",
    "mariadb": "mariadb+pymysql",
    "mssql": "mssql+pyodbc",
    "oracle": "oracle+oracledb",
    "snowflake": "snowflake",
    "bigquery": "bigquery",
    "redshift": "redshift+redshift_connector",
    "databricks": "databricks",
}


def require(ok, code="policy"):
    if not ok:
        raise ValueError(code)


def engine_for(kind, target):
    options = {"poolclass": NullPool, "hide_parameters": True}
    if kind in ("sqlite", "duckdb"):
        path = Path(target).resolve(strict=True)
        require(path.is_file())
        if kind == "sqlite":

            def connect():
                db = sqlite3.connect(path.as_uri() + "?mode=ro", uri=True, timeout=3)
                db.execute("PRAGMA query_only=ON")
                db.execute("PRAGMA trusted_schema=OFF")
                deadline = time.monotonic() + 12
                db.set_progress_handler(lambda: int(time.monotonic() > deadline), 5000)
                return db

            return sa.create_engine("sqlite://", creator=connect, **options)
        return sa.create_engine(
            sa.URL.create("duckdb", database=str(path)),
            connect_args={
                "read_only": True,
                "config": {
                    "enable_external_access": "false",
                    "threads": "2",
                    "memory_limit": "256MB",
                },
            },
            **options,
        )
    url = sa.engine.make_url(target).set(drivername=DRIVERS[kind])
    require(
        url.host
        and url.host.lower()
        not in {
            "169.254.169.254",
            "metadata.google.internal",
            "metadata",
            "fd00:ec2::254",
        }
    )
    args = {}
    if kind == "postgresql":
        args = {
            "sslmode": "verify-full",
            "connect_timeout": 5,
            "options": "-c default_transaction_read_only=on -c statement_timeout=12000 -c timezone=UTC",
        }
    if kind in ("mysql", "mariadb"):
        require(set(url.query) <= {"ssl_ca"})
        context = ssl.create_default_context(cafile=url.query.get("ssl_ca"))
        url = url.set(query={})
        args = {
            "ssl": context,
            "connect_timeout": 5,
            "read_timeout": 12,
        }
    if kind == "mssql":
        require("odbc_connect" not in url.query)
        url = url.update_query_dict({"Encrypt": "yes", "TrustServerCertificate": "no"})
    if kind == "redshift":
        args = {"ssl": True, "sslmode": "verify-full"}
    if kind == "oracle":
        require(url.query.get("protocol") == "tcps")
    if kind == "snowflake":
        require(
            not any(
                k.lower() in ("insecure_mode", "disable_ocsp_checks") for k in url.query
            )
        )
    return sa.create_engine(url, connect_args=args, **options)


@contextmanager
def snapshot(kind, target):
    engine = engine_for(kind, target)
    try:
        with engine.connect() as conn:
            if kind == "postgresql":
                conn.exec_driver_sql(
                    "SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY"
                )
            if kind == "sqlite":
                conn.exec_driver_sql("BEGIN")
            if kind in ("mysql", "mariadb"):
                grants = conn.exec_driver_sql("SHOW GRANTS").scalars().all()
                require(
                    grants
                    and all(
                        g.startswith(("GRANT SELECT ON ", "GRANT USAGE ON "))
                        and "WITH GRANT OPTION" not in g
                        for g in grants
                    ),
                    "writable",
                )
                require(
                    conn.exec_driver_sql(
                        "SHOW SESSION STATUS LIKE 'Ssl_cipher'"
                    ).first()[1]
                )
                conn.exec_driver_sql("SET time_zone = '+00:00'")
                conn.exec_driver_sql(
                    "SET SESSION max_execution_time = 12000"
                    if kind == "mysql"
                    else "SET SESSION max_statement_time = 12"
                )
                conn.exec_driver_sql("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ")
                conn.exec_driver_sql("START TRANSACTION READ ONLY")
            if kind == "oracle":
                conn.exec_driver_sql("SET TRANSACTION READ ONLY")
            yield conn
    finally:
        engine.dispose()
