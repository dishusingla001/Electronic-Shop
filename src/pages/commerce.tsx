import { useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { toast } from 'sonner'
import { useStore } from '@/lib/store'
import { useAuth } from '@/lib/auth'
import { api, command, send } from '@/lib/api'
import { useResource } from '@/hooks/use-resource'
import { minorMoney, type Address, type Invoice, type Order } from '@/lib/types'
import { downloadFile } from '@/lib/utils'
import { ActionButton, Field, LiveForm, Pagination, RemoteState } from '@/components/remote'
import {
  Breadcrumb,
  BrowseButton,
  EmptyState,
  PageHeading,
  ProductImage,
} from '@/components/shared'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
export function Cart() {
  const store = useStore()
  return (
    <div className="container page">
      <Breadcrumb items={['Your bag']} />
      <PageHeading
        title="Good choices, all together."
        description="Your cart uses current catalog prices. Stock is reserved when you place an order."
      />
      <RemoteState {...store}>
        {store.cartData?.items.length ? (
          <div className="cart-layout">
            <div>
              {store.cartData.items.map((item) => (
                <article className="cart-item" key={item.variant.id}>
                  <ProductImage
                    src={item.variant.product.media[0]?.url || '/product-placeholder.svg'}
                    alt={item.variant.product.name}
                  />
                  <div>
                    <Link className="font-bold" to={`/products/${item.variant.id}`}>
                      {item.variant.product.name}
                    </Link>
                    <p>
                      {item.variant.name} · {item.variant.sku}
                    </p>
                    <p>{minorMoney(item.variant.priceMinor)} before tax</p>
                    <div className="flex gap-3 items-center mt-4">
                      <ActionButton
                        size="sm"
                        variant="outline"
                        aria-label={`Decrease quantity of ${item.variant.product.name}`}
                        disabled={item.quantity <= 1}
                        action={() => store.setQuantity(item.variant.id, '', item.quantity - 1)}
                      >
                        −
                      </ActionButton>
                      <span>{item.quantity}</span>
                      <ActionButton
                        size="sm"
                        variant="outline"
                        aria-label={`Increase quantity of ${item.variant.product.name}`}
                        disabled={item.quantity >= Math.min(99, item.variant.available)}
                        action={() => store.setQuantity(item.variant.id, '', item.quantity + 1)}
                      >
                        +
                      </ActionButton>
                      <ActionButton
                        size="sm"
                        variant="ghost"
                        action={() => store.setQuantity(item.variant.id, '', 0)}
                      >
                        Remove {item.variant.product.name}
                      </ActionButton>
                    </div>
                    {item.quantity > item.variant.available && (
                      <p role="alert">Availability changed. Reduce the quantity before checkout.</p>
                    )}
                  </div>
                  <b>{minorMoney(item.totalMinor)}</b>
                </article>
              ))}
            </div>
            <div className="panel h-fit">
              <h2 className="text-xl mb-5">Order summary</h2>
              <p>Items: {minorMoney(store.cartData.subtotalMinor)}</p>
              <p>Tax: {minorMoney(store.cartData.taxMinor)}</p>
              <p className="font-bold mt-4">
                Total before shipping: {minorMoney(store.cartData.totalMinor)}
              </p>
              <Button asChild className="mt-6 w-full">
                <Link to="/checkout">Continue to checkout</Link>
              </Button>
            </div>
          </div>
        ) : (
          <EmptyState
            title="Your bag is empty."
            description="Find something you love in the catalog."
            action={<BrowseButton />}
          />
        )}
      </RemoteState>
    </div>
  )
}
export function Checkout() {
  const store = useStore()
  const auth = useAuth()
  const addresses = useResource<Address[]>('/addresses')
  const config = useResource<{
    currency: string
    shippingMinor: number
    reservationMinutes: number
  }>('/store/config')
  const [addressId, setAddressId] = useState('')
  const [add, setAdd] = useState(false)
  const navigate = useNavigate()
  return (
    <div className="container page">
      <PageHeading
        title="Make it yours."
        description="Confirm your delivery details. Prices, tax, shipping and availability are validated by the server."
      />
      <RemoteState {...store}>
        <RemoteState {...addresses}>
          <RemoteState {...config}>
            {!store.cartData?.items.length ? (
              <EmptyState
                title="Your bag is empty."
                description="Add products before checkout."
                action={<BrowseButton />}
              />
            ) : (
              <div className="cart-layout">
                <div className="panel">
                  <h2 className="text-xl mb-5">Delivery address</h2>
                  {addresses.data?.map((a) => (
                    <label className="filter-check mb-4" key={a.id}>
                      <input
                        type="radio"
                        name="address"
                        checked={addressId === a.id}
                        onChange={() => setAddressId(a.id)}
                      />
                      <span>
                        {a.name} · {a.line1}, {a.city}, {a.region} {a.postalCode}
                      </span>
                    </label>
                  ))}
                  <Button variant="outline" onClick={() => setAdd(!add)}>
                    {add ? 'Close address form' : 'Add delivery address'}
                  </Button>
                  {(add || !addresses.data?.length) && (
                    <div className="mt-6">
                      <LiveForm
                        label="Save delivery address"
                        submit={async (data) => {
                          const fields = Object.fromEntries(data.entries())
                          const result = await send<Address>('/addresses', 'POST', fields)
                          setAddressId(result.data.id)
                          setAdd(false)
                          addresses.reload()
                        }}
                      >
                        <Field
                          label="Recipient name"
                          name="name"
                          required
                          maxLength={100}
                          defaultValue={auth.user?.name}
                        />
                        <Field
                          label="Phone number"
                          name="phone"
                          type="tel"
                          required
                          maxLength={30}
                        />
                        <Field label="Street address" name="line1" required maxLength={150} />
                        <Field label="Apartment / unit (optional)" name="line2" maxLength={150} />
                        <Field label="City" name="city" required maxLength={80} />
                        <Field label="State / region" name="region" required maxLength={80} />
                        <Field label="Postal code" name="postalCode" required maxLength={20} />
                        <Field
                          label="Country code"
                          name="country"
                          required
                          defaultValue="IN"
                          pattern="[A-Z]{2}"
                          maxLength={2}
                        />
                      </LiveForm>
                    </div>
                  )}
                </div>
                <div className="panel h-fit">
                  <h2 className="text-xl mb-5">Review your order</h2>
                  <p>Items: {minorMoney(store.cartData.subtotalMinor)}</p>
                  <p>Tax: {minorMoney(store.cartData.taxMinor)}</p>
                  <p>Shipping: {minorMoney(config.data?.shippingMinor || 0)}</p>
                  <p className="font-bold mt-4">
                    Total:{' '}
                    {minorMoney(
                      Number(store.cartData.totalMinor) + (config.data?.shippingMinor || 0),
                    )}
                  </p>
                  <p className="text-xs text-muted-foreground my-5">
                    Placing an order reserves stock for {config.data?.reservationMinutes} minutes.
                    Payment remains pending until received and verified by the store.
                  </p>
                  <ActionButton
                    disabled={!addressId}
                    className="w-full"
                    action={async () => {
                      const result = await command<{ order: Order }>('/orders', { addressId })
                      toast.success('Order created. Payment is pending.')
                      navigate(`/orders?placed=${result.data.order.id}`)
                      void store.reload()
                    }}
                  >
                    Place order
                  </ActionButton>
                </div>
              </div>
            )}
          </RemoteState>
        </RemoteState>
      </RemoteState>
    </div>
  )
}
export async function downloadInvoice(id: string) {
  const result = await api<Invoice>(`/invoices/${id}`)
  downloadFile(
    `${result.data.number}.json`,
    JSON.stringify(result.data, null, 2),
    'application/json',
  )
}
export function OrderCard({
  order,
  refresh,
  admin = false,
}: {
  order: Order
  refresh: () => void
  admin?: boolean
}) {
  const { can } = useAuth()
  const [open, setOpen] = useState(false)
  const detail = useResource<Order>(open ? `/orders/${order.id}` : null)
  const current = detail.data || order
  const next: Record<string, string> = {
    PAID: 'PROCESSING',
    PROCESSING: 'SHIPPED',
    SHIPPED: 'DELIVERED',
  }
  return (
    <article className="order-card">
      <header className="order-header">
        <div>
          <b>{order.number}</b>
          <p>{new Date(order.createdAt).toLocaleString()}</p>
        </div>
        <div>
          <b>{order.customerName}</b>
          <p>{minorMoney(order.totalMinor, order.currency)}</p>
        </div>
        <Badge tone={order.status === 'DELIVERED' ? 'green' : 'neutral'}>
          {order.status.replaceAll('_', ' ')}
        </Badge>
      </header>
      <div className="order-body">
        {order.items.map((i) => (
          <div key={i.id} className="flex justify-between gap-4 py-2 text-sm">
            <span>
              {i.productName} · {i.variantName} × {i.quantity}
            </span>
            <b>{minorMoney(i.totalMinor, order.currency)}</b>
          </div>
        ))}
        <Button className="mt-4" variant="outline" onClick={() => setOpen(!open)}>
          {open ? 'Hide details' : 'View order details'}
        </Button>
        {open && (
          <div className="mt-5">
            <RemoteState {...detail}>
              <p className="text-xs mb-4">
                Subtotal {minorMoney(current.subtotalMinor)} · Tax {minorMoney(current.taxMinor)} ·
                Shipping {minorMoney(current.shippingMinor)}
              </p>
              <div className="flex flex-wrap gap-3">
                {current.status === 'AWAITING_PAYMENT' && (
                  <>
                    <ActionButton
                      variant="outline"
                      action={async () => {
                        await send(`/orders/${order.id}/cancel`, 'POST')
                        refresh()
                        detail.reload()
                      }}
                    >
                      Cancel unpaid order
                    </ActionButton>
                    {!current.payments?.length && (
                      <ActionButton
                        action={async () => {
                          await command('/payments/intents', {
                            orderId: order.id,
                            provider: 'MANUAL',
                          })
                          detail.reload()
                          toast.success(
                            'Manual payment request recorded. Contact the store to arrange payment before the reservation expires.',
                          )
                        }}
                      >
                        Arrange payment with store
                      </ActionButton>
                    )}
                    <p className="text-xs w-full">
                      Reserved until {new Date(current.expiresAt).toLocaleString()}. No payment is
                      implied by placing this order.
                    </p>
                  </>
                )}
                {current.payments?.map((payment) => (
                  <div key={payment.id} className="w-full text-sm">
                    <span>
                      {payment.provider} · {payment.status}
                    </span>
                    {admin &&
                      can('payments:manage') &&
                      payment.provider === 'MANUAL' &&
                      payment.status === 'PENDING' && (
                        <LiveForm
                          label="Confirm received payment"
                          submit={async (data) => {
                            await send(`/payments/${payment.id}/confirm`, 'POST', {
                              reference: String(data.get('reference')),
                            })
                            detail.reload()
                            refresh()
                          }}
                        >
                          <Field
                            label="Actual payment reference"
                            name="reference"
                            required
                            maxLength={100}
                          />
                        </LiveForm>
                      )}
                  </div>
                ))}
                {admin &&
                  can('payments:manage') &&
                  current.status === 'AWAITING_PAYMENT' &&
                  !current.payments?.length && (
                    <ActionButton
                      action={async () => {
                        await command('/payments/intents', {
                          orderId: order.id,
                          provider: 'MANUAL',
                        })
                        detail.reload()
                      }}
                    >
                      Create manual payment request
                    </ActionButton>
                  )}
                {admin && can('orders:manage') && next[current.status] && (
                  <ActionButton
                    action={async () => {
                      await send(`/orders/${order.id}/status`, 'PATCH', {
                        status: next[current.status],
                      })
                      detail.reload()
                      refresh()
                    }}
                  >
                    Mark {next[current.status].toLowerCase()}
                  </ActionButton>
                )}
                {current.invoice && (
                  <ActionButton
                    variant="outline"
                    action={() => downloadInvoice(current.invoice!.id)}
                  >
                    Download invoice {current.invoice.number}
                  </ActionButton>
                )}
              </div>
            </RemoteState>
          </div>
        )}
      </div>
    </article>
  )
}
export function Orders() {
  const [page, setPage] = useState(1)
  const [status, setStatus] = useState('')
  const orders = useResource<Order[]>(
    `/orders?limit=10&page=${page}${status ? `&status=${status}` : ''}`,
  )
  const [params] = useSearchParams()
  return (
    <div className="container page">
      <PageHeading
        title="Your orders."
        description="Order history and payment status from your account."
      />
      {params.get('placed') && (
        <p role="status" className="detail-banner">
          Order created. Review the payment instructions in your order details.
        </p>
      )}
      <select
        className="select mb-5"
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
      <RemoteState {...orders}>
        {orders.data?.length ? (
          orders.data.map((o) => <OrderCard key={o.id} order={o} refresh={orders.reload} />)
        ) : (
          <EmptyState
            title="No orders yet."
            description="Your orders will appear here after checkout."
            action={<BrowseButton />}
          />
        )}
        <Pagination page={page} pages={orders.meta?.pages || 0} onChange={setPage} />
      </RemoteState>
    </div>
  )
}
