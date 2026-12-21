import {
  ArrowRight,
  ArrowUpRight,
  Check,
  ChevronRight,
  GitCompareArrows,
  Heart,
  Minus,
  PackageOpen,
  Plus,
  Search,
} from 'lucide-react'
import { motion } from 'motion/react'
import { Link } from 'react-router-dom'
import type { ReactNode } from 'react'
import { useStore } from '@/lib/store'
import { money } from '@/lib/utils'
import type { Product } from '@/data/catalog'
import { Button } from '@/components/ui/button'
import { ActionButton } from '@/components/remote'
import { Input } from '@/components/ui/input'

export function ProductImage({
  src,
  alt,
  className,
}: {
  src: string
  alt: string
  className?: string
}) {
  return (
    <img
      src={src}
      alt={alt}
      className={className}
      loading="lazy"
      onError={(e) => {
        e.currentTarget.onerror = null
        e.currentTarget.src = '/product-placeholder.svg'
      }}
    />
  )
}
export function ProductCard({ product: p }: { product: Product }) {
  const { wishlist, toggleWishlist, addToCart, compare, toggleCompare } = useStore()
  return (
    <motion.article
      className="product-card"
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3 }}
    >
      <div className="product-image">
        <Link to={`/products/${p.id}`} aria-label={`View ${p.name}`}>
          <ProductImage src={p.image} alt={p.name} />
        </Link>
        {p.tag && (
          <span className={`product-tag ${p.tag.includes('SAVE') ? 'orange' : ''}`}>{p.tag}</span>
        )}
        <ActionButton
          variant="ghost"
          className={`wish-button ${wishlist.includes(p.id) ? 'selected' : ''}`}
          aria-label={`${wishlist.includes(p.id) ? 'Remove' : 'Save'} ${p.name} ${wishlist.includes(p.id) ? 'from' : 'to'} wishlist`}
          aria-pressed={wishlist.includes(p.id)}
          action={() => toggleWishlist(p.id)}
        >
          <Heart size={13} fill={wishlist.includes(p.id) ? 'currentColor' : 'none'} />
        </ActionButton>
      </div>
      <div className="product-info">
        <div className="product-meta">
          <span>{p.brand.toUpperCase()}</span>
        </div>
        <Link className="product-title" to={`/products/${p.id}`}>
          {p.name}
        </Link>
        <p className="product-specs">{p.specs}</p>
        <div className="product-bottom">
          <div className="product-price">
            {money(p.price)}
            {p.originalPrice > p.price && <del>{money(p.originalPrice)}</del>}
          </div>
          <ActionButton
            className="add-button"
            disabled={p.stock === 0}
            aria-label={`Add ${p.name} to bag`}
            action={() => addToCart(p.id)}
          >
            <Plus size={13} />
          </ActionButton>
        </div>
        <button
          className="compare-button"
          onClick={() => toggleCompare(p.id)}
          aria-pressed={compare.includes(p.id)}
        >
          {compare.includes(p.id) ? <Check size={10} /> : <GitCompareArrows size={10} />}{' '}
          {compare.includes(p.id) ? 'Added to compare' : 'Compare'}
        </button>
      </div>
    </motion.article>
  )
}
export function PageHeading({
  title,
  description,
  action,
}: {
  title: string
  description: string
  action?: ReactNode
}) {
  return (
    <div className="page-heading">
      <div>
        <h1 className="page-title">{title}</h1>
        <p className="page-description">{description}</p>
      </div>
      {action}
    </div>
  )
}
export function Breadcrumb({ items }: { items: string[] }) {
  return (
    <nav className="breadcrumb" aria-label="Breadcrumb">
      <Link to="/">Home</Link>
      {items.map((item, i) => (
        <span key={i} className="inline-flex items-center gap-2">
          <ChevronRight size={11} />
          {item}
        </span>
      ))}
    </nav>
  )
}
export function EmptyState({
  title,
  description,
  action,
  icon,
}: {
  title: string
  description: string
  action?: ReactNode
  icon?: ReactNode
}) {
  return (
    <div className="empty-state">
      {icon || <PackageOpen size={35} strokeWidth={1.2} />}
      <h3>{title}</h3>
      <p>{description}</p>
      {action}
    </div>
  )
}
export function SearchInput({
  value,
  onChange,
  placeholder = 'Search products…',
  label = 'Search products',
}: {
  value: string
  onChange: (value: string) => void
  placeholder?: string
  label?: string
}) {
  return (
    <div className="search-field">
      <Search />
      <Input
        aria-label={label}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  )
}
export function Quantity({
  value,
  onChange,
  max = 99,
}: {
  value: number
  onChange: (n: number) => void
  max?: number
}) {
  return (
    <div className="quantity">
      <button
        aria-label="Decrease quantity"
        disabled={value <= 1}
        onClick={() => onChange(value - 1)}
      >
        <Minus size={12} />
      </button>
      <span aria-live="polite">{value}</span>
      <button
        aria-label="Increase quantity"
        disabled={value >= max}
        onClick={() => onChange(value + 1)}
      >
        <Plus size={12} />
      </button>
    </div>
  )
}
export function BrowseButton() {
  return (
    <Button asChild>
      <Link to="/shop">
        Explore the collection <ArrowRight />
      </Link>
    </Button>
  )
}
export function ViewAll({
  to = '/shop',
  children = 'View all products',
}: {
  to?: string
  children?: ReactNode
}) {
  return (
    <Link className="text-link" to={to}>
      {children}
      <ArrowUpRight size={14} />
    </Link>
  )
}
