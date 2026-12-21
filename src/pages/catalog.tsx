import { useEffect, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { ArrowRight, GitCompareArrows, Heart } from 'lucide-react'
import { useStore } from '@/lib/store'
import { useAuth } from '@/lib/auth'
import { send } from '@/lib/api'
import { money } from '@/lib/utils'
import { useResource } from '@/hooks/use-resource'
import { ActionButton, Field, LiveForm, Pagination, RemoteState } from '@/components/remote'
import {
  Breadcrumb,
  BrowseButton,
  EmptyState,
  PageHeading,
  ProductCard,
  ProductImage,
  Quantity,
  SearchInput,
} from '@/components/shared'
import { Button } from '@/components/ui/button'
export function Shop() {
  const { products, catalogCategories, loading, error, reload } = useStore()
  const [params, setParams] = useSearchParams()
  const [page, setPage] = useState(1)
  const [brand, setBrand] = useState('')
  const [max, setMax] = useState('')
  const [sort, setSort] = useState('newest')
  const query = params.get('q') || ''
  const category = params.get('category') || ''
  const subcategory = params.get('subcategory') || ''
  const setParam = (name: string, value: string) =>
    setParams((prev) => {
      const next = new URLSearchParams(prev)
      if (value) next.set(name, value)
      else next.delete(name)
      if (name === 'category') next.delete('subcategory')
      return next
    })
  useEffect(() => setPage(1), [query, category, subcategory, brand, max, sort])
  const active = products.filter((p) => p.active !== false)
  const results = active
    .filter(
      (p) =>
        (!category || p.category === category) &&
        (!subcategory || p.subcategory === subcategory) &&
        (!brand || p.brand === brand) &&
        (!max || p.price <= Number(max)) &&
        `${p.name} ${p.brand} ${p.sku} ${p.specs}`.toLowerCase().includes(query.toLowerCase()),
    )
    .sort((a, b) =>
      sort === 'price-low'
        ? a.price - b.price
        : sort === 'price-high'
          ? b.price - a.price
          : sort === 'name'
            ? a.name.localeCompare(b.name)
            : 0,
    )
  return (
    <div className="container page">
      <Breadcrumb items={['Shop']} />
      <PageHeading
        title="Find your next favourite."
        description="Explore our current catalog. Prices are before applicable tax."
      />
      <RemoteState loading={loading} error={error} reload={reload}>
        <div className="table-toolbar">
          <SearchInput value={query} onChange={(value) => setParam('q', value)} />
          <select
            className="select"
            aria-label="Filter by category"
            value={category}
            onChange={(e) => setParam('category', e.target.value)}
          >
            <option value="">All categories</option>
            {catalogCategories
              .filter((c) => !c.parentSlug)
              .map((c) => (
                <option key={c.slug} value={c.slug}>
                  {c.name}
                </option>
              ))}
          </select>
          <select
            className="select"
            aria-label="Filter by subcategory"
            value={subcategory}
            disabled={!category}
            onChange={(e) => setParam('subcategory', e.target.value)}
          >
            <option value="">All subcategories</option>
            {catalogCategories
              .filter((c) => c.parentSlug === category)
              .map((c) => (
                <option key={c.slug} value={c.slug}>
                  {c.name}
                </option>
              ))}
          </select>
          <select
            className="select"
            aria-label="Filter by brand"
            value={brand}
            onChange={(e) => setBrand(e.target.value)}
          >
            <option value="">All brands</option>
            {[...new Set(active.map((p) => p.brand))].sort().map((b) => (
              <option key={b}>{b}</option>
            ))}
          </select>
          <label className="field">
            <span>Maximum price (₹)</span>
            <input
              className="select"
              type="number"
              min="0"
              value={max}
              onChange={(e) => setMax(e.target.value)}
            />
          </label>
          <select
            className="select"
            aria-label="Sort products"
            value={sort}
            onChange={(e) => setSort(e.target.value)}
          >
            <option value="newest">Newest first</option>
            <option value="price-low">Price: low to high</option>
            <option value="price-high">Price: high to low</option>
            <option value="name">Name</option>
          </select>
          <Button
            variant="ghost"
            onClick={() => {
              setParams({})
              setBrand('')
              setMax('')
              setSort('newest')
            }}
          >
            Clear filters
          </Button>
        </div>
        <p className="text-xs text-muted-foreground mb-6">{results.length} products</p>
        {results.length ? (
          <>
            <div className="product-grid">
              {results.slice((page - 1) * 12, page * 12).map((p) => (
                <ProductCard product={p} key={p.id} />
              ))}
            </div>
            <Pagination page={page} pages={Math.ceil(results.length / 12)} onChange={setPage} />
          </>
        ) : (
          <EmptyState
            title="No products found."
            description="Try another search or clear your filters."
          />
        )}
      </RemoteState>
    </div>
  )
}
export function Categories() {
  const store = useStore()
  return (
    <div className="container page">
      <PageHeading
        title="A place for every possibility."
        description="Browse the categories in our store."
      />
      <RemoteState {...store}>
        <div className="catalog-group-grid">
          {store.catalogCategories
            .filter((c) => !c.parentSlug)
            .map((c) => (
              <Link className="catalog-create-group" key={c.slug} to={`/shop?category=${c.slug}`}>
                <h2>{c.name}</h2>
                <span>
                  {store.products.filter((p) => p.category === c.slug && p.active !== false).length}{' '}
                  products
                </span>
                <ArrowRight />
              </Link>
            ))}
        </div>
        {!store.catalogCategories.length && (
          <EmptyState
            title="No categories yet."
            description="Our catalog will appear here when it is ready."
          />
        )}
      </RemoteState>
    </div>
  )
}
interface Review {
  id: string
  rating: number
  title: string
  body: string
  createdAt: string
  author?: { name: string }
}
export function ProductDetails() {
  const { id } = useParams()
  const store = useStore()
  const { user } = useAuth()
  const p = store.products.find((p) => p.id === id && p.active !== false)
  const [quantity, setQuantity] = useState(1)
  const reviews = useResource<Review[]>(
    p?.productId ? `/products/${p.productId}/reviews?limit=100` : null,
  )
  return (
    <div className="container page">
      <RemoteState {...store}>
        {!p ? (
          <EmptyState
            title="Product unavailable."
            description="This product may no longer be available."
            action={<BrowseButton />}
          />
        ) : (
          <>
            <Breadcrumb
              items={[
                store.catalogCategories.find((c) => c.slug === p.category)?.name || 'Shop',
                p.name,
              ]}
            />
            <div className="detail-layout">
              <div className="detail-image">
                <ProductImage src={p.image} alt={p.name} />
              </div>
              <div className="detail-copy">
                <div className="eyebrow">{p.brand}</div>
                <h1 className="text-3xl font-bold mt-3">{p.name}</h1>
                <p className="text-xs text-muted-foreground mt-2">
                  {p.variantName} · {p.sku}
                </p>
                <div className="detail-price">{money(p.price)}</div>
                <p className="text-xs">
                  Before tax · {((p.taxRateBps || 0) / 100).toFixed(2)}% tax at checkout
                </p>
                <p className="my-5">{p.description}</p>
                <p className="text-sm">{p.specs}</p>
                <p className="text-xs mt-4">
                  {p.stock > 0 ? `${p.stock} available` : 'Out of stock'}
                </p>
                <div className="flex flex-wrap gap-3 my-6">
                  <Quantity value={quantity} onChange={setQuantity} max={Math.min(p.stock, 99)} />
                  <ActionButton disabled={!p.stock} action={() => store.addToCart(p.id, quantity)}>
                    Add to bag
                  </ActionButton>
                  <ActionButton variant="outline" action={() => store.toggleWishlist(p.id)}>
                    <Heart />
                    {store.wishlist.includes(p.id) ? 'Remove from wishlist' : 'Save to wishlist'}
                  </ActionButton>
                  <Button variant="ghost" onClick={() => store.toggleCompare(p.id)}>
                    <GitCompareArrows />
                    {store.compare.includes(p.id) ? 'Remove from compare' : 'Compare'}
                  </Button>
                </div>
                <p className="text-xs text-muted-foreground">{p.warranty}</p>
              </div>
            </div>
            <section className="mt-10 panel">
              <h2 className="text-xl mb-5">Customer reviews</h2>
              <RemoteState {...reviews}>
                {reviews.data?.length ? (
                  reviews.data.map((r) => (
                    <article key={r.id} className="border-b border-border py-4">
                      <b>
                        {r.title} · {r.rating}/5
                      </b>
                      <p className="text-sm mt-2">{r.body}</p>
                    </article>
                  ))
                ) : (
                  <p className="text-sm text-muted-foreground">No reviews yet.</p>
                )}
              </RemoteState>
              {user ? (
                <div className="mt-6">
                  <p className="text-xs mb-4">Reviews are available after a delivered purchase.</p>
                  <LiveForm
                    label="Submit review"
                    submit={async (data) => {
                      await send(`/products/${p.productId}/reviews`, 'POST', {
                        rating: Number(data.get('rating')),
                        title: String(data.get('title')),
                        body: String(data.get('body')),
                      })
                      reviews.reload()
                    }}
                  >
                    <Field label="Review title" name="title" required maxLength={120} />
                    <Field
                      label="Rating (1–5)"
                      name="rating"
                      type="number"
                      min="1"
                      max="5"
                      required
                    />
                    <Field label="Your review" name="body" required maxLength={3000} />
                  </LiveForm>
                </div>
              ) : (
                <Link to={`/login?returnTo=/products/${p.id}`} className="text-link mt-4">
                  Sign in to review
                </Link>
              )}
            </section>
          </>
        )}
      </RemoteState>
    </div>
  )
}
export function Wishlist() {
  const store = useStore()
  const items = store.products.filter((p) => store.wishlist.includes(p.id) && p.active !== false)
  return (
    <div className="container page">
      <PageHeading
        title="A few things you love."
        description="Your saved products, synchronized with your account."
      />
      <RemoteState {...store}>
        {items.length ? (
          <div className="product-grid">
            {items.map((p) => (
              <ProductCard key={p.id} product={p} />
            ))}
          </div>
        ) : (
          <EmptyState
            title="Your wishlist is empty."
            description="Save a product to find it here later."
            action={<BrowseButton />}
          />
        )}
      </RemoteState>
    </div>
  )
}
export function Compare() {
  const store = useStore()
  const items = store.products.filter((p) => store.compare.includes(p.id) && p.active !== false)
  return (
    <div className="container page">
      <PageHeading
        title="Find the right fit."
        description="Compare up to three variants. Your selection is saved on this device; product details come from the catalog."
      />
      <RemoteState {...store}>
        {items.length ? (
          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>Specification</th>
                  {items.map((p) => (
                    <th key={p.id}>
                      {p.name}
                      <br />
                      {p.variantName}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {[
                  ['Price', (p: (typeof items)[number]) => money(p.price)],
                  ['Brand', (p: (typeof items)[number]) => p.brand],
                  ['Specifications', (p: (typeof items)[number]) => p.specs],
                  ['Availability', (p: (typeof items)[number]) => `${p.stock} units`],
                  ['Warranty', (p: (typeof items)[number]) => p.warranty],
                ].map(([name, value]) => (
                  <tr key={String(name)}>
                    <th>{String(name)}</th>
                    {items.map((p) => (
                      <td key={p.id}>{typeof value === 'function' ? value(p) : value}</td>
                    ))}
                  </tr>
                ))}
                <tr>
                  <th>Actions</th>
                  {items.map((p) => (
                    <td key={p.id}>
                      <Button variant="outline" onClick={() => store.toggleCompare(p.id)}>
                        Remove {p.name}
                      </Button>
                      <Button asChild className="ml-2">
                        <Link to={`/products/${p.id}`}>View product</Link>
                      </Button>
                    </td>
                  ))}
                </tr>
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState
            title="A little perspective helps."
            description="Choose products from the catalog to compare."
            action={<BrowseButton />}
          />
        )}
      </RemoteState>
    </div>
  )
}
