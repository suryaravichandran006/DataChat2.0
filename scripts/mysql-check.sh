#!/usr/bin/env bash
# Isolated disposable fixtures. Only remove containers we successfully started.
set -euo pipefail
umask 077
tmp=$(mktemp -d)
cd "$(dirname "$0")/.."
containers=()
cleanup() {
  for id in "${containers[@]}"; do docker rm -fv "$id" >/dev/null; done
  rm -rf "$tmp"
}
trap cleanup EXIT
pw=$(openssl rand -hex 24)
printf 'MYSQL_ROOT_PASSWORD=%s\nMYSQL_DATABASE=lab\nMYSQL_USER=reader\nMYSQL_PASSWORD=%s\n' "$(openssl rand -hex 24)" "$pw" >"$tmp/env"
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=localhost -addext "subjectAltName=DNS:localhost,IP:127.0.0.1" -keyout "$tmp/key" -out "$tmp/cert" 2>/dev/null
for kind in mysql mariadb; do
  image=mysql:8.4
  if [ "$kind" = mariadb ]; then image=mariadb:11.8; fi
  id=$(docker run -d --env-file "$tmp/env" -p 127.0.0.1::3306 "$image")
  containers+=("$id")
  wait_for_server() {
    for attempt in {1..90}; do
      if docker exec "$id" sh -c 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" exec "$1" -h127.0.0.1 -uroot lab -e "select 1"' _ "$kind" >/dev/null 2>&1; then return; fi
      sleep 1
    done
    return 1
  }
  wait_for_server
  docker cp "$tmp/key" "$id:/tmp/dc.key"
  docker cp "$tmp/cert" "$id:/tmp/dc.pem"
  docker exec "$id" sh -c 'chown mysql:mysql /tmp/dc.*; mkdir -p /etc/mysql/conf.d; printf "[mysqld]\nssl-cert=/tmp/dc.pem\nssl-key=/tmp/dc.key\nssl-ca=/tmp/dc.pem\n" >/etc/mysql/conf.d/dc.cnf'
  docker restart "$id" >/dev/null
  wait_for_server
  docker exec -i "$id" sh -c 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" exec "$1" -u root lab' _ "$kind" <<'SQL'
REVOKE ALL PRIVILEGES, GRANT OPTION FROM 'reader'@'%';
GRANT SELECT ON lab.* TO 'reader'@'%';
create table sector(k integer primary key, basin varchar(20));
create table readings(k integer, flow decimal(12,2), stamp date, foreign key (k) references sector(k));
insert into sector values(1,'A'),(2,'B');
insert into readings values (1,4.25,'2024-01-01'),(1,0.75,'2024-02-01'),(2,7.01,'2024-02-02');
SQL
  port=$(docker port "$id" 3306/tcp | cut -d: -f2)
  export "$(echo "$kind" | tr '[:lower:]' '[:upper:]')_TEST_URL=$kind://reader:$pw@127.0.0.1:$port/lab?ssl_ca=$tmp/cert"
done
python -m backend.mysql_check
