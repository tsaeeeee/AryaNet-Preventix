PRAGMA foreign_keys = ON;
PRAGMA journal_mode = WAL;
PRAGMA busy_timeout = 5000;
CREATE TABLE IF NOT EXISTS users(
 id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT UNIQUE COLLATE NOCASE NOT NULL,
 role TEXT NOT NULL CHECK(role IN ('Admin','Finance','Teknisi','Sales','NOCC','Customer','Partner','Owner')),
 hash TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1,
 customerRef TEXT REFERENCES customers(id), area TEXT, site TEXT,
 CHECK((role='Customer')=(customerRef IS NOT NULL)),
 CHECK((role='NOCC')=(area IS NOT NULL)),
 CHECK(role='NOCC' OR site IS NULL)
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

CREATE TABLE IF NOT EXISTS plans(
 id INTEGER PRIMARY KEY, name TEXT NOT NULL COLLATE NOCASE, price INTEGER NOT NULL CHECK(price>0),
 enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1))
) STRICT;
CREATE UNIQUE INDEX IF NOT EXISTS active_plan_name ON plans(name) WHERE enabled=1;
CREATE TABLE IF NOT EXISTS ledger_review(
 entry TEXT PRIMARY KEY REFERENCES ledger(id), maker INTEGER NOT NULL REFERENCES users(id),
 checker INTEGER REFERENCES users(id), CHECK(maker<>checker)
) STRICT;
CREATE INDEX IF NOT EXISTS tickets_assignee ON tickets(technician,closed);
CREATE INDEX IF NOT EXISTS customers_area ON customers(area);
CREATE INDEX IF NOT EXISTS customers_owner ON customers(sales);

CREATE TABLE IF NOT EXISTS mfa_steps(
 uid INTEGER PRIMARY KEY REFERENCES users(id), step INTEGER NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS checkout_makers(
 orderId TEXT PRIMARY KEY, maker INTEGER NOT NULL REFERENCES users(id)
) STRICT;

CREATE TABLE IF NOT EXISTS applications(
 id TEXT PRIMARY KEY, sales INTEGER NOT NULL REFERENCES users, source TEXT NOT NULL,
 name TEXT NOT NULL, phone TEXT NOT NULL, area TEXT NOT NULL, address TEXT NOT NULL,
 planId INTEGER NOT NULL REFERENCES plans, plan TEXT NOT NULL, price INTEGER NOT NULL,
 dueDay INTEGER NOT NULL, submitted TEXT NOT NULL,
 decision TEXT NOT NULL DEFAULT 'Pending' CHECK(decision IN ('Pending','Approved','Rejected')),
 reviewer INTEGER REFERENCES users, reviewed TEXT, reason TEXT, customer TEXT UNIQUE REFERENCES customers, appointment TEXT
) STRICT;
CREATE INDEX IF NOT EXISTS applications_rep ON applications(sales,submitted);
CREATE UNIQUE INDEX IF NOT EXISTS pending_request ON applications(phone,area COLLATE NOCASE,address COLLATE NOCASE) WHERE decision='Pending';
CREATE TABLE IF NOT EXISTS referrals(
 sales INTEGER PRIMARY KEY REFERENCES users, code TEXT NOT NULL UNIQUE
) STRICT;
CREATE TABLE IF NOT EXISTS earnings(
 id TEXT PRIMARY KEY, customer TEXT NOT NULL REFERENCES customers, sales INTEGER NOT NULL REFERENCES users,
 kind TEXT NOT NULL CHECK(kind IN ('Acquisition','Monthly')), period TEXT NOT NULL,
 receipt TEXT NOT NULL REFERENCES ledger, amount INTEGER NOT NULL CHECK(amount>0),
 payout TEXT UNIQUE REFERENCES ledger, hold INTEGER NOT NULL DEFAULT 0,
 UNIQUE(customer,kind,period)
) STRICT;
CREATE UNIQUE INDEX IF NOT EXISTS acquisition ON earnings(customer) WHERE kind='Acquisition';
CREATE INDEX IF NOT EXISTS earnings_owner ON earnings(sales,kind,period);
CREATE INDEX IF NOT EXISTS invoice_due ON invoices(due);

CREATE TABLE IF NOT EXISTS messages(
 id INTEGER PRIMARY KEY AUTOINCREMENT, ticket TEXT NOT NULL REFERENCES tickets,
 uid INTEGER NOT NULL REFERENCES users, message TEXT NOT NULL, created TEXT NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS messages_ticket ON messages(ticket,id);
CREATE TABLE IF NOT EXISTS message_archive(
 id INTEGER PRIMARY KEY, ticket TEXT NOT NULL REFERENCES tickets, uid INTEGER NOT NULL REFERENCES users,
 message TEXT NOT NULL, created TEXT NOT NULL, archived TEXT NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS archived_messages ON message_archive(ticket,id);
CREATE TABLE IF NOT EXISTS documents(
 invoice TEXT NOT NULL REFERENCES invoices, kind TEXT NOT NULL, content BLOB NOT NULL, created TEXT NOT NULL,
 PRIMARY KEY(invoice,kind)
) STRICT;
CREATE TABLE IF NOT EXISTS obligations(
 id TEXT PRIMARY KEY, name TEXT NOT NULL COLLATE NOCASE UNIQUE, amount INTEGER NOT NULL, dueDay INTEGER NOT NULL, firstMonth TEXT NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS bill_payments(
 bill TEXT NOT NULL REFERENCES obligations, period TEXT NOT NULL, entry TEXT UNIQUE NOT NULL REFERENCES ledger,
 PRIMARY KEY(bill,period)
) STRICT;
CREATE TABLE IF NOT EXISTS transfers(
 id TEXT PRIMARY KEY, reference TEXT NOT NULL UNIQUE COLLATE NOCASE, date TEXT NOT NULL, amount INTEGER NOT NULL,
 origin TEXT NOT NULL, destination TEXT NOT NULL, maker INTEGER NOT NULL REFERENCES users
) STRICT;
CREATE TABLE IF NOT EXISTS payroll_access(uid INTEGER PRIMARY KEY REFERENCES users) STRICT;
CREATE TABLE IF NOT EXISTS payroll(
 id TEXT PRIMARY KEY, employee TEXT NOT NULL COLLATE NOCASE, name TEXT NOT NULL, position TEXT NOT NULL,
 period TEXT NOT NULL, base INTEGER NOT NULL, allowance INTEGER NOT NULL, extra INTEGER NOT NULL, deduction INTEGER NOT NULL,
 net INTEGER NOT NULL, note TEXT NOT NULL, maker INTEGER NOT NULL REFERENCES users, checker INTEGER REFERENCES users,
 entry TEXT UNIQUE REFERENCES ledger, pdf BLOB, UNIQUE(employee,period), CHECK(maker<>checker)
) STRICT;
CREATE TRIGGER IF NOT EXISTS distinct_transfer BEFORE INSERT ON ledger
WHEN EXISTS(SELECT 1 FROM transfers WHERE reference=NEW.reference)
BEGIN SELECT RAISE(ABORT,'UNIQUE constraint failed: transaction reference'); END;
CREATE TABLE IF NOT EXISTS work(
 ticket TEXT PRIMARY KEY REFERENCES tickets, technician INTEGER NOT NULL REFERENCES users,
 started TEXT, finished TEXT, material TEXT, optical TEXT, port TEXT
) STRICT;
CREATE TABLE IF NOT EXISTS field_jobs(
 id TEXT PRIMARY KEY, technician INTEGER NOT NULL REFERENCES users, category TEXT NOT NULL, location TEXT NOT NULL,
 area TEXT NOT NULL, details TEXT NOT NULL, started TEXT NOT NULL, finished TEXT NOT NULL, verified TEXT,
 reviewer INTEGER REFERENCES users
) STRICT;
CREATE TABLE IF NOT EXISTS evidence(
 id INTEGER PRIMARY KEY, job TEXT NOT NULL, technician INTEGER NOT NULL REFERENCES users,
 content BLOB NOT NULL, created TEXT NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS job_photos ON evidence(job,technician);
CREATE TABLE IF NOT EXISTS network_assets(
 area TEXT NOT NULL, name TEXT NOT NULL, kind TEXT NOT NULL, lat REAL NOT NULL, lon REAL NOT NULL,
 specification TEXT NOT NULL, status TEXT NOT NULL, ports INTEGER NOT NULL, used INTEGER NOT NULL,
 reserved INTEGER NOT NULL, damaged INTEGER NOT NULL, parent TEXT NOT NULL, onu TEXT NOT NULL, alarm TEXT NOT NULL,
 sampled TEXT NOT NULL, PRIMARY KEY(area,name)
) STRICT;
CREATE TABLE IF NOT EXISTS attendance(
 technician INTEGER NOT NULL REFERENCES users, period TEXT NOT NULL, scheduled INTEGER NOT NULL,
 attended INTEGER NOT NULL, leave INTEGER NOT NULL, sick INTEGER NOT NULL, PRIMARY KEY(technician,period)
) STRICT;

CREATE TABLE IF NOT EXISTS chat_reads(
 uid INTEGER NOT NULL REFERENCES users, ticket TEXT NOT NULL REFERENCES tickets,
 lastMessage INTEGER NOT NULL, PRIMARY KEY(uid,ticket)
) STRICT;
CREATE TABLE IF NOT EXISTS chat_sends(
 uid INTEGER NOT NULL REFERENCES users, request TEXT NOT NULL,
 ticket TEXT NOT NULL REFERENCES tickets, message INTEGER NOT NULL, PRIMARY KEY(uid,request)
) STRICT;
CREATE INDEX IF NOT EXISTS tickets_service ON tickets(customer,created);
CREATE TABLE IF NOT EXISTS retired_demo_accounts(
 uid INTEGER PRIMARY KEY REFERENCES users
) STRICT;

-- Retain only actual readings. A new value in the same minute replaces the
-- previous reading in that slot, retaining the original measurement time.
CREATE TABLE IF NOT EXISTS service_samples(
 customer TEXT NOT NULL REFERENCES customers, source TEXT NOT NULL CHECK(source IN ('collector','field')),
 slot INTEGER NOT NULL, at INTEGER NOT NULL, rx REAL, temp REAL, ppp TEXT NOT NULL, optic TEXT NOT NULL,
 deviceUptime INTEGER,sessionUptime INTEGER,maintenance INTEGER NOT NULL,
 PRIMARY KEY(customer,source,slot)
) STRICT;
CREATE INDEX IF NOT EXISTS service_age ON service_samples(at);
CREATE TABLE IF NOT EXISTS router_samples(
 site TEXT NOT NULL, name TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('rx','tx','uptime')),
 slot INTEGER NOT NULL, at INTEGER NOT NULL, value REAL NOT NULL,
 PRIMARY KEY(site,name,kind,slot)
) STRICT;
CREATE TABLE IF NOT EXISTS core_samples(
 site TEXT NOT NULL, name TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('cpu','ram','swap','disk','load1','load5','load15')),
 slot INTEGER NOT NULL, at INTEGER NOT NULL, value REAL NOT NULL,
 PRIMARY KEY(site,name,kind,slot)
) STRICT;
CREATE INDEX IF NOT EXISTS core_age ON core_samples(at);
CREATE INDEX IF NOT EXISTS router_age ON router_samples(at);
CREATE TRIGGER IF NOT EXISTS clear_binding_samples AFTER UPDATE OF pppoe,area ON customers
WHEN OLD.pppoe IS NOT NEW.pppoe OR OLD.area IS NOT NEW.area
BEGIN
 DELETE FROM service_samples WHERE customer=NEW.id;
 DELETE FROM metrics WHERE customer=NEW.id;
END;

CREATE TABLE IF NOT EXISTS maintenance_windows(
 id TEXT PRIMARY KEY, area TEXT NOT NULL, customer TEXT REFERENCES customers, starts TEXT NOT NULL, ends TEXT NOT NULL,
 reason TEXT NOT NULL, maker INTEGER NOT NULL REFERENCES users, cancelled TEXT, CHECK(starts<ends)
) STRICT;
CREATE INDEX IF NOT EXISTS windows_area ON maintenance_windows(area,ends);
CREATE TABLE IF NOT EXISTS chat_photos(
 message INTEGER PRIMARY KEY, ticket TEXT NOT NULL REFERENCES tickets, content BLOB NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS chat_photo_ticket ON chat_photos(ticket);
CREATE TABLE IF NOT EXISTS work_queue(
 id INTEGER PRIMARY KEY, channel TEXT NOT NULL, event TEXT NOT NULL, entity TEXT NOT NULL,
 attempts INTEGER NOT NULL DEFAULT 0, due INTEGER NOT NULL DEFAULT 0, lease TEXT,
 failure TEXT, delivered TEXT, UNIQUE(channel,event)
) STRICT;
CREATE INDEX IF NOT EXISTS waiting_jobs ON work_queue(channel,delivered,due);
CREATE TABLE IF NOT EXISTS heartbeat(
 job TEXT PRIMARY KEY, checked INTEGER NOT NULL, success INTEGER, failure TEXT
) STRICT;
CREATE TABLE IF NOT EXISTS approvals(
 id TEXT PRIMARY KEY, action TEXT NOT NULL, target TEXT NOT NULL, reason TEXT NOT NULL,
 maker INTEGER NOT NULL REFERENCES users, created TEXT NOT NULL, checker INTEGER REFERENCES users,
 decided TEXT, decision TEXT, result TEXT, CHECK(maker<>checker)
) STRICT;
CREATE UNIQUE INDEX IF NOT EXISTS one_pending_request ON approvals(target) WHERE decision IS NULL;
CREATE TABLE IF NOT EXISTS closed_months(period TEXT PRIMARY KEY, approval TEXT NOT NULL REFERENCES approvals) STRICT;
CREATE TABLE IF NOT EXISTS reversals(
 original TEXT PRIMARY KEY REFERENCES ledger, entry TEXT UNIQUE NOT NULL REFERENCES ledger,
 approval TEXT UNIQUE NOT NULL REFERENCES approvals
) STRICT;
CREATE TABLE IF NOT EXISTS slip_history(
 slip TEXT NOT NULL REFERENCES payroll, version INTEGER NOT NULL,
 snapshot TEXT NOT NULL, pdf BLOB, reason TEXT NOT NULL, editor INTEGER NOT NULL REFERENCES users,
 created TEXT NOT NULL, action TEXT NOT NULL, PRIMARY KEY(slip,version)
) STRICT;
CREATE TABLE IF NOT EXISTS void_slips(slip TEXT PRIMARY KEY REFERENCES payroll) STRICT;
CREATE TABLE IF NOT EXISTS cash_imports(
 entry TEXT PRIMARY KEY REFERENCES ledger, source TEXT NOT NULL, area TEXT NOT NULL
) STRICT;
CREATE TRIGGER IF NOT EXISTS enqueue_cash AFTER INSERT ON ledger
BEGIN INSERT INTO work_queue(channel,event,entity) VALUES('sheets',NEW.id,NEW.id) ON CONFLICT DO NOTHING; END;
CREATE TRIGGER IF NOT EXISTS enqueue_notice AFTER INSERT ON notices
BEGIN INSERT INTO work_queue(channel,event,entity) VALUES('notice',NEW.event,NEW.event) ON CONFLICT DO NOTHING; END;
CREATE TRIGGER IF NOT EXISTS lock_ledger_INSERT BEFORE INSERT ON ledger
WHEN EXISTS(SELECT 1 FROM closed_months WHERE period=substr(NEW.date,1,7)) BEGIN SELECT RAISE(ABORT,'Period is closed'); END;
CREATE TRIGGER IF NOT EXISTS lock_ledger_UPDATE BEFORE UPDATE ON ledger
WHEN EXISTS(SELECT 1 FROM closed_months WHERE period=substr(OLD.date,1,7)) OR EXISTS(SELECT 1 FROM closed_months WHERE period=substr(NEW.date,1,7)) BEGIN SELECT RAISE(ABORT,'Period is closed'); END;
CREATE TRIGGER IF NOT EXISTS lock_ledger_DELETE BEFORE DELETE ON ledger
WHEN EXISTS(SELECT 1 FROM closed_months WHERE period=substr(OLD.date,1,7)) BEGIN SELECT RAISE(ABORT,'Period is closed'); END;
CREATE TRIGGER IF NOT EXISTS lock_transfers_INSERT BEFORE INSERT ON transfers
WHEN EXISTS(SELECT 1 FROM closed_months WHERE period=substr(NEW.date,1,7)) BEGIN SELECT RAISE(ABORT,'Period is closed'); END;
CREATE TRIGGER IF NOT EXISTS lock_transfers_UPDATE BEFORE UPDATE ON transfers
WHEN EXISTS(SELECT 1 FROM closed_months WHERE period=substr(OLD.date,1,7)) OR EXISTS(SELECT 1 FROM closed_months WHERE period=substr(NEW.date,1,7)) BEGIN SELECT RAISE(ABORT,'Period is closed'); END;
CREATE TRIGGER IF NOT EXISTS lock_transfers_DELETE BEFORE DELETE ON transfers
WHEN EXISTS(SELECT 1 FROM closed_months WHERE period=substr(OLD.date,1,7)) BEGIN SELECT RAISE(ABORT,'Period is closed'); END;
CREATE TRIGGER IF NOT EXISTS lock_payroll_INSERT BEFORE INSERT ON payroll
WHEN EXISTS(SELECT 1 FROM closed_months WHERE period=NEW.period) BEGIN SELECT RAISE(ABORT,'Period is closed'); END;
CREATE TRIGGER IF NOT EXISTS lock_payroll_UPDATE BEFORE UPDATE ON payroll
WHEN EXISTS(SELECT 1 FROM closed_months WHERE period=OLD.period) OR EXISTS(SELECT 1 FROM closed_months WHERE period=NEW.period) BEGIN SELECT RAISE(ABORT,'Period is closed'); END;
CREATE TRIGGER IF NOT EXISTS lock_payroll_DELETE BEFORE DELETE ON payroll
WHEN EXISTS(SELECT 1 FROM closed_months WHERE period=OLD.period) BEGIN SELECT RAISE(ABORT,'Period is closed'); END;
CREATE TRIGGER IF NOT EXISTS lock_invoices_INSERT BEFORE INSERT ON invoices
WHEN EXISTS(SELECT 1 FROM closed_months WHERE period=NEW.period) BEGIN SELECT RAISE(ABORT,'Period is closed'); END;
CREATE TRIGGER IF NOT EXISTS lock_invoices_UPDATE BEFORE UPDATE ON invoices
WHEN EXISTS(SELECT 1 FROM closed_months WHERE period=OLD.period) OR EXISTS(SELECT 1 FROM closed_months WHERE period=NEW.period) BEGIN SELECT RAISE(ABORT,'Period is closed'); END;
CREATE TRIGGER IF NOT EXISTS lock_invoices_DELETE BEFORE DELETE ON invoices
WHEN EXISTS(SELECT 1 FROM closed_months WHERE period=OLD.period) BEGIN SELECT RAISE(ABORT,'Period is closed'); END;
CREATE TRIGGER IF NOT EXISTS lock_bill_payments_INSERT BEFORE INSERT ON bill_payments
WHEN EXISTS(SELECT 1 FROM closed_months WHERE period=NEW.period) BEGIN SELECT RAISE(ABORT,'Period is closed'); END;
CREATE TRIGGER IF NOT EXISTS lock_bill_payments_UPDATE BEFORE UPDATE ON bill_payments
WHEN EXISTS(SELECT 1 FROM closed_months WHERE period=OLD.period) OR EXISTS(SELECT 1 FROM closed_months WHERE period=NEW.period) BEGIN SELECT RAISE(ABORT,'Period is closed'); END;
CREATE TRIGGER IF NOT EXISTS lock_bill_payments_DELETE BEFORE DELETE ON bill_payments
WHEN EXISTS(SELECT 1 FROM closed_months WHERE period=OLD.period) BEGIN SELECT RAISE(ABORT,'Period is closed'); END;
CREATE TRIGGER IF NOT EXISTS lock_attendance_INSERT BEFORE INSERT ON attendance
WHEN EXISTS(SELECT 1 FROM closed_months WHERE period=NEW.period) BEGIN SELECT RAISE(ABORT,'Period is closed'); END;
CREATE TRIGGER IF NOT EXISTS lock_attendance_UPDATE BEFORE UPDATE ON attendance
WHEN EXISTS(SELECT 1 FROM closed_months WHERE period=OLD.period) OR EXISTS(SELECT 1 FROM closed_months WHERE period=NEW.period) BEGIN SELECT RAISE(ABORT,'Period is closed'); END;
CREATE TRIGGER IF NOT EXISTS lock_attendance_DELETE BEFORE DELETE ON attendance
WHEN EXISTS(SELECT 1 FROM closed_months WHERE period=OLD.period) BEGIN SELECT RAISE(ABORT,'Period is closed'); END;
