import { Component, Suspense, lazy, useEffect, type ErrorInfo, type ReactNode } from 'react'
import { BrowserRouter, Link, Route, Routes, useLocation } from 'react-router-dom'
import { MotionConfig } from 'motion/react'
import { Toaster } from 'sonner'
import { ArrowLeft, RotateCcw } from 'lucide-react'
import { StoreProvider } from '@/lib/store'
import { AuthProvider, RequireAuth } from '@/lib/auth'
import { AuthPage } from '@/pages/auth'
import { StoreLayout, AdminLayout } from '@/components/layout'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { EmptyState } from '@/components/shared'
import { Home } from '@/pages/home'
const Account = lazy(() =>
  import('@/pages/assistant-contact').then((m) => ({ default: m.Account })),
)
const UsersAdmin = lazy(() =>
  import('@/pages/admin-operations').then((m) => ({ default: m.UsersAdmin })),
)
const Shop = lazy(() => import('@/pages/catalog').then((m) => ({ default: m.Shop })))
const Categories = lazy(() => import('@/pages/catalog').then((m) => ({ default: m.Categories })))
const ProductDetails = lazy(() =>
  import('@/pages/catalog').then((m) => ({ default: m.ProductDetails })),
)
const Compare = lazy(() => import('@/pages/catalog').then((m) => ({ default: m.Compare })))
const Wishlist = lazy(() => import('@/pages/catalog').then((m) => ({ default: m.Wishlist })))
const Cart = lazy(() => import('@/pages/commerce').then((m) => ({ default: m.Cart })))
const Checkout = lazy(() => import('@/pages/commerce').then((m) => ({ default: m.Checkout })))
const Orders = lazy(() => import('@/pages/commerce').then((m) => ({ default: m.Orders })))
const Assistant = lazy(() =>
  import('@/pages/assistant-contact').then((m) => ({ default: m.Assistant })),
)
const Contact = lazy(() =>
  import('@/pages/assistant-contact').then((m) => ({ default: m.Contact })),
)
const Overview = lazy(() =>
  import('@/pages/admin-dashboard').then((m) => ({ default: m.Overview })),
)
const SalesAnalytics = lazy(() =>
  import('@/pages/admin-dashboard').then((m) => ({ default: m.SalesAnalytics })),
)
const ProductsAdmin = lazy(() =>
  import('@/pages/admin-operations').then((m) => ({ default: m.ProductsAdmin })),
)
const Inventory = lazy(() =>
  import('@/pages/admin-operations').then((m) => ({ default: m.Inventory })),
)
const OrdersAdmin = lazy(() =>
  import('@/pages/admin-operations').then((m) => ({ default: m.OrdersAdmin })),
)
const Billing = lazy(() => import('@/pages/admin-operations').then((m) => ({ default: m.Billing })))
const CustomersAdmin = lazy(() =>
  import('@/pages/admin-operations').then((m) => ({ default: m.CustomersAdmin })),
)
const SuppliersAdmin = lazy(() =>
  import('@/pages/admin-operations').then((m) => ({ default: m.SuppliersAdmin })),
)
const MarketIntelligence = lazy(() =>
  import('@/pages/market').then((m) => ({ default: m.MarketIntelligence })),
)
const RecommendationsAdmin = lazy(() =>
  import('@/pages/market').then((m) => ({ default: m.RecommendationsAdmin })),
)
function RouteEffects() {
  const { pathname } = useLocation()
  useEffect(() => {
    window.scrollTo(0, 0)
    const title =
      pathname === '/'
        ? 'Good tech. Great possibilities.'
        : pathname.split('/').filter(Boolean).at(-1)?.replaceAll('-', ' ') || 'Home'
    document.title = `BrandMart — ${title.charAt(0).toUpperCase() + title.slice(1)}`
  }, [pathname])
  return null
}
function Loading() {
  return (
    <div className="container page" aria-live="polite">
      <p className="text-xs text-muted-foreground mb-5">A little possibility is on its way…</p>
      <Skeleton className="h-12 w-1/2 mb-7" />
      <div className="loading-grid">
        {[1, 2, 3, 4].map((i) => (
          <Skeleton className="h-56" key={i} />
        ))}
      </div>
    </div>
  )
}
function NotFound() {
  return (
    <div className="container page">
      <EmptyState
        title="A little off the beaten path."
        description="We couldn’t find that page. Let’s get you back to something good."
        action={
          <Button asChild>
            <Link to="/">
              <ArrowLeft />
              Back to BrandMart
            </Link>
          </Button>
        }
      />
    </div>
  )
}
class AppErrorBoundary extends Component<{ children: ReactNode }, { error: boolean }> {
  state = { error: false }
  static getDerivedStateFromError() {
    return { error: true }
  }
  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('BrandMart view error', error, info.componentStack)
  }
  render() {
    if (this.state.error)
      return (
        <div className="container page">
          <EmptyState
            title="A little hiccup along the way."
            description="Something interrupted this view. Reload to try again. Your account data is saved on the server."
            action={
              <Button onClick={() => window.location.reload()}>
                <RotateCcw />
                Reload BrandMart
              </Button>
            }
          />
        </div>
      )
    return this.props.children
  }
}
export default function App() {
  return (
    <AppErrorBoundary>
      <MotionConfig reducedMotion="user">
        <BrowserRouter>
          <AuthProvider>
            <StoreProvider>
              <RouteEffects />
              <Suspense fallback={<Loading />}>
                <Routes>
                  <Route element={<StoreLayout />}>
                    <Route index element={<Home />} />
                    <Route path="shop" element={<Shop />} />
                    <Route path="categories" element={<Categories />} />
                    <Route path="products/:id" element={<ProductDetails />} />
                    <Route path="compare" element={<Compare />} />
                    <Route path="assistant" element={<Assistant />} />
                    <Route path="login" element={<AuthPage />} />
                    <Route path="register" element={<AuthPage register />} />
                    <Route element={<RequireAuth />}>
                      <Route path="cart" element={<Cart />} />
                      <Route path="checkout" element={<Checkout />} />
                      <Route path="orders" element={<Orders />} />
                      <Route path="wishlist" element={<Wishlist />} />
                      <Route path="account" element={<Account />} />
                    </Route>
                    <Route path="contact" element={<Contact />} />
                    <Route path="*" element={<NotFound />} />
                  </Route>
                  <Route element={<RequireAuth staff />}>
                    <Route path="admin" element={<AdminLayout />}>
                      <Route index element={<Overview />} />
                      <Route element={<RequireAuth permission="catalog:manage" />}>
                        <Route path="products" element={<ProductsAdmin />} />
                      </Route>
                      <Route element={<RequireAuth permission="inventory:read" />}>
                        <Route path="inventory" element={<Inventory />} />
                      </Route>
                      <Route element={<RequireAuth permission="orders:read" />}>
                        <Route path="orders" element={<OrdersAdmin />} />
                      </Route>
                      <Route element={<RequireAuth permission="payments:manage" />}>
                        <Route path="billing" element={<Billing />} />
                      </Route>
                      <Route element={<RequireAuth permission="customers:read" />}>
                        <Route path="customers" element={<CustomersAdmin />} />
                      </Route>
                      <Route element={<RequireAuth permission="suppliers:manage" />}>
                        <Route path="suppliers" element={<SuppliersAdmin />} />
                      </Route>
                      <Route element={<RequireAuth permission="analytics:read" />}>
                        <Route path="analytics" element={<SalesAnalytics />} />
                      </Route>
                      <Route element={<RequireAuth permission="recommendations:read" />}>
                        <Route path="recommendations" element={<RecommendationsAdmin />} />
                      </Route>
                      <Route element={<RequireAuth permission="market:read" />}>
                        <Route path="market" element={<MarketIntelligence />} />
                      </Route>
                      <Route element={<RequireAuth permission="market:read" />}>
                        <Route path="market/:section" element={<MarketIntelligence />} />
                      </Route>
                      <Route element={<RequireAuth permission="users:read" />}>
                        <Route path="users" element={<UsersAdmin />} />
                      </Route>
                      <Route element={<RequireAuth permission="customers:read" />}>
                        <Route path="support" element={<Contact />} />
                      </Route>
                      <Route path="*" element={<NotFound />} />
                    </Route>
                  </Route>
                </Routes>
              </Suspense>
              <Toaster
                position="bottom-right"
                richColors
                closeButton
                toastOptions={{ style: { fontFamily: 'DM Sans, sans-serif', fontSize: 12 } }}
              />
            </StoreProvider>
          </AuthProvider>
        </BrowserRouter>
      </MotionConfig>
    </AppErrorBoundary>
  )
}
