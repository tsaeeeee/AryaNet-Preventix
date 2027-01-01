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
const navigation = [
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
  [
    'Applications',
    'Applications',
    ClipboardList,
    ['Sales', 'Partner'],
    'Sales',
    'New application',
    'customer',
  ],
  ['Collections', 'Overdue accounts', ReceiptText, ['Sales'], 'Sales'],
  ['Review', 'Coverage review', ClipboardList, ['Admin'], 'Operations'],
  [
    'ServiceDesk',
    'Service tickets',
    MessagesSquare,
    ['Admin'],
    'Operations',
    'New ticket',
    'newTicket',
  ],
  ['Performance', 'Performance', LayoutDashboard, ['Owner'], 'Owner'],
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
  ['Statements', 'Monthly report', NotebookText, fin, 'Finance'],
  ['Bills', 'Recurring bills', ReceiptText, fin, 'Finance', 'Add bill', 'bill'],
  [
    'Petty',
    'Operational cash',
    Wallet,
    fin,
    'Finance',
    'Transfer funds',
    'transfer',
  ],
  ['Payroll', 'Payroll', Users, fin, 'Finance', 'Prepare payslip', 'payroll'],
  [
    'Attendance',
    'Attendance',
    ClipboardList,
    fin,
    'Finance',
    'Import attendance',
    'attendance',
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
    [...ops, 'Teknisi'],
    'Operations',
    'Record sample',
    'observation',
  ],
  ['Router', 'Network devices', Router, [...ops, 'Teknisi'], 'Operations'],
  [
    'Reports',
    'Technical reports',
    NotebookText,
    ops,
    'Operations',
    'New report',
    'report',
  ],
  ['Field', 'Field reports', ClipboardList, ['Teknisi', 'NOCC'], 'Operations'],
  ['Map', 'Network map', RadioTower, ['NOCC', 'Teknisi'], 'Operations'],
  [
    'Earnings',
    'Sales fees',
    BadgePercent,
    ['Sales', 'Partner', 'Finance'],
    'Operations',
  ],
  [
    'Sales',
    'Legacy commissions',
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
  [
    'Chat',
    'Chat',
    MessagesSquare,
    ['Admin', 'Customer', 'NOCC', 'Owner'],
    'Support',
  ],
  ['System', 'System health', ShieldCheck, ['Admin', 'Owner'], 'System'],
  ['Log', 'Activity log', History, ['Admin'], 'System'],
]
const ownerPages = new Set([
  'Dashboard',
  'Applications',
  'Collections',
  'Customers',
  'Invoices',
  'Statements',
  'Bills',
  'Petty',
  'Payroll',
  'Attendance',
  'Cash',
  'Tickets',
  'Monitor',
  'Router',
  'Reports',
  'Field',
  'Map',
  'Earnings',
  'Sales',
  'Notifications',
  'Plans',
])
export const pages = navigation.map(([id, title, icon, roles, ...rest]) => [
  id,
  title,
  icon,
  ownerPages.has(id) ? [...roles, 'Owner'] : roles,
  ...rest,
])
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
    case 'System':
    case 'Chat':
      return table(['Chat'], [])
    case 'Attendance':
      return table(
        ['Technician', 'Scheduled', 'Present', 'Leave', 'Certified sick'],
        (db.attendance || []).map((a) =>
          row(a, [
            [a.name, 'ID ' + a.id],
            a.scheduled,
            a.attended,
            a.leave,
            a.sick,
          ]),
        ),
        [],
        db.readOnly
          ? 'Monthly attendance by technician.'
          : 'Import attendance by technician ID. Each import updates the selected month only.',
      )
    case 'Performance': {
      const list = db.performance || []
      return table(
        ['Employee', 'Team', 'Activity', 'Coverage', 'Score'],
        list.map((p) => {
          const tech = p.role === 'Teknisi'
          const summary = tech
            ? p.total + ' jobs'
            : p.role === 'Finance'
              ? p.total + ' entries · ' + p.checked + ' checked'
              : p.total + ' submitted · ' + p.rejected + ' rejected'
          return row(
            p,
            [
              [p.name, 'ID ' + p.id],
              labelFor(p.role),
              summary,
              tech ? p.coverage + '%' : '—',
              tech
                ? p.score == null
                  ? 'Incomplete'
                  : p.score + (p.provisional ? ' *' : '')
                : 'Targets pending',
            ],
            null,
            'employee',
            'View',
          )
        }),
        [],
        'Private to Owner. A technical score requires 80% of the weighted data. * Repeat incidents are observed for 30 days. Sales and Finance show activity until their targets are approved.',
      )
    }
    case 'Field':
      return table(
        ['Task', 'Technician', 'Location', 'Finished', 'Status'],
        (db.jobs || []).map((j) => {
          const status = j.verified ? 'Verified' : 'Pending'
          return row(
            j,
            [
              [j.category, j.id],
              j.name,
              [j.location, j.area],
              fmt(j.finished, true),
              status,
            ],
            status,
            'job',
            'Open',
          )
        }),
        [],
        'This month’s verified work and all pending reports. Add a report for work outside a ticket, then attach field photos.',
      )
    case 'Map':
      return table(
        ['Site', 'Type', 'Capacity', 'Free', 'Status', 'Sample'],
        (db.assets || []).map((a) => {
          const status =
            a.kind === 'OLT' && Date.now() - Date.parse(a.sampled) > 300000
              ? 'Stale'
              : a.status
          return row(
            { ...a, id: a.area + '/' + a.name },
            [
              [a.name, a.area],
              a.kind,
              a.ports,
              a.available,
              status,
              fmt(a.sampled, true),
            ],
            status,
            'asset',
            'Details',
          )
        }),
        [],
        'Read-only snapshots. OLT samples older than five minutes are marked stale. Map coordinates stay inside Preventix.',
      )
    case 'Bills': {
      const list = db.bills || [],
        open = list.filter((b) => !b.entry)
      return table(
        ['Bill', 'Due', 'Amount', 'Entry', 'Status'],
        list.map((b) => {
          const status = b.entry
            ? 'Paid'
            : b.due < db.day
              ? 'Overdue'
              : 'Outstanding'
          return row(
            b,
            [b.name, fmt(b.due), rp(b.amount), b.entry, status],
            status,
            !b.entry && !db.readOnly ? 'billPay' : null,
            !b.entry && !db.readOnly ? 'Record payment' : '',
          )
        }),
        [
          ['Monthly obligations', rp(sum(list))],
          ['Outstanding', rp(sum(open))],
        ],
        'Each bill repeats monthly. Only a recorded payment affects cash flow. Use Payroll for individual salaries.',
      )
    }
    case 'Petty': {
      const list = db.balances || []
      return table(
        ['Reference', 'Date', 'From', 'To', 'Amount', 'Recorded by'],
        (db.transfers || []).map((t) =>
          row(t, [
            [t.reference, t.id],
            fmt(t.date),
            t.origin,
            t.destination,
            rp(t.amount),
            t.name,
          ]),
        ),
        [
          ['Opening', rp(sum(list, 'opening'))],
          ['Cash in', rp(sum(list, 'incoming'))],
          ['Cash out', rp(sum(list, 'outgoing'))],
          ['Closing', rp(sum(list, 'balance'))],
        ],
        'Cash entries are grouped by cashier name. Transfers move funds between custodians and do not change company revenue.',
      )
    }
    case 'Payroll': {
      const list = db.payroll || []
      return table(
        ['Employee', 'Position', 'Base pay', 'Net pay', 'Status'],
        list.map((p) => {
          const status = p.cancelled
            ? 'Cancelled'
            : p.entry
              ? 'Paid'
              : p.checker
                ? 'Approved'
                : 'Draft'
          return row(
            p,
            [[p.name, p.employee], p.position, rp(p.base), rp(p.net), status],
            status,
            'slip',
            'Review',
          )
        }),
        [
          ['Employees', list.filter((p) => !p.cancelled).length],
          [
            'Net payroll',
            rp(
              sum(
                list.filter((p) => !p.cancelled),
                'net',
              ),
            ),
          ],
          [
            'Paid',
            rp(
              sum(
                list.filter((p) => p.entry),
                'net',
              ),
            ),
          ],
        ],
        'A second payroll officer must approve before payment or printing.',
      )
    }
    case 'Statements': {
      const items = new Map()
      for (const l of ledger) {
        const key = l.invoice ? 'Subscriptions' : l.category
        const group = items.get(key) || {
          id: key,
          n: 0,
          income: 0,
          expenses: 0,
        }
        group.n++
        if (l.amount > 0) group.income += l.amount
        else group.expenses -= l.amount
        items.set(key, group)
      }
      const open = invoices.filter((i) => !i.payment)
      return table(
        ['Category', 'Transactions', 'Cash in', 'Cash out', 'Net flow'],
        Array.from(items.values(), (g) =>
          row(g, [
            g.id,
            g.n,
            rp(g.income),
            rp(g.expenses),
            rp(g.income - g.expenses),
          ]),
        ),
        [
          ['Invoiced', rp(sum(invoices, 'price'))],
          ['Outstanding', rp(sum(open, 'price'))],
          [
            'Overdue',
            rp(
              sum(
                open.filter((i) => i.due < db.day),
                'price',
              ),
            ),
          ],
          ['Net flow', rp(sum(ledger))],
        ],
        'Billing totals follow the invoice period. Cash flow follows the payment date. Internal transfers are excluded.',
      )
    }
    case 'Review':
    case 'Applications': {
      const list = db.applications || [],
        admin = page === 'Review'
      const monthRows = list.filter((a) =>
        new Date(Date.parse(a.submitted) + 25200000)
          .toISOString()
          .startsWith(db.period),
      )
      return table(
        ['Application', 'Area', 'Plan', 'Submitted', 'Status'],
        list.map((a) =>
          row(
            a,
            [
              [
                a.name,
                a.id +
                  ' · ' +
                  (admin || db.me.role === 'Owner'
                    ? a.rep + ' · ' + a.source
                    : a.source),
              ],
              a.area,
              [a.plan, rp(a.price)],
              fmt(a.submitted, true),
              a.decision,
            ],
            a.decision,
            admin && a.decision === 'Pending' ? 'review' : 'application',
            admin && a.decision === 'Pending' ? 'Review' : 'Details',
            a.ticket,
          ),
        ),
        [
          ['Submitted this month', monthRows.length],
          ...['Pending', 'Approved', 'Rejected'].map((d) => [
            d,
            list.filter((a) => a.decision === d).length,
          ]),
          ...(!admin && db.overdue
            ? [
                [
                  'Overdue accounts',
                  new Set(db.overdue.map((i) => i.customer)).size,
                ],
              ]
            : []),
        ],
        'Every submission counts toward activity. Only approved applications create an installation ticket.',
      )
    }
    case 'Collections': {
      const list = db.overdue || []
      return table(
        [
          'Customer',
          ...(db.me.role === 'Owner' ? ['Sales rep'] : []),
          'WhatsApp',
          'Invoice',
          'Due date',
          'Balance',
          'Follow-up',
        ],
        list.map((i) =>
          row(
            i,
            [
              [i.name, i.customer],
              ...(db.me.role === 'Owner'
                ? [people[clients[i.customer]?.sales]]
                : []),
              i.phone,
              [i.id, i.period],
              [fmt(i.due), i.days + ' days overdue'],
              rp(i.price),
              labelFor(i.followup),
            ],
            labelFor(i.followup),
          ),
        ),
        [
          ['Overdue invoices', list.length],
          ['Amount overdue', rp(sum(list, 'price'))],
        ],
        'Outstanding invoices across billing periods. Finance records payments.',
      )
    }
    case 'Earnings': {
      const fees = db.earnings || [],
        held = db.held || []
      return table(
        ['Customer', 'Sales rep', 'Fee', 'Period', 'Amount', 'Status'],
        [
          ...held.map((i) => ({
            ...i,
            id: i.invoice,
            kind: 'Monthly',
            amount: db.monthlyFee,
          })),
          ...fees,
        ].map((f) => {
          const pay = f.status === 'Ready to pay' && db.me.role === 'Finance'
          return row(
            f,
            [
              [f.name, f.invoice],
              f.rep,
              f.kind,
              month(f.period),
              rp(f.amount),
              f.status,
            ],
            f.status,
            pay ? 'payout' : null,
            pay ? 'Pay' : '',
            f.id,
          )
        }),
        [
          ['Awaiting payment', rp(held.length * (db.monthlyFee || 0))],
          [
            'Ready to pay',
            rp(sum(fees.filter((f) => f.status === 'Ready to pay'))),
          ],
          ['Paid out', rp(sum(fees.filter((f) => f.payout)))],
        ],
        'Monthly fee · ' +
          rp(db.monthlyFee || 0) +
          ' for 12 billing periods from the month after activation. A second Finance user must reconcile the receipt. The fifth acquisition includes the monthly tier adjustment.',
      )
    }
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
            'chat',
            'Chat',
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
    case 'ServiceDesk':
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
            page === 'ServiceDesk' ? 'chat' : 'ticket',
            page === 'ServiceDesk' ? 'Chat' : 'Open',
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
          const state = db.demo
            ? 'Simulation'
            : !r.sampled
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
            'trend',
            'Chart',
          )
        }),
        [],
        db.demo
          ? 'Demo inventory and example values. Hardware charts require a connected Zabbix source.'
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
              [c.name, c.pppoe || c.id],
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
            'trend',
            'Chart',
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
        db.demo
          ? 'Demo table · Synthetic readings are excluded from hardware charts.'
          : 'Latest device and field readings. Select a service to inspect its history.',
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
        .filter((c) => c.sales && c.commission)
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
            u.id !== db.me.id && u.role !== 'Owner' ? 'toggle' : null,
            u.role === 'Owner'
              ? 'Protected'
              : u.id === db.me.id
                ? 'You'
                : u.enabled
                  ? 'Deactivate'
                  : 'Activate',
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
