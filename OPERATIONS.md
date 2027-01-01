# Preventix UAT · Operations walkthrough

Use synthetic accounts and test payments. This release does not change network devices, call a billing provider or send real WhatsApp messages in the demo.

## Metrotech dev 2117

Run the existing deployment script from a clean feature/secure-access-uat checkout. It keeps the previous data directory and checks the release manifest. A new private owner credential is created on the VM in `~/.local/share/aryanet-preventix-2117/owner.txt`. Six standard demo accounts remain. The old checker@demo.test login is disabled on upgrade and prior reviews remain attributed to its original ID. Use a separate named Finance account for independent review. In this demo only, Admin can grant payroll access when creating the second Finance account. The preconfigured Finance account already has this permission. In shared UAT, use the server commands below.

Owner can inspect all areas across sales, billing, payroll, attendance, tickets, network operations and Chat. Owner has no operational write access. Audit events for sensitive reads and sign-in still apply. Only the isolated demo shows a simulated customer code after the password step.

Existing subscriptions retain their historical one-time arrangements. No old payments are automatically converted into new fee liabilities. Test data for four network sites is provisioned for the demo NOCC area on the first owner setup. Existing assets are left alone.

## Sales and collections

1. Sales or External sales submits an application for an active plan. A representative can also create a revocable referral link and share it via WhatsApp. The recipient must be able to reach the same HTTPS origin. Keep the single-client restriction on 2117. Do not share the demo with real customers.
2. Admin opens Coverage review, checks capacity and records a reason. Approval requires an appointment date and creates one installation ticket. A rejection remains in activity totals. The public referral form accepts applications only. It cannot activate a service. Review suspected duplicates or spam before using activity for incentives.
3. NOCC assigns a technician. The technician starts work and submits a report. NOCC verifies completion. The service is then activated and receives its first invoice.
4. In Finance, choose one invoice to record payment. Select any additional unpaid months on the same service covered by the transfer. The total must match. The ledger stores separate allocations under the transfer reference and suffixed references in one database transaction.
5. A second Finance user reconciles each receipt. Pay cleared entitlements through Sales fees. Payout writes its own cash entry. A submitted or rejected application alone never earns a fee.

New approved services earn Rp25,000 per paid invoice period, months 1 through 12 following the activation month. An unpaid period is held. A catch-up payment does not extend the window. A payment received after month 12 for an otherwise eligible period stays on policy hold. The first collected invoice triggers acquisition eligibility. First through fourth acquisitions in the same month earn Rp75,000 each. The fifth adds Rp200,000 to bring the total to Rp500,000. Each subsequent one adds Rp100,000. No automated clawbacks, referral splits or coordinator bonuses. Approve those policies separately.

## Finance

Monthly report follows invoice periods for receivables and payment dates for cash. Operational cash uses the exact cashier or custodian name for cash entries and internal transfers. Transfers affect balances without creating new revenue. Use stable names. Check opening balances before migration. Monthly bills are fixed templates starting in the selected period. Never post a second generic salary bill for payments already entered through Payroll.

An authorized Finance officer prepares a payslip for one employee ID and month. A different authorized officer approves. Print the private PDF after approval. Record the payment separately. There is no automated bank transfer. Review errors in test slips before approval. Use the correction controls below before recording salary payments.

## Field work and performance

NOCC can import local JSON snapshots by area in Network map. Use the in-app example format. Supported types are Server, OLT, ODC and ODP. Parent is the upstream asset name in that area. ONU and alarm text are optional. Coordinates are geographic and the display has no external tile provider. An OLT sample is flagged stale after five minutes. There is no polling or device configuration. Technicians see areas with an open assignment.

Start work records the server time. Submitting for review records the finish time. Field reports accept standalone tasks with start and finish in WIB. Attach photos before verification. The app resizes photos, re-encodes them and stores private JPEGs in SQLite. Allow up to four per job.

Only Owner receives the Performance response. In Finance, a payroll-authorized user imports attendance under Attendance as rows without a header. Each row contains technician ID, scheduled days, attended days, approved leave and certified sick days. The import is atomic. Use the technician ID shown in Attendance. Missing data is excluded and technical scores require 80% weight coverage. This is a draft KPI model. SLA uses creation to technician submission, repeats use the same customer and normalized cause within 30 days after closure, and installation timing uses the approved date. An open repeat window is flagged. Ticket completeness uses photo, material, optical reading, port and resolution. Verified standalone jobs count individually. Historical work lacking evidence needs review. Sales and Finance have activity indicators only until weights and targets are approved.

## Network history

Monitoring separates collector readings from NOCC field observations. Monitoring displays all available metrics together. Use one time window for all charts. Select a device or service only to switch context. Expand Network devices for the inventory. The Zabbix section shows RX, TX, uptime and optional core metrics by item clock. NOCC sees its configured area and site. A technician needs an open assignment to the service. Router visibility also requires exactly one mapped NOCC site for that area. Owner can inspect all sites. The demo excludes synthetic device values from charts. Record a field sample on an active service and select Field log to test the graph.

In writable UAT, the existing collector endpoint and Zabbix poller retain the latest measurement in each minute over 24 hours. The visible chart checks every 15 seconds. Zabbix polls once per minute. Missing values and gaps over five minutes break a line. Field entries are separate points. Verify item IDs, units, timestamps, customer bindings, storage capacity and loss of connectivity against the actual devices before rollout.

## Customer service and data

Customers, Admin and the assigned area NOCC use Chat. Owner can read messages. Each ticket has its own thread. The visible Chat checks for updates every five seconds. A single check means the server accepted a message. Internal work details stay separate. Active chat remains available through closure plus 90 days. The archive runs at startup and hourly. Authorized support can read archived messages. Customer access ends at the cutoff. The archive lives in the same database and does not replace independent backups. Arrange separate off-host backups and restore tests before production. The first authorized download stores an invoice or receipt PDF using its original billing snapshot. Reprinting does not create transactions.

## Shared UAT setup

Use staff MFA for shared access. A trusted server operator runs the following commands in the application directory inside UAT with the staff MFA file configured. Provide the owner password through private standard input. Never pass a password as a command argument.

```sh
node server/onboard.js owner OWNER_EMAIL
node server/onboard.js grant-payroll FIRST_FINANCE_EMAIL
node server/onboard.js grant-payroll SECOND_FINANCE_EMAIL
node server/onboard.js revoke-payroll FINANCE_EMAIL
```

Set WA_OTP_URL and WA_OTP_TOKEN only after verifying the provider adapter. The adapter must accept an authenticated HTTPS POST with JSON fields to, code and expiresIn and return 2xx only for accepted deliveries. Use an authorized authentication template and disable payload logging. The code expires in five minutes, has five attempts, and is invalidated on resend. Without an adapter UAT customer login stays closed. Demo delivery never calls the adapter.

Provider integration, real OLT collection, operational reconciliation with Beatcom, paid salary adjustments, archive retention and the independent backup process need validation before any live cutover.

## Daily work and escalation

Use the identity assigned to you. Record the service, task or transaction ID, time in WIB, expected result and observed result in each escalation. Never include passwords, verification codes, provider keys, complete payroll or unredacted customer photos in a group message.

| Account | Start here | When something goes wrong |
|---|---|---|
| Sales | Submit an application, follow its status and review Overdue accounts. Verify collections with Finance. | Send the application ID to Admin. Never resubmit a blocked service to force activation. |
| External sales / Partner | Use Applications to generate a referral link. Verify the intended customer and location. | Replace a disclosed link. Refer collection questions to internal Sales. |
| Admin | Check network capacity, schedule or reject the installation and record the reason. Use Service tickets for manual incidents. | Verify a possible match against the displayed service IDs. Enter a reason only for a genuinely separate service. Escalate unresolved identity conflicts to Finance. |
| NOCC | Review Monitoring, assign work by area, confirm field evidence, verify completion and reply in Chat. | For a shared interruption, coordinate with the network lead before closing individual tickets. |
| Technician | Start the assigned job, capture evidence, submit a resolution and wait for verification. Use Field reports for independent tasks. | Confirm the assignment with NOCC if the map or device history is unavailable. |
| Customer | Sign in, open My tickets, report an issue and follow Chat. Download invoices from My invoices. | Contact support for lost phone access. Never send a verification code through Chat. |
| Finance | Register services, record payments from invoices, review cash, and use a second Finance account for independent checks. | Freeze disputed payouts. Compare the original reference and receipt before requesting a reversal. |
| Finance with payroll | Import attendance. Prepare and independently approve slips before recording payment. | Use Payroll → Revisions & cancellations for unpaid slips. Escalate paid corrections for a separate adjustment. |
| Owner | Review Dashboard, Performance and System health. Use each card to open the underlying records. | Refer policy decisions and operational corrections to the responsible lead. Owner cannot approve or post entries. |

**Duplicate checks.** A normalized phone and matching installation location, a duplicate PPPoE account, or the same contact and name at an empty address in one area block registration. Similar contact or site details prompt review. A match never merges or removes a customer. Public submissions remain pending until private review.

**Maintenance.** In Monitoring, choose Scheduled maintenance, confirm scope (all services in your area or a specific service), enter the start and end in WIB and the reason. Measurements continue during the window. Automatic incidents and their notifications are suppressed. A new outage needs fresh corroborating samples after the window. Cancel early when work ends. Existing tickets and manual reports remain available.

**Ticket evidence.** Choose the paperclip, select a JPEG, PNG or WebP up to 12 MB and review the preview. Click the preview to remove it. Send with or without text. The browser resizes the photo and the server validates and re-encodes it. Up to 12 photos are accepted per ticket. Ticket permissions and the 90-day customer cutoff apply to photos. Enable alerts only on a trusted device. Generic notifications use browser permission while a tab remains open. Background tabs may poll more slowly. Closed browsers do not receive push notifications.

## Finance controls

1. Open Cash flow → Import cash history. Download the template. Save as UTF-8 CSV with comma or semicolon separators. Use one record per line, YYYY-MM-DD dates, a signed integer amount in rupiah, the channel, cashier, category and a stable unique reference. NAME and AREA are optional. A/N is accepted instead of ACCOUNT HOLDER OR CASHIER. Keep INVOICE empty. Use the invoice workflow for live settlement.
2. Preview the count, net and every row. Check the period, references and account against the source. Correct errors and reselect the file. Confirm once. Any invalid or duplicate reference aborts the entire batch. Changing a reference can defeat duplicate detection. Reconcile independently before closing.
3. In Monthly report, expand Profit & loss. The cash-basis report groups recorded receipts and expenses, including payroll, installation, commissions and upstream costs. Check Other before exporting. Book BHP, USO and tax as actual amounts. No percentage, accrual or tax policy is assumed. A reversal offsets its original category on the approval date.
4. For a full cash correction, the original recorder should open Cash flow → Refunds & reversals, select the entry and give a reason. Another officer verifies the evidence and approves or rejects. Approval posts a linked counter-entry once. It does not transfer money, erase the original or rebill the service. Refunded subscription fees go on hold. Do not reverse a linked bill, salary or paid commission here. Escalate those to the Finance lead.
5. Revisions preserve earlier amounts, creator, reviewer, generated PDF where available, editor and reason. A revised slip requires fresh approval. A cancellation retires the unpaid slip for that employee and period. Verify the employee ID first.
6. For a past month, resolve pending reversals and reconcile every entry. Request Close in Monthly report. Another Finance user approves. Locked postings, attendance, invoices, transfers and payslips cannot be changed. Reopen requires a reason and a separate decision. After correction, reconcile and close again.

## UAT monitoring, recovery and delivery

- A writable persistent UAT server checks jobs every minute. Admin and Owner can inspect System health. The public health probe returns only an OK flag. If it fails, check the application, storage, database and timestamps before retrying. Pause imports and billing changes until the failure is understood. Escalate downtime or a failed restore to the VM operator and Owner.
- Automatic SQLite online backup runs on the first check of each WIB day. Default retention is seven validated snapshots under data/backups. BACKUP_KEEP accepts 1–90. Use a private directory with mode 0700. For separate storage, mount the approved directory at /app/data/backups with the container account as owner. Backups contain private data. Restrict access and use protected storage. A same-volume snapshot cannot protect against loss of the host.
- Test restores in an isolated empty directory with the matching application version. Copy only the selected snapshot as data/preventix.sqlite. Disable external connectors. Open in preview, check integrity, foreign keys, balances, receipt counts, sample attachments and permissions. Never mix old WAL files into the restore. Record duration and discrepancies before any switchover. Keep the original data intact. Schema version 3 requires the corresponding release or a matching pre-upgrade snapshot for rollback.
- Optional ALERT_URL and ALERT_TOKEN enable a dedicated HTTPS endpoint for failure and recovery. It receives key, token and status and must acknowledge with a JSON key equal to the request key. Run node deploy/check-health.mjs independently every minute on a monitoring host with Node 24 and project dependencies. Configure HEALTH_URL and the same alert settings privately. A nonzero exit indicates a failed probe. Deduplicate on key at the receiver. Simulate a stopped staging instance and confirm delivery before relying on alerts.
- For the optional one-way mirror, create a separate restricted Google spreadsheet with an empty PreventixCash tab. Install deploy/cash-mirror.gs in a dedicated Apps Script project. Set DOCUMENT_ID and a random TOKEN of at least 32 characters in Script Properties. Use an approved HTTPS deployment reachable by the server. Set SHEETS_URL and SHEETS_TOKEN privately in writable UAT only. Enabling it queues all existing ledger entries. Test with synthetic transactions first. Never point this at the outstanding tracker. The receiver locks writes and updates by transaction ID. Do not sort, edit or remove IDs manually.
- Each delivery has a durable key and lease. Temporary failures retry with increasing delays. After eight unsuccessful attempts inspect the destination and its permissions, then use Admin → System health → Retry failures. The remote receiver must deduplicate retries after a lost acknowledgement. Message drafts remain disabled for external delivery. Demo 2117 never runs external delivery or the persistent backup scheduler.

## Compact Monitoring on 2117

The opt-in VM panel shows actual Linux counters alongside the isolated demo. Only Owner and the demo North POP scope can see these aggregate readings. A technician must have an open assignment in an area mapped to that site alone. Keep the demo IP restriction in place.

After updating the checkout, run these commands as the regular deployment user on metrotech-dev-2117. The existing two-service lab must be running. Use `bash deploy/zabbix.sh up` first if stopped.

```bash
bash deploy/zabbix.sh pulse
bash deploy/dev2117.sh monitor
bash deploy/dev2117.sh status
```

The first pulse setup recreates only the lab server container. It leaves PostgreSQL running. The existing health check writes a Unix timestamp on success to a single file in the private lab directory. The Preventix deployment restarts the demo and clears sessions. It preserves the existing network settings and requests only read-only mounts for that timestamp, four kernel counters and two byte counters from the primary IPv4 interface. No Docker socket, database access, private keys or additional listeners are shared. Missing checks after one minute show a warning.

In Monitoring, the VM panel samples every 15 seconds. CPU and traffic require two readings. Memory uses total minus available. Disk reflects the filesystem containing the app data. VM history lives in memory for up to 24 hours and starts over on restart. A dropped sample or counter reset leaves a gap. The Zabbix heartbeat indicates engine health only. VM counters come directly from Linux. Router traffic remains separate. If the primary NIC changes, rerun monitor. Use `bash deploy/dev2117.sh unmonitor` to remove all metric mounts on the next restart of the demo. Standard deployments otherwise preserve the selected mode.

In writable UAT, optional numeric Zabbix item IDs on each ZABBIX_ROUTERS mapping add core charts. Use cpu, ram, swap and disk for utilization percentages (0–100 with unit %), and load1, load5 and load15 for unitless load averages. Keep the mandatory uptime, rx and tx assignments. Use distinct items from one host. Omit unsupported metrics. Validate the mapping with deploy/verify-zabbix.mjs before rollout.

## Private Zabbix engine lab

Run this separately from Preventix. The lab starts only PostgreSQL 16 and Zabbix Server 7.0. Its Docker bridge is internal. No host ports, dashboard, API, device routes or customer data are required. The trapper listens on the container loopback only. The isolated 2117 demo never reads this database. The optional pulse only exports the successful health check time. Never add an external route or expose a frontend on the lab database. A fresh Zabbix installation has initial application credentials that must be replaced before any wider access.

From the repository on a Linux Docker Compose v2+ host as the normal deployment user, run

```bash
bash deploy/zabbix.sh check
bash deploy/zabbix.sh up
bash deploy/zabbix.sh status
bash deploy/zabbix.sh stop
```

- **check** reads current host capacity. The lab policy reserves a minimum 448 MiB outside the two container limits of 320 MiB each and requires 3 GiB of free Docker storage. These are trial limits for an idle engine. They do not establish production capacity. Check existing swap pressure and workload before starting.
- **up** pulls the two official images on first use, saves their digests and generates independent database secrets. PostgreSQL initializes a dedicated database and a non-superuser engine role. Existing state is reused. If the new start fails its health check, the script stops only these lab services. If Docker has removed a pinned image, pull that same digest from the private images.env file before retrying. A partially initialized database requires inspection before retry.
- **status** requires two healthy services, no host bindings, the expected schema version, a restricted database role and an active node heartbeat within 30 seconds. Look for ZABBIX_ENGINE_OK. This proves engine startup only. No sample values are synthesized.
- **stop** releases the services and keeps the named volume. The lab does not auto-start at reboot. Preserve aryanet-zabbix-lab_pgdata and the private directory ~/.local/share/aryanet-zabbix-lab together. Do not share that directory. The 0700 directory protects the files mounted for the image users. Never copy them into the repository. Check storage over time. Do not use this trial on a production workload.

If startup fails, use the following read-only command locally and review errors without sharing raw logs.

```bash
sudo docker compose --env-file "$HOME/.local/share/aryanet-zabbix-lab/images.env" -p aryanet-zabbix-lab -f deploy/zabbix/compose.yaml logs --tail=60 postgres server
```

### Verify a future device mapping

Before UAT, arrange a separate approved monitoring environment with private device access, changed initial application credentials, scoped host permissions and a trusted HTTPS Zabbix frontend for the JSON-RPC API. Keep Preventix as the user interface. Configure the three ZABBIX variables from README.md in a trusted server-side environment with a read-only token. Never point Preventix at PostgreSQL or port 10051. On a Node 24 checkout with project dependencies installed, run

```bash
node deploy/verify-zabbix.mjs
```

This one-shot item.get check uses only the configured IDs. It reports router positions in configuration order, observed sample ages and validation issues. It rejects missing or unsupported values, mixed hosts, reused metric IDs within a router, conflicting units, nonnumeric types, samples older than 300 seconds or clocks over 30 seconds ahead. Confirm uptime in seconds, RX/TX rates in bits per second and direction against the actual router and interface. A matching unit label cannot prove the underlying counter conversion. Compare the field timestamps before enabling UAT ingestion. No devices or Preventix records are changed by this check.

## Multi-site monitoring

Open **Monitoring → Infrastructure**. Select a server or VM to see its charts. Select an OLT, then a PON port to see authorized ONUs. Selecting a linked active customer opens service history. Site and type filters appear when there are multiple choices. Counts follow filters and permissions. The 2117 demo uses a labeled inventory only. Its local VM graphs and field logs remain separate. Never supply Zabbix credentials to 2117.

### Add a device in persistent UAT

1. Register the host and items in the approved private Zabbix instance. Choose the appropriate vendor template and normalize values upstream. Preventix reads only explicitly mapped items over HTTPS. There is no automatic discovery, device control or mass ticket creation.
2. Start with [the example inventory](deploy/zabbix/inventory.example.json). The IDs, bindings and capacity are illustrative. Keep only the entries you need and replace all example values. To start with one server, use just the first object inside the array. Keep the real inventory outside Git and the web root. Protect it as customer data.
3. Use the existing ZABBIX_URL and limited read token. Set exactly one inventory source. ZABBIX_ROUTERS accepts inline JSON. For larger inventories set ZABBIX_INVENTORY_FILE to the absolute path of the JSON file and leave ZABBIX_ROUTERS empty. When using Compose add `-f compose.inventory.yaml` after the base and existing overlays. The file must be readable by the app user. The mount is read-only.
4. With environment variables loaded in the trusted host shell, run `node deploy/verify-zabbix.mjs`. It checks the actual API without modifying the database. Compare site, device identity, service bindings, units, timestamps, upstream normalization and interface direction with field records. A successful metadata check alone cannot establish the correct customer or vendor-specific codes.
5. After approval, recreate only the UAT app with the same overlays. Check the affected site, role restrictions and sample freshness. Revert to the last verified inventory and recreate the app to roll back. No schema migration is required.

### Mapping rules

- The current limit is 100 top-level devices per inventory. PONs and ONUs are nested and do not consume this count. Each OLT accepts up to 256 ports and each port up to 256 ONU entries within its declared capacity. These are validation limits, not throughput guarantees. Keep the input under four million characters and measure API latency and storage before scaling. Batches use up to 500 item IDs with a 30 second total timeout. A failed request leaves the prior snapshot to age out.
- Use unique stable device names, Zabbix host IDs and metric item IDs. Keep names stable because chart history uses site and name. Do not reuse a name for different hardware within the 24 hour history window. A site must match its NOCC assignment exactly. Existing untyped routers remain supported. Typed devices require hostid, kind (Server, VM, Router, Switch or OLT), uptime in seconds and rx and tx in bits per second. Optional vendor and model are labels. A VM may link to a Server in the same site using parent. Use decimal strings for Zabbix IDs.
- Optional availability and PON status are numeric, unitless, 1 for up and 0 for down. ONU status is numeric, unitless, 1 for online, 0 for offline and 2 for LOS. Do not assume these codes match raw hardware. Optical RX uses dBm. The mapped items for each OLT, including its ONUs, must belong to that OLT host. Missing, invalid or old status values become Unknown after at most five minutes. Current indicates recent base samples when availability is unmapped. It does not confirm reachability. Offline totals include LOS once. Port and ONU details show the latest snapshot only.
- PON names are unique per OLT. Use unique ONU serials and at most one binding per service ID. Use the customer record ID, never a phone number or a password. Owner sees all sites read-only. NOCC sees its site with unbound ONUs and services in its area. Technicians see devices only for unambiguously assigned sites and ONU details only for open assigned service tickets. Capacity is omitted for restricted views. Never infer free slots from partial counts.
