PRAGMA foreign_keys = ON;
PRAGMA journal_mode = WAL;
PRAGMA busy_timeout = 5000;
CREATE TABLE IF NOT EXISTS users(
 id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT UNIQUE COLLATE NOCASE NOT NULL,
 role TEXT NOT NULL CHECK(role IN ('Admin','Finance','Teknisi','Sales')),
 hash TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1
) STRICT;
CREATE TABLE IF NOT EXISTS sessions(
 token TEXT PRIMARY KEY, uid INTEGER REFERENCES users, expires INTEGER NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS sequences(prefix TEXT PRIMARY KEY, value INTEGER NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS customers(
 id TEXT PRIMARY KEY, name TEXT NOT NULL, phone TEXT NOT NULL, area TEXT NOT NULL, address TEXT NOT NULL,
 pppoe TEXT UNIQUE COLLATE NOCASE, plan TEXT NOT NULL, price INTEGER NOT NULL CHECK(price>0),
 dueDay INTEGER NOT NULL CHECK(dueDay BETWEEN 1 AND 31), sales INTEGER REFERENCES users,
 commission INTEGER NOT NULL CHECK(commission>=0), state TEXT NOT NULL, start TEXT, revision INTEGER DEFAULT 1,
 created TEXT NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS invoices(
 id TEXT PRIMARY KEY, customer TEXT NOT NULL REFERENCES customers, period TEXT NOT NULL, due TEXT NOT NULL,
 name TEXT NOT NULL, plan TEXT NOT NULL, price INTEGER NOT NULL CHECK(price>0), issued TEXT NOT NULL,
 followup TEXT NOT NULL DEFAULT 'Outstanding', promised TEXT, UNIQUE(customer,period)
) STRICT;
CREATE TABLE IF NOT EXISTS ledger(
 id TEXT PRIMARY KEY, invoice TEXT UNIQUE REFERENCES invoices, date TEXT NOT NULL,
 via TEXT NOT NULL, account TEXT NOT NULL, amount INTEGER NOT NULL CHECK(amount<>0),
 category TEXT NOT NULL, reference TEXT NOT NULL UNIQUE COLLATE NOCASE, verifiedBy TEXT NOT NULL,
 reconciled TEXT, CHECK(invoice IS NULL OR amount>0)
) STRICT;
CREATE INDEX IF NOT EXISTS ledger_date ON ledger(date);
CREATE TABLE IF NOT EXISTS commissions(
 customer TEXT PRIMARY KEY REFERENCES customers, sales INTEGER REFERENCES users,
 amount INTEGER NOT NULL, receipt TEXT UNIQUE REFERENCES ledger, payout TEXT UNIQUE REFERENCES ledger
) STRICT;
CREATE TABLE IF NOT EXISTS tickets(
 id TEXT PRIMARY KEY, kind TEXT NOT NULL, customer TEXT NOT NULL REFERENCES customers,
 priority TEXT NOT NULL, title TEXT NOT NULL, source TEXT NOT NULL, status TEXT NOT NULL, technician INTEGER REFERENCES users,
 created TEXT NOT NULL, closed TEXT, resolution TEXT, cause TEXT, revision INTEGER DEFAULT 1
) STRICT;
CREATE UNIQUE INDEX IF NOT EXISTS one_open_incident ON tickets(customer,kind) WHERE closed IS NULL;
CREATE TABLE IF NOT EXISTS reports(
 id TEXT PRIMARY KEY, ticket TEXT REFERENCES tickets, customer TEXT REFERENCES customers,
 author TEXT NOT NULL, date TEXT NOT NULL, category TEXT NOT NULL, details TEXT NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS metrics(
 customer TEXT PRIMARY KEY REFERENCES customers, ppp TEXT NOT NULL, optic TEXT NOT NULL, rx REAL, temp REAL,
 deviceUptime INTEGER, sessionUptime INTEGER, lastInform TEXT, sampled TEXT NOT NULL, downSince TEXT, maintenance INTEGER NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS notices(
 id INTEGER PRIMARY KEY, event TEXT UNIQUE NOT NULL, entity TEXT NOT NULL,
 target TEXT NOT NULL, message TEXT NOT NULL, created TEXT NOT NULL, archived INTEGER DEFAULT 0
) STRICT;
CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY, actor TEXT NOT NULL, action TEXT NOT NULL,
 entity TEXT NOT NULL, created TEXT NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS checkout(
 invoice TEXT PRIMARY KEY REFERENCES invoices, orderId TEXT UNIQUE NOT NULL, url TEXT, status TEXT NOT NULL
) STRICT;
-- Freeze customer identifiers when a payment enters the ledger.
CREATE TABLE IF NOT EXISTS receipt_customers(
 receipt TEXT PRIMARY KEY REFERENCES ledger,
 pppoe TEXT,
 area TEXT NOT NULL,
 name TEXT NOT NULL
) STRICT;
CREATE TRIGGER IF NOT EXISTS capture_receipt_customer AFTER INSERT ON ledger WHEN NEW.invoice IS NOT NULL
BEGIN
 INSERT INTO receipt_customers(receipt,pppoe,area,name)
 SELECT NEW.id,c.pppoe,c.area,i.name FROM invoices i JOIN customers c ON i.customer=c.id WHERE i.id=NEW.invoice;
END;
