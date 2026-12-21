import { useEffect, useState } from 'react'
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import {
  ArrowLeft,
  ArrowUpRight,
  BarChart3,
  Bell,
  Boxes,
  CreditCard,
  Globe2,
  Heart,
  LayoutDashboard,
  Menu,
  Package,
  Search,
  ShoppingBag,
  ShoppingCart,
  Sparkles,
  Truck,
  Users,
  X,
  Zap,
} from 'lucide-react'
import { useStore } from '@/lib/store'
import { useAuth } from '@/lib/auth'
import { send } from '@/lib/api'
import { useResource } from '@/hooks/use-resource'
import { ActionButton, RemoteState } from './remote'
import { Button } from './ui/button'
import { Input } from './ui/input'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './ui/dialog'
export function Logo() {
  return (
    <Link to="/" className="logo" aria-label="BrandMart home">
      <span className="logo-mark">
        <Zap fill="currentColor" strokeWidth={1.7} />
      </span>
      <span>
        brandmart<span className="logo-dot">.</span>
      </span>
    </Link>
  )
}
const storeLinks = [
  ['Home', '/'],
  ['Shop', '/shop'],
  ['Categories', '/categories'],
  ['Compare', '/compare'],
  ['AI Assistant', '/assistant'],
]
export function StoreLayout() {
  const { cart, wishlist, compare } = useStore()
  const { user, logout } = useAuth()
  const staff = user?.roles.some((r) => r.role.key !== 'CUSTOMER')
  const [menu, setMenu] = useState(false)
  const [search, setSearch] = useState(false)
  const [query, setQuery] = useState('')
  const location = useLocation()
  const navigate = useNavigate()
  useEffect(() => {
    setMenu(false)
    setSearch(false)
  }, [location.pathname])
  return (
    <>
      <a href="#main-content" className="skip-link">
        Skip to content
      </a>
      <div className="announcement">
        Good tech. Great possibilities. <Link to="/shop">Explore the collection ↗</Link>
      </div>
      <header className="site-header">
        <div className="container header-main">
          <Logo />
          <nav className="desktop-nav" aria-label="Main navigation">
            {storeLinks.map(([name, path]) => (
              <NavLink key={path} end={path === '/'} to={path}>
                {name}
                {name === 'Compare' && compare.length ? ` (${compare.length})` : ''}
              </NavLink>
            ))}
          </nav>
          <div className="header-actions">
            <button className="icon-link" aria-label="Search" onClick={() => setSearch(true)}>
              <Search />
            </button>
            <Link
              to="/wishlist"
              className="icon-link desktop-icon"
              aria-label={`Wishlist, ${wishlist.length} items`}
            >
              <Heart />
            </Link>
            <Link to="/orders" className="icon-link desktop-icon" aria-label="Your orders">
              <Package />
            </Link>
            <Link
              to="/cart"
              className="icon-link"
              aria-label={`Shopping bag, ${cart.reduce((s, i) => s + i.quantity, 0)} items`}
            >
              <ShoppingBag />
              {cart.length > 0 && (
                <span className="count">{cart.reduce((s, i) => s + i.quantity, 0)}</span>
              )}
            </Link>
            {staff && (
              <Link className="admin-link" to="/admin">
                Workspace <ArrowUpRight size={12} />
              </Link>
            )}
            <Link className="header-account-link text-sm" to={user ? '/account' : '/login'}>
              {user ? 'Account' : 'Sign in'}
            </Link>
            {user && (
              <ActionButton className="header-signout" size="sm" variant="ghost" action={logout}>
                Sign out
              </ActionButton>
            )}
            <button
              className="icon-link mobile-menu-button"
              aria-label="Open navigation"
              onClick={() => setMenu(true)}
            >
              <Menu />
            </button>
          </div>
        </div>
      </header>
      <main id="main-content">
        <Outlet />
      </main>
      <Footer />
      <Dialog open={menu} onOpenChange={setMenu}>
        <DialogContent>
          <DialogTitle className="text-xl font-bold">Explore BrandMart</DialogTitle>
          <DialogDescription className="text-xs mt-2">
            Good tech. Great possibilities.
          </DialogDescription>
          <nav className="mobile-nav">
            {[
              ...storeLinks,
              ['Wishlist', '/wishlist'],
              ['Your orders', '/orders'],
              ['Contact', '/contact'],
              [user ? 'Your account' : 'Sign in', user ? '/account' : '/login'],
              ...(staff ? [['Admin workspace', '/admin']] : []),
            ].map(([name, path]) => (
              <NavLink key={path} end to={path}>
                {name}
              </NavLink>
            ))}
          </nav>
          {user && (
            <ActionButton
              className="mt-4 w-full"
              variant="outline"
              action={async () => {
                await logout()
                setMenu(false)
              }}
            >
              Sign out
            </ActionButton>
          )}
        </DialogContent>
      </Dialog>
      <Dialog open={search} onOpenChange={setSearch}>
        <DialogContent>
          <DialogTitle className="text-xl font-bold">Find your next favourite.</DialogTitle>
          <DialogDescription className="text-xs mt-2 mb-5">
            Search the current product catalog.
          </DialogDescription>
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault()
              setSearch(false)
              navigate(`/shop?q=${encodeURIComponent(query)}`)
            }}
          >
            <Input
              aria-label="Search the collection"
              value={query}
              maxLength={150}
              onChange={(e) => setQuery(e.target.value)}
            />
            <Button type="submit" aria-label="Submit search">
              <Search />
            </Button>
          </form>
        </DialogContent>
      </Dialog>
    </>
  )
}
function Footer() {
  return (
    <footer className="footer">
      <div className="container">
        <div className="footer-grid">
          <div>
            <Logo />
            <p>Good technology brings us closer to what matters. Discover yours with BrandMart.</p>
          </div>
          <div>
            <h4>Discover</h4>
            <div className="footer-links">
              <Link to="/shop">Shop all products</Link>
              <Link to="/categories">Explore categories</Link>
              <Link to="/compare">Compare your favourites</Link>
              <Link to="/assistant">Product recommendations</Link>
            </div>
          </div>
          <div>
            <h4>Here to help</h4>
            <div className="footer-links">
              <Link to="/contact">Contact us</Link>
              <Link to="/orders">Order history</Link>
            </div>
          </div>
          <div>
            <h4>Your BrandMart</h4>
            <div className="footer-links">
              <Link to="/wishlist">Your wishlist</Link>
              <Link to="/account">Account and preferences</Link>
            </div>
          </div>
        </div>
        <div className="footer-bottom">
          <span>© {new Date().getFullYear()} BrandMart. Thoughtfully connected.</span>
          <span>Catalog and account data from BrandMart API</span>
        </div>
      </div>
    </footer>
  )
}
const adminLinks = [
  { name: 'Overview', path: '/admin', icon: LayoutDashboard, permission: '' },
  { name: 'Products', path: '/admin/products', icon: Package, permission: 'catalog:manage' },
  { name: 'Inventory', path: '/admin/inventory', icon: Boxes, permission: 'inventory:read' },
  { name: 'Orders', path: '/admin/orders', icon: ShoppingCart, permission: 'orders:read' },
  { name: 'Billing', path: '/admin/billing', icon: CreditCard, permission: 'payments:manage' },
  { name: 'Customers', path: '/admin/customers', icon: Users, permission: 'customers:read' },
  { name: 'Suppliers', path: '/admin/suppliers', icon: Truck, permission: 'suppliers:manage' },
  {
    name: 'Sales Analytics',
    path: '/admin/analytics',
    icon: BarChart3,
    permission: 'analytics:read',
  },
  {
    name: 'AI Recommendations',
    path: '/admin/recommendations',
    icon: Sparkles,
    permission: 'recommendations:read',
  },
  { name: 'Market Intelligence', path: '/admin/market', icon: Globe2, permission: 'market:read' },
  { name: 'Accounts & roles', path: '/admin/users', icon: Users, permission: 'users:read' },
  { name: 'Support requests', path: '/admin/support', icon: Package, permission: 'customers:read' },
]
export function AdminLayout() {
  const { user, can, logout } = useAuth()
  const [open, setOpen] = useState(false)
  const [notice, setNotice] = useState(false)
  const location = useLocation()
  useEffect(() => setOpen(false), [location.pathname])
  const alerts = useResource<{ id: string; title: string; message: string; status: string }[]>(
    notice && can('alerts:manage') ? '/alerts?limit=20' : null,
  )
  const current = adminLinks.find((link) =>
    link.path === '/admin'
      ? location.pathname === '/admin'
      : location.pathname.startsWith(link.path),
  )
  return (
    <div className="admin-shell">
      <a href="#main-content" className="skip-link">
        Skip to content
      </a>
      {open && (
        <button
          className="admin-mobile-overlay"
          aria-label="Close navigation"
          onClick={() => setOpen(false)}
        />
      )}
      <aside className={`admin-sidebar ${open ? 'open' : ''}`}>
        <Logo />
        <div className="workspace-label">Retail workspace</div>
        <nav className="admin-nav" aria-label="Admin navigation">
          {adminLinks
            .filter((l) => !l.permission || can(l.permission))
            .map(({ name, path, icon: Icon }) => (
              <NavLink to={path} key={path} end={path === '/admin'}>
                <Icon />
                {name}
              </NavLink>
            ))}
        </nav>
        <div className="admin-sidebar-bottom">
          <Link to="/">
            <ArrowLeft size={15} />
            Back to storefront
          </Link>
          <Link to="/account">Account settings</Link>
          <span className="text-xs">BRANDMART WORKSPACE</span>
        </div>
      </aside>
      <div className="admin-content">
        <header className="admin-topbar">
          <div className="admin-topbar-left">
            <button
              className="mobile-admin-toggle"
              aria-label="Open admin navigation"
              onClick={() => setOpen(!open)}
            >
              {open ? <X /> : <Menu />}
            </button>
            <span>Workspace › {current?.name}</span>
          </div>
          <div className="admin-topbar-right">
            <span className="demo-badge">API data</span>
            {can('alerts:manage') && (
              <button
                className="icon-link"
                aria-label="Notifications"
                onClick={() => setNotice(true)}
              >
                <Bell size={17} />
              </button>
            )}
            <span className="avatar" aria-label={user?.name}>
              {user?.name.slice(0, 2).toUpperCase()}
            </span>
            <ActionButton size="sm" variant="ghost" action={logout}>
              Sign out
            </ActionButton>
          </div>
        </header>
        <main id="main-content" className="admin-main">
          <Outlet />
        </main>
      </div>
      <Dialog open={notice} onOpenChange={setNotice}>
        <DialogContent>
          <DialogTitle className="text-xl font-bold">Workspace notifications</DialogTitle>
          <DialogDescription className="text-xs mt-2 mb-5">
            Actual alert records from the database.
          </DialogDescription>
          <RemoteState {...alerts}>
            {alerts.data?.length ? (
              alerts.data.map((a) => (
                <article key={a.id} className="py-3 border-b border-border">
                  <b>{a.title}</b>
                  <p className="text-xs">
                    {a.message} · {a.status}
                  </p>
                  {a.status === 'OPEN' && (
                    <ActionButton
                      size="sm"
                      variant="outline"
                      action={async () => {
                        await send(`/alerts/${a.id}`, 'PATCH', { status: 'ACKNOWLEDGED' })
                        alerts.reload()
                      }}
                    >
                      Acknowledge
                    </ActionButton>
                  )}
                  {a.status !== 'RESOLVED' && (
                    <ActionButton
                      size="sm"
                      variant="ghost"
                      action={async () => {
                        await send(`/alerts/${a.id}`, 'PATCH', { status: 'RESOLVED' })
                        alerts.reload()
                      }}
                    >
                      Resolve
                    </ActionButton>
                  )}
                </article>
              ))
            ) : (
              <p>No alerts.</p>
            )}
          </RemoteState>
        </DialogContent>
      </Dialog>
    </div>
  )
}
