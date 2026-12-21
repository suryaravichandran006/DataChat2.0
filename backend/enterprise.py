"""Provider-specific driver configuration. No user-controlled SQL or URLs."""

from contextlib import contextmanager

from sqlalchemy import text
from sqlalchemy.engine import URL


def validate(condition):
    if not condition:
        raise ValueError("policy")


def configure(kind: str, url: URL):
    q = dict(url.query)
    args = {}
    if kind == "mssql":
        validate(not q and url.username and url.password and url.database)
        url = url.update_query_dict(
            {
                "Encrypt": "yes",
                "TrustServerCertificate": "no",
                "ApplicationIntent": "ReadOnly",
                "Connection Timeout": "6",
            }
        )
    elif kind == "oracle":
        validate(
            q.get("protocol") == "tcps"
            and q.get("service_name")
            and set(q) <= {"protocol", "service_name", "wallet_location"}
        )
        # Build TCP parameters in the official driver instead of a SQL*Net alias.
        import oracledb

        params = oracledb.ConnectParams(
            host=url.host,
            port=url.port or 1522,
            protocol="tcps",
            service_name=q["service_name"],
            wallet_location=q.get("wallet_location"),
            ssl_server_dn_match=True,
            tcp_connect_timeout=6,
        )
        args = {"user": url.username, "password": url.password, "params": params}
        url = URL.create(url.drivername)
    elif kind == "snowflake":
        validate(
            q.get("warehouse")
            and q.get("role")
            and set(q) <= {"warehouse", "role", "private_key_file", "authenticator"}
        )
        args = {
            "login_timeout": 8,
            "network_timeout": 20,
            "session_parameters": {
                "STATEMENT_TIMEOUT_IN_SECONDS": 15,
                "TIMEZONE": "UTC",
                "QUERY_TAG": "DataChat",
            },
        }
    elif kind == "redshift":
        validate(not q)
        args = {"ssl": True, "sslmode": "verify-full", "timeout": 15}
    elif kind == "databricks":
        validate(
            q.get("catalog")
            and q.get("schema")
            and q.get("http_path", "").startswith("/sql/1.0/warehouses/")
            and url.password
            and set(q) == {"http_path", "catalog", "schema"}
        )
        args = {"_socket_timeout": 15, "_retry_stop_after_attempts_count": 2}
    elif kind == "bigquery":
        validate(
            set(q) <= {"credentials_path", "location", "maximum_bytes_billed"}
            and q.get("credentials_path")
            and url.database
        )
        cap = int(q.get("maximum_bytes_billed", "100000000"))
        validate(cap > 0)
        url = url.update_query_dict(
            {"maximum_bytes_billed": str(cap), "use_query_cache": "true"}
        )
    return url, args


@contextmanager
def guarded_connection(engine, kind):
    with engine.connect() as conn:
        if kind == "mssql":
            conn.exec_driver_sql("SET LOCK_TIMEOUT 5000")
            conn.exec_driver_sql("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ")
            conn.connection.driver_connection.timeout = 15
        elif kind == "oracle":
            conn.connection.driver_connection.call_timeout = 15000
            conn.exec_driver_sql("SET TRANSACTION READ ONLY")
        elif kind == "redshift":
            conn.exec_driver_sql("SET statement_timeout TO 15000")
            conn.commit()
            conn.exec_driver_sql("SET TRANSACTION READ ONLY")
        yield conn


def check_role(conn, kind, schema, table):
    if kind == "mssql":
        q = text(
            "SELECT COUNT(*) FROM sys.fn_my_permissions(:relation, 'OBJECT') WHERE permission_name IN ('INSERT','UPDATE','DELETE','ALTER','CONTROL','TAKE OWNERSHIP')"
        )
        if conn.scalar(q, {"relation": f"[{schema or 'dbo'}].[{table}]"}) != 0:
            raise ValueError("writable")
    if kind == "oracle":
        q = text("""select count(*) from (
          select privilege from session_privs where privilege in ('INSERT ANY TABLE','UPDATE ANY TABLE','DELETE ANY TABLE','ALTER ANY TABLE')
          union all select privilege from all_tab_privs where table_schema=:owner and table_name=:tbl
          and (grantee=user or grantee='PUBLIC' or grantee in (select role from session_roles))
          and privilege in ('INSERT','UPDATE','DELETE','ALTER')
          union all select 'OWNER' from dual where user=:owner)""")
        if (
            not schema
            or conn.scalar(q, {"owner": schema.upper(), "tbl": table.upper()}) != 0
        ):
            raise ValueError("writable")


def bigquery_constraints(resource):
    """Convert a BigQuery tables.get resource into local, ordered composite edges."""
    constraints = resource.get("tableConstraints") or {}
    origin = resource["tableReference"]
    keys = [constraints.get("primaryKey", {}).get("columns", [])]
    foreign = []
    for fk in constraints.get("foreignKeys", []):
        ref = fk["referencedTable"]
        if any(ref[key] != origin[key] for key in ("datasetId", "projectId")):
            continue
        cols = fk["columnReferences"]
        validate(cols)
        foreign.append(
            {
                "constrained_columns": [x["referencingColumn"] for x in cols],
                "referred_table": ref["tableId"],
                "referred_schema": ref["datasetId"],
                "referred_columns": [x["referencedColumn"] for x in cols],
            }
        )
    return keys, foreign
