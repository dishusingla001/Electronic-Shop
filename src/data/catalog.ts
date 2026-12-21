export interface Product {
  id: string
  productId?: string
  sku?: string
  variantName?: string
  active?: boolean
  costMinor?: string
  taxRateBps?: number
  currency?: string
  attributes?: Record<string, string>
  name: string
  brand: string
  category: string
  subcategory?: string
  price: number
  originalPrice: number
  rating: number
  reviews: number
  image: string
  tag?: string
  specs: string
  stock: number
  description: string
  features: string[]
  color: string
  warranty: string
}
