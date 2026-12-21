import { useState } from 'react'
import { useStore } from '@/lib/store'
import { useAuth } from '@/lib/auth'
import { command, send } from '@/lib/api'
import { useResource } from '@/hooks/use-resource'
import {
  type Balance,
  type Customer,
  type Invoice,
  type Location,
  type Order,
  type Supplier,
  minorMoney,
} from '@/lib/types'
import { ActionButton, Field, LiveForm, Pagination, RemoteState } from '@/components/remote'
import { AdminHeading, Panel } from '@/components/admin'
import { EmptyState, SearchInput } from '@/components/shared'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { downloadInvoice, OrderCard } from './commerce'
export { ProductsAdmin } from './admin-products'
function ListToolbar({ query, setQuery }: { query: string; setQuery: (query: string) => void }) {
  return (
    <div className="table-toolbar">
      <SearchInput value={query} onChange={setQuery} />
    </div>
  )
}
export function Inventory() {
  const store = useStore()
  const { can } = useAuth()
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(1)
  const [location, setLocation] = useState('')
  const [open, setOpen] = useState(false)
  const [selected, setSelected] = useState<Balance | null>(null)
  const balances = useResource<Balance[]>(
    `/inventory?limit=20&page=${page}&q=${encodeURIComponent(query)}${location ? `&locationId=${location}` : ''}`,
  )
  const locations = useResource<Location[]>('/locations')
  return (
    <>
      <AdminHeading
        title="Inventory, in balance."
        description="On-hand stock, reservations and available units from your warehouses."
        actions={
          can('inventory:manage') && (
            <Button
              onClick={() => {
                setSelected(null)
                setOpen(true)
              }}
            >
              Adjust stock
            </Button>
          )
        }
      />
      <Panel title="Stock balances">
        <div className="table-toolbar">
          <SearchInput
            value={query}
            onChange={(q) => {
              setQuery(q)
              setPage(1)
            }}
          />
          <select
            className="select"
            aria-label="Filter by location"
            value={location}
            onChange={(e) => {
              setLocation(e.target.value)
              setPage(1)
            }}
          >
            <option value="">All locations</option>
            {locations.data?.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </div>
        <RemoteState {...balances}>
          {balances.data?.length ? (
            <div className="admin-table-wrap">
              <table className="admin-table">
                <thead>
                  <tr>
                    <th>PRODUCT / SKU</th>
                    <th>LOCATION</th>
                    <th>ON HAND</th>
                    <th>RESERVED</th>
                    <th>AVAILABLE</th>
                    <th>ACTION</th>
                  </tr>
                </thead>
                <tbody>
                  {balances.data.map((b) => (
                    <tr key={b.id}>
                      <td>
                        <b>{b.variant.product.name}</b>
                        <p>
                          {b.variant.name} · {b.variant.sku}
                        </p>
                      </td>
                      <td>{b.location.name}</td>
                      <td>{b.onHand} units</td>
                      <td>{b.reserved}</td>
                      <td>{b.available}</td>
                      <td>
                        {can('inventory:manage') && (
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => {
                              setSelected(b)
                              setOpen(true)
                            }}
                          >
                            Adjust {b.variant.sku}
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <EmptyState
              title="No stock balances."
              description="Add stock using an auditable adjustment or receive a purchase order."
            />
          )}
          <Pagination page={page} pages={balances.meta?.pages || 0} onChange={setPage} />
        </RemoteState>
      </Panel>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogTitle className="text-xl font-bold">Adjust stock</DialogTitle>
          <DialogDescription className="text-xs mt-2 mb-6">
            Adjust on-hand units. Reserved stock cannot be removed. Every adjustment records a
            reason.
          </DialogDescription>
          <RemoteState {...locations}>
            <LiveForm
              label="Save stock adjustment"
              submit={async (data) => {
                await command('/inventory/adjustments', {
                  variantId: String(data.get('variantId')),
                  locationId: String(data.get('locationId')),
                  quantity: Number(data.get('quantity')),
                  reason: String(data.get('reason')),
                })
                setOpen(false)
                balances.reload()
                void store.reload()
              }}
            >
              <label className="field full">
                <span>Product variant</span>
                <select
                  aria-label="Product variant"
                  className="select"
                  name="variantId"
                  required
                  defaultValue={selected?.variantId || ''}
                >
                  <option value="" disabled>
                    Select a variant
                  </option>
                  {selected && !store.products.some((p) => p.id === selected.variantId) && (
                    <option value={selected.variantId}>
                      {selected.variant.product.name} · {selected.variant.sku}
                    </option>
                  )}
                  {store.products.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} · {p.sku}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>Location</span>
                <select
                  aria-label="Location"
                  className="select"
                  name="locationId"
                  required
                  defaultValue={
                    selected?.locationId || locations.data?.find((l) => l.isDefault)?.id
                  }
                >
                  {locations.data
                    ?.filter((l) => l.active)
                    .map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.name}
                      </option>
                    ))}
                </select>
              </label>
              <Field
                label="Quantity change (negative to remove)"
                name="quantity"
                type="number"
                required
                step="1"
                min="-1000000"
                max="1000000"
              />
              <Field label="Reason" name="reason" required maxLength={300} />
            </LiveForm>
          </RemoteState>
        </DialogContent>
      </Dialog>
    </>
  )
}
export function OrdersAdmin() {
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState('')
  const [page, setPage] = useState(1)
  const orders = useResource<Order[]>(
    `/orders?limit=10&page=${page}&q=${encodeURIComponent(query)}${status ? `&status=${status}` : ''}`,
  )
  return (
    <>
      <AdminHeading
        title="Every order, accounted for."
        description="Review payments and progress paid orders through fulfillment."
      />
      <Panel title="Orders">
        <div className="table-toolbar">
          <SearchInput
            value={query}
            onChange={(q) => {
              setQuery(q)
              setPage(1)
            }}
          />
          <select
            className="select"
            aria-label="Filter order status"
            value={status}
            onChange={(e) => {
              setStatus(e.target.value)
              setPage(1)
            }}
          >
            <option value="">All statuses</option>
            {[
              'AWAITING_PAYMENT',
              'PAID',
              'PROCESSING',
              'SHIPPED',
              'DELIVERED',
              'CANCELLED',
              'EXPIRED',
              'PAYMENT_REVIEW',
            ].map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </div>
        <RemoteState {...orders}>
          {orders.data?.length ? (
            orders.data.map((o) => <OrderCard key={o.id} order={o} refresh={orders.reload} admin />)
          ) : (
            <EmptyState title="No orders found." description="Try another search or status." />
          )}
          <Pagination page={page} pages={orders.meta?.pages || 0} onChange={setPage} />
        </RemoteState>
      </Panel>
    </>
  )
}
export function SuppliersAdmin() {
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(1)
  const [editor, setEditor] = useState<{ supplier?: Supplier } | null>(null)
  const suppliers = useResource<Supplier[]>(
    `/suppliers?limit=20&page=${page}&q=${encodeURIComponent(query)}`,
  )
  return (
    <>
      <AdminHeading
        title="Good partners. Better possibilities."
        description="Manage your supplier directory."
        actions={<Button onClick={() => setEditor({})}>Add supplier</Button>}
      />
      <Panel title="Suppliers">
        <ListToolbar
          query={query}
          setQuery={(q) => {
            setQuery(q)
            setPage(1)
          }}
        />
        <RemoteState {...suppliers}>
          {suppliers.data?.length ? (
            <div className="admin-table-wrap">
              <table className="admin-table">
                <thead>
                  <tr>
                    <th>NAME</th>
                    <th>CONTACT</th>
                    <th>LEAD TIME</th>
                    <th>STATUS</th>
                    <th>ACTION</th>
                  </tr>
                </thead>
                <tbody>
                  {suppliers.data.map((s) => (
                    <tr key={s.id}>
                      <td>{s.name}</td>
                      <td>
                        {s.email}
                        <p>{s.phone}</p>
                      </td>
                      <td>{s.leadDays} days</td>
                      <td>{s.active ? 'Active' : 'Inactive'}</td>
                      <td>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => setEditor({ supplier: s })}
                        >
                          Edit {s.name}
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <EmptyState
              title="No suppliers found."
              description="Create a supplier to build your directory."
            />
          )}
          <Pagination page={page} pages={suppliers.meta?.pages || 0} onChange={setPage} />
        </RemoteState>
      </Panel>
      <Dialog open={!!editor} onOpenChange={(open) => !open && setEditor(null)}>
        <DialogContent>
          <DialogTitle className="text-xl font-bold">
            {editor?.supplier ? 'Edit supplier' : 'Add supplier'}
          </DialogTitle>
          <DialogDescription className="text-xs mt-2 mb-6">
            Supplier records are stored in the database.
          </DialogDescription>
          {editor && (
            <LiveForm
              key={editor.supplier?.id || 'new'}
              label="Save supplier"
              submit={async (data) => {
                await send(
                  editor.supplier ? `/suppliers/${editor.supplier.id}` : '/suppliers',
                  editor.supplier ? 'PATCH' : 'POST',
                  {
                    name: String(data.get('name')),
                    email: String(data.get('email')),
                    ...(data.get('phone') ? { phone: String(data.get('phone')) } : {}),
                    leadDays: Number(data.get('leadDays')),
                    active: data.get('active') === 'on',
                  },
                )
                setEditor(null)
                suppliers.reload()
              }}
            >
              <Field
                label="Supplier name"
                name="name"
                required
                maxLength={150}
                defaultValue={editor.supplier?.name}
              />
              <Field
                label="Email address"
                name="email"
                type="email"
                required
                maxLength={254}
                defaultValue={editor.supplier?.email}
              />
              <Field
                label="Phone number"
                name="phone"
                type="tel"
                maxLength={30}
                defaultValue={editor.supplier?.phone}
              />
              <Field
                label="Lead time (days)"
                name="leadDays"
                type="number"
                min="0"
                max="365"
                required
                defaultValue={editor.supplier?.leadDays || 0}
              />
              <label className="filter-check">
                <input
                  name="active"
                  type="checkbox"
                  defaultChecked={editor.supplier?.active !== false}
                />
                Active supplier
              </label>
            </LiveForm>
          )}
        </DialogContent>
      </Dialog>
    </>
  )
}
export function CustomersAdmin() {
  const { can } = useAuth()
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(1)
  const [editor, setEditor] = useState<{ customer?: Customer } | null>(null)
  const customers = useResource<Customer[]>(
    `/customers?limit=20&page=${page}&q=${encodeURIComponent(query)}`,
  )
  return (
    <>
      <AdminHeading
        title="Your customers, connected."
        description="Customer records and internal notes are protected by staff permissions."
        actions={
          can('customers:manage') && <Button onClick={() => setEditor({})}>Add customer</Button>
        }
      />
      <Panel title="Customers">
        <ListToolbar
          query={query}
          setQuery={(q) => {
            setQuery(q)
            setPage(1)
          }}
        />
        <RemoteState {...customers}>
          {customers.data?.length ? (
            <div className="admin-table-wrap">
              <table className="admin-table">
                <thead>
                  <tr>
                    <th>NAME</th>
                    <th>EMAIL</th>
                    <th>PHONE</th>
                    <th>MARKETING</th>
                    <th>ACTION</th>
                  </tr>
                </thead>
                <tbody>
                  {customers.data.map((c) => (
                    <tr key={c.id}>
                      <td>{c.name}</td>
                      <td>{c.email || '—'}</td>
                      <td>{c.phone || '—'}</td>
                      <td>{c.marketingConsent ? 'Consented' : 'No consent'}</td>
                      <td>
                        {can('customers:manage') && (
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => setEditor({ customer: c })}
                          >
                            Edit {c.name}
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <EmptyState
              title="No customers found."
              description="Registered shoppers and staff-created customers will appear here."
            />
          )}
          <Pagination page={page} pages={customers.meta?.pages || 0} onChange={setPage} />
        </RemoteState>
      </Panel>
      <Dialog open={!!editor} onOpenChange={(open) => !open && setEditor(null)}>
        <DialogContent>
          <DialogTitle className="text-xl font-bold">
            {editor?.customer ? 'Edit customer' : 'Add customer'}
          </DialogTitle>
          <DialogDescription className="text-xs mt-2 mb-6">
            Internal notes are visible to authorized staff only.
          </DialogDescription>
          {editor && (
            <LiveForm
              key={editor.customer?.id || 'new'}
              label="Save customer"
              submit={async (data) => {
                await send(
                  editor.customer ? `/customers/${editor.customer.id}` : '/customers',
                  editor.customer ? 'PATCH' : 'POST',
                  {
                    name: String(data.get('name')),
                    ...(data.get('email') ? { email: String(data.get('email')) } : {}),
                    ...(data.get('phone') ? { phone: String(data.get('phone')) } : {}),
                    notes: String(data.get('notes')),
                    marketingConsent: data.get('consent') === 'on',
                  },
                )
                setEditor(null)
                customers.reload()
              }}
            >
              <Field
                label="Customer name"
                name="name"
                required
                maxLength={100}
                defaultValue={editor.customer?.name}
              />
              <Field
                label="Customer email"
                name="email"
                type="email"
                maxLength={254}
                defaultValue={editor.customer?.email}
              />
              <Field
                label="Phone number"
                name="phone"
                maxLength={30}
                defaultValue={editor.customer?.phone}
              />
              <label className="field full">
                <span>Internal notes</span>
                <textarea
                  className="select min-h-24"
                  name="notes"
                  maxLength={2000}
                  defaultValue={editor.customer?.notes}
                />
              </label>
              <label className="filter-check">
                <input
                  type="checkbox"
                  name="consent"
                  defaultChecked={editor.customer?.marketingConsent}
                />
                Customer has explicitly consented to marketing
              </label>
            </LiveForm>
          )}
        </DialogContent>
      </Dialog>
    </>
  )
}
export function Billing() {
  const store = useStore()
  const [page, setPage] = useState(1)
  const [items, setItems] = useState<{ variantId: string; quantity: number }[]>([])
  const [selected, setSelected] = useState('')
  const [receipt, setReceipt] = useState<Order | null>(null)
  const invoices = useResource<Invoice[]>(`/invoices?limit=20&page=${page}`)
  const customers = useResource<Customer[]>('/customers?limit=100')
  const [customerId, setCustomerId] = useState('')
  return (
    <>
      <AdminHeading
        title="Billing, with confidence."
        description="Record a received manual payment and issue an immutable operational invoice."
      />
      <div className="grid lg:grid-cols-2 gap-6">
        <Panel
          title="New counter sale"
          description="Server prices and taxes are applied when the sale is saved."
        >
          <RemoteState {...store}>
            <div className="flex flex-wrap gap-3 mb-5">
              <select
                className="select flex-1 min-w-0"
                aria-label="Product to bill"
                value={selected}
                onChange={(e) => setSelected(e.target.value)}
              >
                <option value="">Choose a product</option>
                {store.products
                  .filter((p) => p.active !== false)
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} · {p.sku} · {p.stock} available
                    </option>
                  ))}
              </select>
              <Button
                disabled={!selected}
                onClick={() => {
                  setItems((current) =>
                    current.some((i) => i.variantId === selected)
                      ? current.map((i) =>
                          i.variantId === selected
                            ? { ...i, quantity: Math.min(99, i.quantity + 1) }
                            : i,
                        )
                      : [...current, { variantId: selected, quantity: 1 }],
                  )
                  setSelected('')
                }}
              >
                Add to bill
              </Button>
            </div>
            {items.map((i) => (
              <div key={i.variantId} className="flex flex-wrap items-center gap-3 mb-4 text-xs">
                <span>{store.products.find((p) => p.id === i.variantId)?.name}</span>
                <label>
                  Quantity
                  <input
                    className="select w-20 ml-2"
                    aria-label={`Quantity for ${store.products.find((p) => p.id === i.variantId)?.name}`}
                    type="number"
                    min="1"
                    max="99"
                    value={i.quantity}
                    onChange={(e) =>
                      setItems((current) =>
                        current.map((line) =>
                          line.variantId === i.variantId
                            ? { ...line, quantity: Number(e.target.value) }
                            : line,
                        ),
                      )
                    }
                  />
                </label>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    setItems((current) => current.filter((line) => line.variantId !== i.variantId))
                  }
                >
                  Remove item
                </Button>
              </div>
            ))}
            <p className="text-xs my-5">
              Estimated item total before tax:{' '}
              {minorMoney(
                items.reduce(
                  (s, i) =>
                    s +
                    (store.products.find((p) => p.id === i.variantId)?.price || 0) *
                      100 *
                      i.quantity,
                  0,
                ),
              )}
            </p>
            <LiveForm
              label="Record sale and issue invoice"
              submit={async (data) => {
                if (!items.length) throw Error('Add at least one product.')
                if (
                  items.some(
                    (i) => !Number.isInteger(i.quantity) || i.quantity < 1 || i.quantity > 99,
                  )
                )
                  throw Error('Use quantities between 1 and 99.')
                const result = await command<{ order: Order }>('/admin/sales', {
                  ...(customerId
                    ? { customerId }
                    : {
                        customerName: String(data.get('customerName')).trim() || 'Walk-in customer',
                      }),
                  reference: String(data.get('reference')),
                  items,
                })
                setReceipt(result.data.order)
                setItems([])
                invoices.reload()
                void store.reload()
              }}
            >
              <label className="field full">
                <span>Customer</span>
                <select
                  className="select"
                  aria-label="Sale customer"
                  value={customerId}
                  onChange={(e) => setCustomerId(e.target.value)}
                >
                  <option value="">Walk-in customer</option>
                  {customers.data?.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </label>
              {!customerId && (
                <Field
                  label="Walk-in customer name"
                  name="customerName"
                  maxLength={100}
                  placeholder="Walk-in customer"
                />
              )}
              <Field label="Actual payment reference" name="reference" required maxLength={100} />
              <label className="filter-check full">
                <input type="checkbox" required />I confirm that this payment has been received.
              </label>
            </LiveForm>
            {receipt && (
              <div role="status" className="detail-banner mt-5">
                <b>Sale recorded: {receipt.number}</b>
                <p>{minorMoney(receipt.totalMinor)}</p>
                {receipt.invoice && (
                  <ActionButton
                    className="mt-3"
                    action={() => downloadInvoice(receipt.invoice!.id)}
                  >
                    Download invoice
                  </ActionButton>
                )}
              </div>
            )}
          </RemoteState>
        </Panel>
        <Panel title="Invoices">
          <RemoteState {...invoices}>
            {invoices.data?.length ? (
              <div className="admin-table-wrap">
                <table className="admin-table">
                  <thead>
                    <tr>
                      <th>INVOICE</th>
                      <th>TOTAL</th>
                      <th>ACTION</th>
                    </tr>
                  </thead>
                  <tbody>
                    {invoices.data.map((i) => (
                      <tr key={i.id}>
                        <td>
                          {i.number}
                          <p>{new Date(i.issuedAt).toLocaleDateString()}</p>
                        </td>
                        <td>{minorMoney(i.totalMinor)}</td>
                        <td>
                          <ActionButton
                            size="sm"
                            variant="outline"
                            action={() => downloadInvoice(i.id)}
                          >
                            Download {i.number}
                          </ActionButton>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <EmptyState
                title="No invoices yet."
                description="Invoices are created after a successful payment settlement."
              />
            )}
            <Pagination page={page} pages={invoices.meta?.pages || 0} onChange={setPage} />
          </RemoteState>
        </Panel>
      </div>
    </>
  )
}
export function UsersAdmin() {
  const { can } = useAuth()
  const [page, setPage] = useState(1)
  const users = useResource<
    {
      id: string
      name: string
      email: string
      status: string
      roles: { role: { key: string } }[]
    }[]
  >(`/users?limit=20&page=${page}`)
  return (
    <>
      <AdminHeading
        title="Accounts and access."
        description="Role and status changes are enforced by the server immediately."
      />
      <Panel title="Accounts">
        <RemoteState {...users}>
          {users.data?.map((u) => (
            <div className="border-b border-border py-5" key={u.id}>
              <b>{u.name}</b>
              <p className="text-xs mb-3">
                {u.email} · {u.roles.map((r) => r.role.key).join(', ')} · {u.status}
              </p>
              {can('users:manage') && (
                <ActionButton
                  size="sm"
                  variant="outline"
                  action={async () => {
                    await send(`/users/${u.id}`, 'PATCH', {
                      status: u.status === 'ACTIVE' ? 'DISABLED' : 'ACTIVE',
                    })
                    users.reload()
                  }}
                >
                  {u.status === 'ACTIVE' ? 'Disable' : 'Enable'} {u.name}
                </ActionButton>
              )}
              {can('users:roles') && (
                <LiveForm
                  label="Update roles"
                  submit={async (data) => {
                    await send(`/users/${u.id}/roles`, 'PUT', { roles: data.getAll('role') })
                    users.reload()
                  }}
                >
                  <div className="flex flex-wrap gap-3 mt-4 full">
                    {['OWNER', 'ADMIN', 'INVENTORY', 'SALES', 'SUPPORT', 'ANALYST', 'CUSTOMER'].map(
                      (role) => (
                        <label key={role} className="filter-check">
                          <input
                            name="role"
                            type="checkbox"
                            value={role}
                            defaultChecked={u.roles.some((r) => r.role.key === role)}
                          />
                          {role}
                        </label>
                      ),
                    )}
                  </div>
                </LiveForm>
              )}
            </div>
          ))}
          <Pagination page={page} pages={users.meta?.pages || 0} onChange={setPage} />
        </RemoteState>
      </Panel>
    </>
  )
}
