// Cash basis. Reverse against the original category on the reversal date.
const income = [
  ['Subscriptions', /subscription|langganan/i],
  ['New customers', /new customer|klien baru/i],
  ['Installation & activation', /instal|activat|aktivasi/i],
  ['Equipment sales & rental', /perangkat|equipment/i],
  ['Other income', /other income|pendapatan lain|penerimaan lain/i],
]
const costs = [
  ['Upstream DBN', /\bdbn\b/i],
  ['Upstream SBL', /\bsbl\b/i],
  ['Rent', /sewa tempat|rent/i],
  ['Electricity', /listrik|electric/i],
  ['Payroll', /payroll|gaji|salary/i],
  ['Materials & repairs', /material|perbaikan|repair/i],
  ['Sales commissions', /commission|komisi|acquisition fee|monthly fee/i],
  ['Field operations', /lapangan|field|bbm|transport|makan|pulsa/i],
  ['BHP', /\bbhp\b/i],
  ['USO', /\buso\b/i],
  ['Tax', /pajak|tax/i],
  ['Other expenses', /biaya lain|other expenses/i],
]
export function profit(entries) {
  const values = new Map([...income, ...costs].map(([name]) => [name, 0]))
  const unmapped = new Set()
  for (const row of entries) {
    const inflow = (row.originalAmount ?? row.amount) > 0
    const groups = inflow ? income : costs
    const category = row.originalCategory ?? row.category
    const group = groups.find(([, rx]) => rx.test(category))
    if (!group) unmapped.add(category)
    const [name] = group || groups.at(-1)
    values.set(name, values.get(name) + (inflow ? row.amount : -row.amount))
  }
  const group = (items) =>
    items.map(([name]) => ({ name, amount: values.get(name) }))
  const sum = (items) => items.reduce((n, [name]) => n + values.get(name), 0)
  const revenue = sum(income),
    expenses = sum(costs),
    net = revenue - expenses
  return {
    income: group(income),
    costs: group(costs),
    revenue,
    expenses,
    net,
    margin: revenue ? (100 * net) / revenue : null,
    unmapped: [...unmapped],
  }
}
