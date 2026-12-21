import { Link } from 'react-router-dom'
import { ArrowRight, Headphones, House, Laptop, Smartphone, Watch, Gamepad2 } from 'lucide-react'
import { useStore } from '@/lib/store'
import { Button } from '@/components/ui/button'
import { ProductCard, EmptyState } from '@/components/shared'
import { RemoteState } from '@/components/remote'
export const categoryIcons = [Smartphone, Laptop, Headphones, Watch, Gamepad2, House]
export function Home() {
  const { products, catalogCategories, loading, error, reload } = useStore()
  const available = products.filter((p) => p.active !== false)
  return (
    <div className="container page">
      <section className="hero">
        <div className="hero-copy">
          <div className="eyebrow orange">THOUGHTFULLY CONNECTED</div>
          <h1>
            Good tech.
            <br />
            Great
            <br />
            <em>possibilities.</em>
          </h1>
          <p>
            Explore technology for your everyday. Discover, compare, and choose with confidence.
          </p>
          <Button asChild size="lg">
            <Link to="/shop">
              Find your next upgrade <ArrowRight />
            </Link>
          </Button>
        </div>
        <div className="hero-visual">
          <img
            src="/images/headphones.jpg"
            alt="Illustrative electronics photography"
            className="w-full h-full object-cover rounded-2xl"
          />
        </div>
      </section>
      <RemoteState loading={loading} error={error} reload={reload}>
        <section className="py-8">
          <div className="flex justify-between items-center mb-6">
            <h2 className="text-2xl font-bold">Explore your possibilities.</h2>
            <Link className="text-link" to="/categories">
              All categories <ArrowRight size={14} />
            </Link>
          </div>
          <div className="catalog-group-grid">
            {catalogCategories
              .filter((c) => !c.parentSlug)
              .map((c) => (
                <Link className="catalog-create-group" key={c.slug} to={`/shop?category=${c.slug}`}>
                  <House />
                  <strong>{c.name}</strong>
                  <span>Explore collection</span>
                </Link>
              ))}
          </div>
        </section>
        <section className="py-8">
          <h2 className="text-2xl font-bold mb-6">From our collection.</h2>
          {available.length ? (
            <div className="product-grid">
              {available.slice(0, 8).map((p) => (
                <ProductCard key={p.id} product={p} />
              ))}
            </div>
          ) : (
            <EmptyState
              title="A new collection is on its way."
              description="Products will appear here when the store adds them to its catalog."
            />
          )}
        </section>
      </RemoteState>
    </div>
  )
}
