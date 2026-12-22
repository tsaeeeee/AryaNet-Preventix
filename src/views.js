import { fmt, rp, duration, sum, labelFor, month } from './format.js'
import {
  LayoutDashboard,
  Users,
  ReceiptText,
  Wallet,
  ClipboardList,
  RadioTower,
  Router,
  NotebookText,
  BadgePercent,
  MessagesSquare,
  ShieldCheck,
  History,
} from '@lucide/vue'
const fin = ['Finance'],
  ops = ['NOCC'],
  all = [...fin, 'Sales']
export const pages = [
  ['Service', 'My service', RadioTower, ['Customer'], 'Account'],
  ['Invoice', 'My invoices', ReceiptText, ['Customer'], 'Account'],
  [
    'MyTickets',
    'My tickets',
    ClipboardList,
    ['Customer'],
    'Account',
    'Report an issue',
    'complaint',
  ],
  ['Assignments', 'My assignments', ClipboardList, ['Teknisi'], 'Field work'],

  [
    'Dashboard',
    'Dashboard',
    LayoutDashboard,
    fin,
    'Main',
    'New customer',
    'customer',
  ],
  ['Customers', 'Customers', Users, all, 'Main', 'New customer', 'customer'],
  [
    'Invoices',
    'Invoices',
    ReceiptText,
    fin,
    'Finance',
    'Issue invoices',
    'cycle',
  ],
  ['Cash', 'Cash flow', Wallet, fin, 'Finance', 'Record transaction', 'cash'],
  [
    'Tickets',
    'Service tickets',
    ClipboardList,
    ops,
    'Operations',
    'New ticket',
    'newTicket',
  ],
  [
    'Monitor',
    'Monitoring',
    RadioTower,
    ops,
    'Operations',
    'Record sample',
    'observation',
  ],
  ['Router', 'Network devices', Router, ops, 'Operations'],
  [
    'Reports',
    'Technical reports',
    NotebookText,
    ops,
    'Operations',
    'New report',
    'report',
  ],
  [
    'Sales',
    'Sales & commissions',
    BadgePercent,
    [...fin, 'Sales'],
    'Operations',
    'New customer',
    'customer',
  ],
  [
    'Notifications',
    'Notifications',
    MessagesSquare,
    [...fin, ...ops],
    'System',
  ],
  [
    'Accounts',
    'User accounts',
    ShieldCheck,
    ['Admin'],
    'System',
    'Add account',
    'user',
  ],
  [
    'Plans',
    'Plan catalog',
    ReceiptText,
    ['Admin'],
    'System',
    'Add plan',
    'plan',
  ],
  ['Log', 'Activity log', History, ['Admin'], 'System'],
]
export function view(db, page) {
  const {
    customers,
    invoices,
    ledger,
    users,
    tickets,
    metrics,
    reports,
    sales,
    notices,
    audit,
  } = db
  const people = Object.fromEntries(users.map((u) => [u.id, u.name]))
  const clients = Object.fromEntries(customers.map((c) => [c.id, c]))
  const customer = (id) => clients[id]?.name || id
  const table = (columns, rows, summary = [], note = '') => ({
    columns,
    rows,
    summary,
    note,
  })
  const row = (item, cells, status, form, action, other = '') => ({
    item,
    cells,
    status,
    form,
    action,
    other,
  })
  const active = customers.filter((c) => c.state === 'Aktif')
  switch (page) {
    case 'Service':
      return table(
        ['Service ID', 'Customer', 'Plan', 'Monthly fee', 'Status'],
        customers.map((c) =>
          row(
            c,
            [c.id, c.name, c.plan, rp(c.price), labelFor(c.state)],
            labelFor(c.state),
          ),
        ),
        [
          [
            'Outstanding balance',
            rp(
              sum(
                invoices.filter((i) => !i.payment),
                'price',
              ),
            ),
          ],
          ['Open tickets', tickets.filter((t) => !t.closed).length],
        ],
        'View your payment history under My invoices or report a service issue under My tickets.',
      )
    case 'MyTickets':
      return table(
        ['Ticket ID', 'Type', 'Opened', 'Status', 'Closed'],
        tickets.map((t) =>
          row(
            t,
            [
              t.id,
              labelFor(t.kind),
              fmt(t.created, true),
              labelFor(t.status),
              fmt(t.closed, true),
            ],
            labelFor(t.status),
          ),
        ),
      )
    case 'Invoice':
      return table(
        ['Invoice', 'Billing period', 'Due date', 'Total', 'Status'],
        invoices.map((i) =>
          row(
            i,
            [
              i.id,
              month(i.period),
              fmt(i.due),
              rp(i.price),
              labelFor(i.status),
            ],
            labelFor(i.status),
            'invoice',
            'Details',
          ),
        ),
      )
    case 'Plans':
      return table(
        ['Plan', 'Monthly fee', 'Status'],
        (db.plans || []).map((p) =>
          row(
            p,
            [p.name, rp(p.price), p.enabled ? 'Active' : 'Inactive'],
            p.enabled ? 'Active' : 'Inactive',
            p.enabled ? 'retire' : null,
            p.enabled ? 'Deactivate' : '',
          ),
        ),
        [],
        'Sales can select active plans. Catalog changes do not affect existing subscriptions.',
      )
    case 'Customers':
      return table(
        [
          'Customer name',
          ...(db.me.role === 'Sales' ? [] : ['PPPoE']),
          'Area',
          'Plan',
          'Monthly fee',
          'Status',
        ],
        customers.map((c) =>
          row(
            c,
            [
              [c.name, c.id],
              ...(db.me.role === 'Sales' ? [] : [c.pppoe]),
              c.area,
              c.plan,
              rp(c.price),
              labelFor(c.state),
            ],
            labelFor(c.state),
            'customer',
            fin.includes(db.me.role) ? 'Manage' : 'Details',
            c.phone,
          ),
        ),
        [
          ['Active', active.length],
          [
            'Pending installation',
            customers.filter((c) => c.state === 'Pemasangan').length,
          ],
          ['Suspended', customers.filter((c) => c.state === 'Suspend').length],
        ],
      )
    case 'Invoices':
      return table(
        ['Invoice', 'Customer', 'Due date', 'Amount', 'Status'],
        invoices.map((i) =>
          row(
            i,
            [
              [i.id, i.plan],
              [i.name, i.customer],
              i.promised && !i.payment
                ? [fmt(i.due), 'Promised ' + fmt(i.promised)]
                : fmt(i.due),
              rp(i.price),
              labelFor(i.status),
            ],
            labelFor(i.status),
            'invoice',
            'Details',
            i.payment || '',
          ),
        ),
        [
          ['Total billed', rp(sum(invoices, 'price'))],
          [
            'Paid',
            rp(
              sum(
                invoices.filter((i) => i.payment),
                'price',
              ),
            ),
          ],
          [
            'Unpaid',
            rp(
              sum(
                invoices.filter((i) => !i.payment),
                'price',
              ),
            ),
          ],
        ],
        'Invoices are grouped by billing month. Payments are recorded on the date the funds arrive.',
      )
    case 'Cash':
      return table(
        [
          'Transaction',
          'Date',
          'Method',
          'Account holder or cashier',
          'Amount',
          'Reconciliation',
        ],
        ledger.map((l) =>
          row(
            l,
            [
              [l.id, l.name || l.category],
              fmt(l.date),
              labelFor(l.via),
              l.account,
              rp(l.amount),
              l.reconciled ? 'Reconciled' : 'Pending',
            ],
            l.reconciled ? 'Reconciled' : 'Pending',
            'receipt',
            'Details',
            [l.invoice, l.reference, l.customer, l.area, l.pppoe, l.name].join(
              ' ',
            ),
          ),
        ),
        [
          ['Cash in', rp(sum(ledger.filter((l) => l.amount > 0)))],
          ['Cash out', rp(-sum(ledger.filter((l) => l.amount < 0)))],
          ['Net cash flow', rp(sum(ledger))],
        ],
        'Cash flow uses the transaction date. Search by cashier name to review cash deposits.',
      )
    case 'Assignments':
    case 'Tickets':
      return table(
        ['Ticket', 'Customer', 'Priority', 'Technician', 'Status'],
        tickets.map((t) =>
          row(
            t,
            [
              [t.id, t.title],
              [customer(t.customer), clients[t.customer].area],
              labelFor(t.priority),
              people[t.technician],
              labelFor(t.status),
            ],
            labelFor(t.status),
            'ticket',
            'Open',
            t.customer,
          ),
        ),
        [
          ['Open', tickets.filter((t) => !t.closed).length],
          ['Unassigned', tickets.filter((t) => !t.technician).length],
          ['Completed', tickets.filter((t) => t.closed).length],
        ],
      )
    case 'Router': {
      const speed = (n) =>
        n == null
          ? '—'
          : (n / 1e6).toLocaleString('en-GB', { maximumFractionDigits: 2 }) +
            ' Mbps'
      return table(
        [
          'Device',
          'Site',
          'Device uptime',
          'RX',
          'TX',
          'Sample time',
          'Data status',
        ],
        db.routers.map((r) => {
          const state = !r.sampled
            ? 'No data'
            : Date.now() - Date.parse(r.sampled) > 300000
              ? 'Stale'
              : 'Current'
          return row(
            { ...r, id: r.name },
            [
              r.name,
              r.site,
              duration(r.uptime),
              speed(r.rx),
              speed(r.tx),
              fmt(r.sampled, true),
              state,
            ],
            state,
          )
        }),
        [],
        db.demo
          ? 'Simulated router data. Uptime starts when the router powers on.'
          : 'Data comes from the configured Zabbix items. Samples older than five minutes are marked as stale.',
      )
    }
    case 'Monitor': {
      const mindex = Object.fromEntries(metrics.map((m) => [m.customer, m]))
      return table(
        [
          'Customer',
          'PPPoE',
          'Optical signal',
          'RX (dBm)',
          'Temperature (°C)',
          'Device uptime',
          'PPP uptime',
          'Last ACS inform',
          'Last sample',
        ],
        active.map((c) => {
          const m = mindex[c.id] || {}
          const state = m.maintenance
            ? 'Maintenance'
            : m.sampled && Date.now() - Date.parse(m.sampled) > 360000
              ? 'Stale'
              : m.ppp || 'Unknown'
          return row(
            { customer: c.id, ...m },
            [
              [c.name, c.pppoe],
              state,
              m.optic,
              m.rx,
              m.temp,
              duration(m.deviceUptime),
              duration(m.sessionUptime),
              m.lastInform
                ? [
                    fmt(m.lastInform, true),
                    Date.now() - Date.parse(m.lastInform) > 3300000
                      ? 'Check ACS'
                      : '',
                  ]
                : null,
              fmt(m.sampled, true),
            ],
            state,
            'observation',
            'Details',
            c.id,
          )
        }),
        [
          ['Active customers', active.length],
          ['Recorded samples', metrics.length],
          [
            'Latest LOS readings',
            metrics.filter((m) => m.optic === 'LOS').length,
          ],
        ],
        'Check the time of the latest sample before assessing an outage. An outdated ACS reading alone does not trigger a ticket.',
      )
    }
    case 'Reports':
      return table(
        ['Report', 'Customer', 'Reported by', 'Category', 'Time'],
        reports.map((r) =>
          row(
            r,
            [
              [r.id, r.ticket || 'No ticket'],
              customer(r.customer),
              r.author,
              r.ticket ? labelFor(r.category) : r.category,
              fmt(r.date, true),
            ],
            r.ticket ? labelFor(r.category) : r.category,
            'reportDetail',
            'View',
            r.details,
          ),
        ),
      )
    case 'Sales': {
      const payouts = Object.fromEntries(sales.map((s) => [s.customer, s]))
      const rows = customers
        .filter((c) => c.sales)
        .map((c) => {
          const s = payouts[c.id],
            state = s?.payout
              ? 'Paid'
              : s
                ? s.reconciled
                  ? 'Ready to pay'
                  : 'Pending reconciliation'
                : c.commission
                  ? 'Pending'
                  : 'No commission'
          return row(
            { ...c, ...s },
            [
              [c.name, c.id],
              people[c.sales],
              labelFor(c.state),
              rp(s?.amount ?? c.commission),
              state,
            ],
            state,
            s?.reconciled && !s.payout && fin.includes(db.me.role)
              ? 'payout'
              : 'commission',
            s?.reconciled && !s.payout && fin.includes(db.me.role)
              ? 'Pay'
              : 'Details',
          )
        })
      return table(
        ['Customer', 'Sales', 'Service', 'Commission', 'Status'],
        rows,
        [
          ['Registrations', rows.length],
          [
            'Ready to pay',
            rp(sum(sales.filter((s) => s.reconciled && !s.payout))),
          ],
          ['Paid out', rp(sum(sales.filter((s) => s.payout)))],
        ],
        'A second Finance user must reconcile the first payment before the commission can be paid.',
      )
    }
    case 'Notifications':
      return table(
        ['Reference', 'Recipient', 'Message', 'Created', 'Status'],
        notices.map((n) =>
          row(
            n,
            [
              n.entity,
              labelFor(n.target),
              n.message.split('\n')[0],
              fmt(n.created, true),
              n.archived ? 'Archived' : 'Draft',
            ],
            n.archived ? 'Archived' : 'Draft',
            'message',
            'View',
            n.message,
          ),
        ),
        [],
        'Showing the latest 500 messages. WhatsApp delivery is disabled. Payment automatically archives outstanding reminders.',
      )
    case 'Accounts':
      return table(
        ['Name', 'Email', 'Role', 'Access'],
        users.map((u) =>
          row(
            u,
            [
              u.name,
              u.email,
              [
                labelFor(u.role),
                u.customerRef || [u.area, u.site].filter(Boolean).join(' · '),
              ],
              u.enabled ? 'Active' : 'Inactive',
            ],
            u.enabled ? 'Active' : 'Inactive',
            u.id !== db.me.id ? 'toggle' : null,
            u.id === db.me.id ? 'You' : u.enabled ? 'Deactivate' : 'Activate',
          ),
        ),
      )
    case 'Log':
      return table(
        ['Time', 'User', 'Activity', 'Reference'],
        audit.map((a) =>
          row(a, [fmt(a.created, true), a.actor, a.action, a.entity], a.actor),
        ),
        [],
        'Showing the 500 most recent events in Western Indonesia Time (WIB).',
      )
  }
}
