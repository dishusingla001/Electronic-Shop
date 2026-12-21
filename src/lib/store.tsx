import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { toast } from 'sonner'
import type { Product } from '@/data/catalog'
import { allPages, api, command, errorMessage, send } from './api'
import { useAuth } from './auth'
import type { ApiCategory, ApiProduct, Balance, CartResponse } from './types'
export interface CatalogCategory {
  slug: string
  name: string
  description: string
  parentSlug?: string
}
export interface CartItem {
  productId: string
  quantity: number
  color: string
}
interface Store {
  products: Product[]
  catalogCategories: CatalogCategory[]
  cart: CartItem[]
  cartData: CartResponse | null
  wishlist: string[]
  compare: string[]
  loading: boolean
  error: string
  reload: () => Promise<void>
  saveCategory: (category: { slug?: string; name: string; parentSlug?: string }) => Promise<string>
  removeCategory: (slug: string) => Promise<void>
  addToCart: (id: string, quantity?: number, color?: string) => Promise<void>
  setQuantity: (id: string, color: string, quantity: number) => Promise<void>
  toggleWishlist: (id: string) => Promise<void>
  toggleCompare: (id: string) => void
  updateProduct: (product: Product) => Promise<void>
}
const Context = createContext<Store | null>(null)
const emptyCart: CartResponse = { items: [], subtotalMinor: '0', taxMinor: '0', totalMinor: '0' }
export function StoreProvider({ children }: { children: ReactNode }) {
  const { user, loading: authLoading, can } = useAuth()
  const [products, setProducts] = useState<Product[]>([])
  const [categories, setCategories] = useState<ApiCategory[]>([])
  const [cartData, setCartData] = useState<CartResponse | null>(null)
  const [wishlist, setWishlist] = useState<string[]>([])
  const [compare, setCompare] = useState<string[]>(() => {
    try {
      const saved: unknown = JSON.parse(localStorage.getItem('brandmart-compare-live') || '[]')
      return Array.isArray(saved)
        ? saved.filter((x): x is string => typeof x === 'string').slice(0, 3)
        : []
    } catch {
      return []
    }
  })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const generation = useRef(0)
  const reload = useCallback(async () => {
    if (authLoading) return
    const current = ++generation.current
    setLoading(true)
    setError('')
    try {
      const [cats, catalog, publicCatalog, balances, shopping, saved] = await Promise.all([
        allPages<ApiCategory>('/categories'),
        allPages<ApiProduct>(can('catalog:manage') ? '/admin/products' : '/products'),
        can('catalog:manage') ? allPages<ApiProduct>('/products') : Promise.resolve([]),
        can('inventory:read') ? allPages<Balance>('/inventory') : Promise.resolve([]),
        user ? api<CartResponse>('/cart').then((r) => r.data) : Promise.resolve(emptyCart),
        user ? allPages<{ variant: { id: string } }>('/wishlist') : Promise.resolve([]),
      ])
      const publicVariants = new Map(
        publicCatalog.flatMap((p) => p.variants.map((v) => [v.id, v] as const)),
      )
      const rows = catalog.flatMap((p) =>
        p.variants.map((v) => {
          const attrs = Object.fromEntries(v.attributes.map((a) => [a.key, a.value]))
          const leaf = cats.find((c) => c.id === p.category.id)
          let root = leaf
          for (let i = 0; root?.parentId && i < 20; i++)
            root = cats.find((c) => c.id === root?.parentId)
          const stock =
            v.available ??
            publicVariants.get(v.id)?.available ??
            balances
              .filter((b) => b.variantId === v.id && b.location.isDefault && b.location.active)
              .reduce((s, b) => s + b.available, 0)
          return {
            attributes: attrs,
            id: v.id,
            productId: p.id,
            sku: v.sku,
            variantName: v.name,
            active: p.active !== false && v.active !== false,
            name: p.name,
            brand: p.brand.name,
            category: root?.id || p.category.id,
            subcategory: leaf?.parentId ? leaf.id : undefined,
            price: Number(v.priceMinor) / 100,
            originalPrice: Number(v.priceMinor) / 100,
            costMinor: v.costMinor,
            taxRateBps: v.taxRateBps,
            currency: v.currency,
            rating: 0,
            reviews: 0,
            image: p.media[0]?.url || '/product-placeholder.svg',
            specs: attrs.Specifications || v.name,
            stock,
            description: p.description,
            features: v.attributes
              .filter((a) => !['Specifications', 'Colour', 'Warranty'].includes(a.key))
              .map((a) => `${a.key}: ${a.value}`),
            color: attrs.Colour || v.name,
            warranty: attrs.Warranty || 'Contact the store for warranty details',
          } satisfies Product
        }),
      )
      if (current !== generation.current) return
      setProducts(rows)
      setCategories(cats)
      setCartData(shopping)
      setWishlist(saved.map((s) => s.variant.id))
    } catch (e) {
      if (current === generation.current) {
        setError(errorMessage(e))
        setProducts([])
        setCategories([])
        setCartData(null)
        setWishlist([])
      }
    } finally {
      if (current === generation.current) setLoading(false)
    }
  }, [authLoading, user?.id, user?.permissions.join('|')])
  useEffect(() => {
    setProducts([])
    setCartData(null)
    setWishlist([])
    void reload()
    return () => {
      generation.current++
    }
  }, [reload])
  useEffect(() => {
    try {
      localStorage.setItem('brandmart-compare-live', JSON.stringify(compare))
    } catch {
      /* Comparison remains available in memory. */
    }
  }, [compare])
  const catalogCategories = categories.map((c) => ({
    slug: c.id,
    name: c.name,
    description: 'Explore the collection.',
    parentSlug: c.parentId || undefined,
  }))
  const requireUser = () => {
    if (!user) {
      window.location.assign(`/login?returnTo=${encodeURIComponent(window.location.pathname)}`)
      return false
    }
    return true
  }
  const shoppingRefresh = async () => {
    const [cart, saved] = await Promise.all([
      api<CartResponse>('/cart'),
      allPages<{ variant: { id: string } }>('/wishlist'),
    ])
    setCartData(cart.data)
    setWishlist(saved.map((s) => s.variant.id))
  }
  const shoppingAction = async (action: () => Promise<unknown>, success?: string) => {
    if (!requireUser()) return
    try {
      await action()
      await shoppingRefresh()
      if (success) toast.success(success)
    } catch (e) {
      toast.error(errorMessage(e))
    }
  }
  return (
    <Context.Provider
      value={{
        products,
        catalogCategories,
        cartData,
        cart: (cartData?.items || []).map((i) => ({
          productId: i.variant.id,
          quantity: i.quantity,
          color: i.variant.name,
        })),
        wishlist,
        compare,
        loading: loading || authLoading,
        error,
        reload,
        saveCategory: async ({ slug, name, parentSlug }) => {
          const normalized = name.trim().replace(/\s+/g, ' ')
          if (!normalized || normalized.length > 60)
            throw Error('Enter a name between 1 and 60 characters.')
          if (
            catalogCategories.some(
              (c) =>
                c.slug !== slug &&
                c.parentSlug === parentSlug &&
                c.name.toLowerCase() === normalized.toLowerCase(),
            )
          )
            throw Error('That name already exists in this group.')
          const result = slug
            ? await send<ApiCategory>(`/categories/${slug}`, 'PATCH', { name: normalized })
            : await send<ApiCategory>('/categories', 'POST', {
                name: normalized,
                slug: `category-${crypto.randomUUID()}`,
                ...(parentSlug ? { parentId: parentSlug } : {}),
              })
          await reload()
          return result.data.id
        },
        removeCategory: async (slug) => {
          await send(`/categories/${slug}`, 'DELETE')
          await reload()
        },
        addToCart: async (id, quantity = 1) =>
          shoppingAction(
            () =>
              send(`/cart/items/${id}`, 'PUT', {
                quantity:
                  (cartData?.items.find((i) => i.variant.id === id)?.quantity || 0) + quantity,
              }),
            'Added to your bag',
          ),
        setQuantity: async (id, _color, quantity) =>
          shoppingAction(() =>
            quantity <= 0
              ? send(`/cart/items/${id}`, 'DELETE')
              : send(`/cart/items/${id}`, 'PUT', { quantity }),
          ),
        toggleWishlist: async (id) =>
          shoppingAction(
            () => send(`/wishlist/items/${id}`, wishlist.includes(id) ? 'DELETE' : 'PUT'),
            wishlist.includes(id) ? 'Removed from wishlist' : 'Saved to wishlist',
          ),
        toggleCompare: (id) =>
          setCompare((items) => {
            if (items.includes(id)) return items.filter((x) => x !== id)
            if (items.length >= 3) {
              toast.info('Compare up to three products. Remove one to add another.')
              return items
            }
            return [...items, id]
          }),
        updateProduct: async (p) => {
          const attrs = {
            ...p.attributes,
            Specifications: p.specs,
            Colour: p.color,
            Warranty: p.warranty,
          }
          await command('/admin/catalog-items', {
            ...(p.productId ? { productId: p.productId, variantId: p.id } : {}),
            name: p.name,
            brandName: p.brand,
            categoryId: p.subcategory || p.category,
            description: p.description,
            sku: p.sku,
            variantName: p.variantName || p.color,
            priceMinor: Math.round(p.price * 100),
            costMinor: Number(p.costMinor || 0),
            taxRateBps: p.taxRateBps || 0,
            active: p.active !== false,
            attributes: attrs,
            imageUrl: p.image.startsWith('https://') ? p.image : '',
          })
          await reload()
        },
      }}
    >
      {children}
    </Context.Provider>
  )
}
export function useStore() {
  const value = useContext(Context)
  if (!value) throw Error('StoreProvider required')
  return value
}
