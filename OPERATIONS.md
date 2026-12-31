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

An authorized Finance officer prepares a payslip for one employee ID and month. A different authorized officer approves. Print the private PDF after approval. Record the payment separately. There is no automated bank transfer. Review errors in test slips before approval. This version does not support reversal or correction workflows.

## Field work and performance

NOCC can import local JSON snapshots by area in Network map. Use the in-app example format. Supported types are Server, OLT, ODC and ODP. Parent is the upstream asset name in that area. ONU and alarm text are optional. Coordinates are geographic and the display has no external tile provider. An OLT sample is flagged stale after five minutes. There is no polling or device configuration. Technicians see areas with an open assignment.

Start work records the server time. Submitting for review records the finish time. Field reports accept standalone tasks with start and finish in WIB. Attach photos before verification. The app resizes photos, re-encodes them and stores private JPEGs in SQLite. Allow up to four per job.

Only Owner receives the Performance response. In Finance, a payroll-authorized user imports attendance under Attendance as rows without a header. Each row contains technician ID, scheduled days, attended days, approved leave and certified sick days. The import is atomic. Use the technician ID shown in Attendance. Missing data is excluded and technical scores require 80% weight coverage. This is a draft KPI model. SLA uses creation to technician submission, repeats use the same customer and normalized cause within 30 days after closure, and installation timing uses the approved date. An open repeat window is flagged. Ticket completeness uses photo, material, optical reading, port and resolution. Verified standalone jobs count individually. Historical work lacking evidence needs review. Sales and Finance have activity indicators only until weights and targets are approved.

## Network history

Monitoring separates collector readings from NOCC field observations. Network devices shows Zabbix RX, TX and uptime by item clock. NOCC sees its configured area and site. A technician needs an open assignment to the service. Router visibility also requires exactly one mapped NOCC site for that area. Owner can inspect all sites. The demo excludes synthetic device values from charts. Record a field sample on an active service and select Field log to test the graph.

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

Provider integration, real OLT collection, operational reconciliation with Beatcom, salary corrections, archive retention and the independent backup process need validation before any live cutover.
