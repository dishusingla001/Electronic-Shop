import { useState } from 'react'
import { Link } from 'react-router-dom'
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronRight,
  Eye,
  Folder,
  FolderPlus,
  Layers3,
  Package,
  Pencil,
  Plus,
  Trash2,
} from 'lucide-react'
import { toast } from 'sonner'
import { type Product } from '@/data/catalog'
import { useStore, type CatalogCategory } from '@/lib/store'
import { downloadFile, money } from '@/lib/utils'
import { AdminHeading, ExportButton, Panel } from '@/components/admin'
import { EmptyState, ProductImage, SearchInput } from '@/components/shared'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { RemoteState } from '@/components/remote'
import { Input } from '@/components/ui/input'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'

type GroupEditor = { group?: CatalogCategory; parentSlug?: string }
const message = (error: unknown) =>
  error instanceof Error ? error.message : 'Unable to save this change.'

export function ProductsAdmin() {
  const { products, catalogCategories, saveCategory, removeCategory, loading, error, reload } =
    useStore()
  const [saving, setSaving] = useState(false)
  const [categoryId, setCategoryId] = useState('')
  const [subcategoryId, setSubcategoryId] = useState('')
  const [allProducts, setAllProducts] = useState(false)
  const [query, setQuery] = useState('')
  const [groupEditor, setGroupEditor] = useState<GroupEditor | null>(null)
  const [deleting, setDeleting] = useState<CatalogCategory | null>(null)
  const [editor, setEditor] = useState<{ product?: Product } | null>(null)

  const roots = catalogCategories.filter((c) => !c.parentSlug)
  const category = roots.find((c) => c.slug === categoryId)
  const children = catalogCategories.filter((c) => c.parentSlug === categoryId)
  const subcategory = children.find((c) => c.slug === subcategoryId)
  const showProducts = allProducts || (!!category && (!children.length || !!subcategoryId))
  const categoryProducts = products.filter((p) => p.category === categoryId)
  const scoped = allProducts
    ? products
    : categoryProducts.filter(
        (p) =>
          !subcategoryId ||
          subcategoryId === 'all' ||
          (subcategoryId === 'unassigned'
            ? !children.some((c) => c.slug === p.subcategory)
            : p.subcategory === subcategoryId),
      )
  const results = scoped.filter((p) =>
    `${p.name} ${p.brand} ${p.id}`.toLowerCase().includes(query.toLowerCase()),
  )
  const label = (slug?: string) => catalogCategories.find((c) => c.slug === slug)?.name
  const selectCategory = (slug: string) => {
    setCategoryId(slug)
    setSubcategoryId('')
    setAllProducts(false)
    setQuery('')
  }
  const goHome = () => {
    selectCategory('')
    setAllProducts(false)
  }
  const groupCard = (group: CatalogCategory) => {
    const count = products.filter((p) =>
      group.parentSlug
        ? p.subcategory === group.slug && p.category === group.parentSlug
        : p.category === group.slug,
    ).length
    const childCount = catalogCategories.filter((c) => c.parentSlug === group.slug).length
    return (
      <div className="catalog-group" key={group.slug}>
        <button
          className="catalog-group-main"
          onClick={() => {
            if (group.parentSlug) {
              setSubcategoryId(group.slug)
              setQuery('')
            } else selectCategory(group.slug)
          }}
          aria-label={`Open ${group.name}`}
        >
          <span className="catalog-folder">
            <Folder size={23} strokeWidth={1.5} />
          </span>
          <strong>{group.name}</strong>
          <span>
            {count} {count === 1 ? 'product' : 'products'}
            {!group.parentSlug && childCount > 0
              ? ` · ${childCount} ${childCount === 1 ? 'subcategory' : 'subcategories'}`
              : ''}
          </span>
          <span className="catalog-group-link">
            {group.parentSlug || !childCount ? 'View products' : 'Browse subcategories'}{' '}
            <ArrowRight size={14} />
          </span>
        </button>
        <div className="catalog-group-actions">
          <Button
            variant="ghost"
            size="icon"
            aria-label={`Rename ${group.name}`}
            onClick={() => setGroupEditor({ group, parentSlug: group.parentSlug })}
          >
            <Pencil size={14} />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label={`Delete ${group.name}`}
            onClick={() => setDeleting(group)}
          >
            <Trash2 size={14} />
          </Button>
        </div>
      </div>
    )
  }
  const unassignedCount = categoryProducts.filter(
    (p) => !children.some((c) => c.slug === p.subcategory),
  ).length
  return (
    <>
      <AdminHeading
        title="Your catalog. Your way."
        description="Organize products into categories and subcategories that fit your store."
        actions={
          <>
            <Button size="sm" variant="outline" onClick={() => setGroupEditor({})}>
              <FolderPlus /> Add category
            </Button>
            <Button size="sm" onClick={() => setEditor({})} disabled={!roots.length}>
              <Plus /> Add product
            </Button>
          </>
        }
      />
      <div className="catalog-summary">
        <span>
          <Folder size={16} /> <b>{roots.length}</b> categories
        </span>
        <span>
          <Layers3 size={16} /> <b>{catalogCategories.length - roots.length}</b>{' '}
          {catalogCategories.length - roots.length === 1 ? 'subcategory' : 'subcategories'}
        </span>
        <span>
          <Package size={16} /> <b>{products.length}</b> products
        </span>
        <small>PostgreSQL · API data</small>
      </div>
      <RemoteState loading={loading} error={error} reload={reload}>
        <nav className="catalog-breadcrumb" aria-label="Catalog navigation">
          <button onClick={goHome} aria-current={!category && !allProducts ? 'page' : undefined}>
            Categories
          </button>
          {(category || allProducts) && <ChevronRight size={13} />}
          {category && (
            <button
              onClick={() => selectCategory(category.slug)}
              aria-current={!subcategoryId ? 'page' : undefined}
            >
              {category.name}
            </button>
          )}
          {category && subcategoryId && (
            <>
              <ChevronRight size={13} />
              <span aria-current="page">
                {subcategory?.name ||
                  (subcategoryId === 'unassigned' ? 'Unassigned' : 'All products')}
              </span>
            </>
          )}
          {allProducts && <span aria-current="page">All products</span>}
        </nav>
        <Panel
          title={
            !category && !allProducts
              ? 'Choose a category'
              : allProducts
                ? 'All products'
                : subcategory?.name ||
                  (subcategoryId === 'unassigned' ? 'Unassigned products' : category!.name)
          }
          description={
            !category && !allProducts
              ? 'Start with a category, choose a subcategory, then manage its products.'
              : !showProducts
                ? 'Choose a subcategory to see its products, or create a new one.'
                : `${scoped.length} products in this collection`
          }
          action={
            category ? (
              <Button
                size="sm"
                variant="outline"
                onClick={() => setGroupEditor({ parentSlug: category.slug })}
              >
                <Plus /> Add subcategory
              </Button>
            ) : !allProducts && products.length ? (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setAllProducts(true)
                  setQuery('')
                }}
              >
                View all products <ArrowRight />
              </Button>
            ) : undefined
          }
        >
          {!category && !allProducts ? (
            roots.length ? (
              <div className="catalog-group-grid">
                {roots.map(groupCard)}
                <button className="catalog-create-group" onClick={() => setGroupEditor({})}>
                  <Plus size={23} />
                  <strong>Add category</strong>
                  <span>e.g. Washing machines</span>
                </button>
              </div>
            ) : (
              <EmptyState
                title="Build your first category."
                description="Create a category such as Washing machines, then add the subcategories you need."
                action={
                  <Button onClick={() => setGroupEditor({})}>
                    <Plus /> Add category
                  </Button>
                }
              />
            )
          ) : !showProducts ? (
            <div className="catalog-group-grid">
              {children.map(groupCard)}
              {unassignedCount > 0 && (
                <button
                  className="catalog-create-group"
                  onClick={() => setSubcategoryId('unassigned')}
                >
                  <Package size={23} />
                  <strong>Unassigned</strong>
                  <span>{unassignedCount} products to organize</span>
                </button>
              )}
              <button
                className="catalog-create-group"
                onClick={() => setGroupEditor({ parentSlug: category!.slug })}
              >
                <Plus size={23} />
                <strong>Add subcategory</strong>
                <span>Make a group for your products</span>
              </button>
            </div>
          ) : (
            <>
              <div className="table-toolbar">
                <SearchInput
                  value={query}
                  onChange={setQuery}
                  placeholder="Search name, brand or SKU…"
                />
                <ExportButton
                  onClick={() => {
                    const csv = (value: string | number) =>
                      `"${String(value).replaceAll('"', '""')}"`
                    downloadFile(
                      'brandmart-products.csv',
                      'Source,API data\nName,Brand,Category,Subcategory,Price INR,Stock\n' +
                        results
                          .map((p) =>
                            [
                              p.name,
                              p.brand,
                              label(p.category) || p.category,
                              label(p.subcategory) || 'Unassigned',
                              p.price,
                              p.stock,
                            ]
                              .map(csv)
                              .join(','),
                          )
                          .join('\n'),
                    )
                  }}
                />
              </div>
              {results.length ? (
                <div className="admin-table-wrap">
                  <table className="admin-table">
                    <thead>
                      <tr>
                        <th>PRODUCT</th>
                        <th>CATEGORY / SUBCATEGORY</th>
                        <th>PRICE</th>
                        <th>STOCK</th>
                        <th>STATUS</th>
                        <th>ACTIONS</th>
                      </tr>
                    </thead>
                    <tbody>
                      {results.map((p) => (
                        <tr key={p.id}>
                          <td>
                            <div className="table-product">
                              <ProductImage src={p.image} alt={p.name} />
                              <div>
                                <b>{p.name}</b>
                                <small>{p.id.toUpperCase()}</small>
                              </div>
                            </div>
                          </td>
                          <td>
                            {label(p.category) || p.category}
                            <small className="block text-muted-foreground mt-1">
                              {label(p.subcategory) || 'Unassigned'}
                            </small>
                          </td>
                          <td>{money(p.price)}</td>
                          <td>{p.stock}</td>
                          <td>
                            <Badge tone={p.active !== false && p.stock ? 'green' : 'neutral'}>
                              {p.active === false
                                ? 'Inactive'
                                : p.stock
                                  ? 'Available'
                                  : 'Out of stock'}
                            </Badge>
                          </td>
                          <td>
                            <div className="flex gap-2">
                              <Button
                                size="icon"
                                variant="ghost"
                                aria-label={`Edit ${p.name}`}
                                onClick={() => setEditor({ product: p })}
                              >
                                <Pencil />
                              </Button>
                              <Button asChild size="icon" variant="ghost">
                                <Link to={`/products/${p.id}`} aria-label={`Preview ${p.name}`}>
                                  <Eye />
                                </Link>
                              </Button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <EmptyState
                  title={query ? 'No matching products.' : 'Ready for your first product.'}
                  description={
                    query
                      ? 'Try another product name, brand or SKU.'
                      : `Add a product${subcategory ? ` to ${subcategory.name}` : ' to this category'} to get started.`
                  }
                  action={
                    !query ? (
                      <Button onClick={() => setEditor({})}>
                        <Plus /> Add product
                      </Button>
                    ) : (
                      <Button variant="outline" onClick={() => setQuery('')}>
                        Clear search
                      </Button>
                    )
                  }
                />
              )}
              <div className="table-footer">
                <span>{results.length} products · API data</span>
                <span>All results shown</span>
              </div>
            </>
          )}
          {category && !showProducts && (
            <Button
              className="mt-5"
              size="sm"
              variant="ghost"
              onClick={() => setSubcategoryId('all')}
            >
              View all products in {category.name} <ArrowRight />
            </Button>
          )}
        </Panel>
        {(category || allProducts) && (
          <Button
            variant="ghost"
            size="sm"
            className="mt-4"
            onClick={() => (subcategoryId && children.length ? setSubcategoryId('') : goHome())}
          >
            <ArrowLeft />{' '}
            {subcategoryId && children.length ? 'Back to subcategories' : 'Back to categories'}
          </Button>
        )}
      </RemoteState>
      <Dialog open={!!groupEditor} onOpenChange={(open) => !open && setGroupEditor(null)}>
        <DialogContent>
          <DialogTitle className="text-xl font-bold">
            {groupEditor?.group ? 'Rename' : 'Add'}{' '}
            {groupEditor?.parentSlug ? 'subcategory' : 'category'}
          </DialogTitle>
          <DialogDescription className="text-xs text-muted-foreground mt-2 mb-6">
            {groupEditor?.parentSlug
              ? `Inside ${label(groupEditor.parentSlug)}. Use any name that fits your range.`
              : 'Create a collection for your store. You can add subcategories next.'}{' '}
            Saved to the database.
          </DialogDescription>
          <form
            key={`${groupEditor?.group?.slug || 'new'}-${groupEditor?.parentSlug || 'root'}`}
            onSubmit={async (e) => {
              e.preventDefault()
              setSaving(true)
              try {
                const slug = await saveCategory({
                  slug: groupEditor?.group?.slug,
                  name: String(new FormData(e.currentTarget).get('name') || ''),
                  parentSlug: groupEditor?.parentSlug,
                })
                if (!groupEditor?.group) {
                  if (groupEditor?.parentSlug) {
                    selectCategory(groupEditor.parentSlug)
                    setSubcategoryId('')
                  } else selectCategory(slug)
                }
                setGroupEditor(null)
                toast.success('Catalog group saved')
              } catch (error) {
                toast.error(message(error))
              } finally {
                setSaving(false)
              }
            }}
          >
            <label className="field">
              <span>{groupEditor?.parentSlug ? 'Subcategory name' : 'Category name'}</span>
              <Input
                name="name"
                required
                maxLength={60}
                defaultValue={groupEditor?.group?.name}
                placeholder={groupEditor?.parentSlug ? 'e.g. Front load' : 'e.g. Washing machines'}
              />
            </label>
            <Button type="submit" disabled={saving} className="mt-6 w-full">
              <Check /> Save {groupEditor?.parentSlug ? 'subcategory' : 'category'}
            </Button>
          </form>
        </DialogContent>
      </Dialog>
      <Dialog open={!!deleting} onOpenChange={(open) => !open && setDeleting(null)}>
        <DialogContent>
          <DialogTitle className="text-xl font-bold">Delete {deleting?.name}?</DialogTitle>
          <DialogDescription className="text-xs text-muted-foreground mt-2 mb-6">
            Only empty groups can be deleted. Move their products and remove any subcategories
            first.
          </DialogDescription>
          <div className="flex gap-3">
            <Button variant="outline" onClick={() => setDeleting(null)}>
              Cancel
            </Button>
            <Button
              onClick={async () => {
                if (!deleting) return
                try {
                  await removeCategory(deleting.slug)
                  if (categoryId === deleting.slug) goHome()
                  if (subcategoryId === deleting.slug) setSubcategoryId('')
                  setDeleting(null)
                  toast.success('Empty group deleted')
                } catch (error) {
                  toast.error(message(error))
                }
              }}
            >
              <Trash2 /> Delete group
            </Button>
          </div>
        </DialogContent>
      </Dialog>
      <Dialog open={!!editor} onOpenChange={(open) => !open && setEditor(null)}>
        <DialogContent>
          <DialogTitle className="text-xl font-bold">
            {editor?.product ? 'Edit product' : 'Add product'}
          </DialogTitle>
          <DialogDescription className="text-xs text-muted-foreground mt-2 mb-6">
            Choose its category and subcategory. Product changes are saved to the catalog catalog.
          </DialogDescription>
          {editor && (
            <ProductForm
              product={editor.product}
              initialCategory={categoryId}
              initialSubcategory={subcategory?.slug}
              onSave={(product) => {
                setEditor(null)
                if (
                  categoryId &&
                  (product.category !== categoryId ||
                    (subcategoryId &&
                      subcategoryId !== 'all' &&
                      product.subcategory !== subcategoryId))
                ) {
                  selectCategory(product.category)
                  setSubcategoryId(product.subcategory || '')
                }
              }}
            />
          )}
        </DialogContent>
      </Dialog>
    </>
  )
}

function ProductForm({
  product,
  initialCategory,
  initialSubcategory,
  onSave,
}: {
  product?: Product
  initialCategory: string
  initialSubcategory?: string
  onSave: (product: Product) => void
}) {
  const { catalogCategories, updateProduct } = useStore()
  const [saving, setSaving] = useState(false)
  const roots = catalogCategories.filter((c) => !c.parentSlug)
  const [category, setCategory] = useState(
    product?.category || initialCategory || roots[0]?.slug || '',
  )
  const [subcategory, setSubcategory] = useState(product?.subcategory || initialSubcategory || '')
  const children = catalogCategories.filter((c) => c.parentSlug === category)
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault()
        if (saving) return
        const data = new FormData(e.currentTarget)
        const price = Number(data.get('price'))
        const originalPrice = price
        const stock = product?.stock || 0
        if (
          !Number.isFinite(price) ||
          price < 1 ||
          !Number.isFinite(originalPrice) ||
          originalPrice < price ||
          !Number.isInteger(stock) ||
          stock < 0
        ) {
          toast.error('Enter a valid selling price and stock quantity.')
          return
        }
        const name = String(data.get('name') || '').trim()
        const brand = String(data.get('brand') || '').trim()
        const specs = String(data.get('specs') || '').trim()
        const description = String(data.get('description') || '').trim()
        const color = String(data.get('color') || '').trim()
        if (!name || !brand || !specs || !description || !color) {
          toast.error('Complete all product details.')
          return
        }
        const next: Product = {
          ...product,
          id: product?.id || `custom-${crypto.randomUUID()}`,
          sku: String(data.get('sku') || '').trim(),
          variantName: String(data.get('variantName') || '').trim(),
          costMinor: String(Math.round(Number(data.get('cost')) * 100)),
          taxRateBps: Math.round(Number(data.get('tax')) * 100),
          active: data.get('active') === 'on',
          name,
          brand,
          category,
          subcategory: subcategory || undefined,
          price,
          originalPrice,
          stock,
          specs,
          color,
          description,
          image: String(data.get('image') || '').trim() || '/product-placeholder.svg',
          features: product?.features || [],
          rating: product?.rating || 0,
          reviews: product?.reviews || 0,
          tag: product?.tag,
          warranty: String(data.get('warranty') || '').trim() || 'Contact store for warranty',
        }
        setSaving(true)
        try {
          if (next.image !== '/product-placeholder.svg' && !next.image.startsWith('https://'))
            throw Error('Use a public HTTPS image URL.')
          await updateProduct(next)
          onSave(next)
          toast.success('Catalog updated')
        } catch (error) {
          toast.error(message(error))
        } finally {
          setSaving(false)
        }
      }}
    >
      <div className="form-grid">
        <label className="field full">
          <span>Product name</span>
          <Input name="name" required defaultValue={product?.name} maxLength={100} />
        </label>
        <label className="field">
          <span>Category</span>
          <select
            className="select"
            name="category"
            aria-label="Category"
            required
            value={category}
            onChange={(e) => {
              setCategory(e.target.value)
              setSubcategory('')
            }}
          >
            {roots.map((c) => (
              <option key={c.slug} value={c.slug}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Subcategory</span>
          <select
            className="select"
            name="subcategory"
            aria-label="Subcategory"
            required={children.length > 0}
            disabled={!children.length}
            value={subcategory}
            onChange={(e) => setSubcategory(e.target.value)}
          >
            <option value="">
              {children.length ? 'Choose a subcategory' : 'No subcategories yet'}
            </option>
            {children.map((c) => (
              <option key={c.slug} value={c.slug}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <label className="field full">
          <span>Brand</span>
          <Input name="brand" required defaultValue={product?.brand} maxLength={40} />
        </label>
        <label className="field">
          <span>Selling price (₹)</span>
          <Input
            name="price"
            type="number"
            required
            min="1"
            max="10000000"
            step="0.01"
            defaultValue={product?.price ?? 1000}
          />
        </label>
        <label className="field">
          <span>Unit cost (₹)</span>
          <Input
            name="cost"
            type="number"
            min="0"
            step="0.01"
            required
            defaultValue={Number(product?.costMinor || 0) / 100}
          />
        </label>
        <label className="field">
          <span>Tax rate (%)</span>
          <Input
            name="tax"
            type="number"
            min="0"
            max="100"
            step="0.01"
            required
            defaultValue={(product?.taxRateBps || 0) / 100}
          />
        </label>
        <label className="field">
          <span>SKU</span>
          <Input name="sku" required maxLength={100} defaultValue={product?.sku} />
        </label>
        <label className="field">
          <span>Variant name</span>
          <Input
            name="variantName"
            required
            maxLength={100}
            defaultValue={product?.variantName || 'Standard'}
          />
        </label>
        <label className="field full">
          <span>Image URL (optional, public HTTPS)</span>
          <Input
            name="image"
            type="url"
            defaultValue={product?.image.startsWith('https://') ? product.image : ''}
          />
        </label>
        <label className="field full">
          <span>Warranty details</span>
          <Input
            name="warranty"
            maxLength={200}
            defaultValue={product?.warranty || 'Contact store for warranty'}
          />
        </label>
        <label className="field full">
          <span>Active product</span>
          <input name="active" type="checkbox" defaultChecked={product?.active !== false} />
        </label>
        <p className="field full text-xs text-muted-foreground">
          Stock is managed separately through Inventory adjustments.
        </p>
        <label className="field">
          <span>Finish / colour</span>
          <Input name="color" required defaultValue={product?.color || 'Standard'} maxLength={40} />
        </label>
        <label className="field full">
          <span>Key specifications</span>
          <Input name="specs" required defaultValue={product?.specs} maxLength={150} />
        </label>
        <label className="field full">
          <span>Description</span>
          <textarea
            name="description"
            required
            defaultValue={product?.description}
            className="border border-border bg-white rounded-lg p-3 text-xs min-h-20"
            maxLength={1000}
          />
        </label>
      </div>
      <Button type="submit" disabled={saving} className="mt-6 w-full">
        <Check /> Save product
      </Button>
    </form>
  )
}
