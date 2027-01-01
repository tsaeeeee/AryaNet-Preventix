-- Executed only by the PostgreSQL image on the first boot of an empty volume.
-- Keep bootstrap access out of the monitoring container.
\set ON_ERROR_STOP on
DO $init$
DECLARE
  secret text := btrim(pg_read_file('/run/secrets/engine_password'), E'\r\n');
BEGIN
  IF secret !~ '^[a-f0-9]{64}$' THEN
    RAISE EXCEPTION 'Invalid engine secret';
  END IF;
  EXECUTE format('CREATE ROLE zabbix LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION PASSWORD %L', secret);
END
$init$;
CREATE DATABASE zabbix OWNER zabbix;
REVOKE ALL ON DATABASE zabbix FROM PUBLIC;
