export interface User {
  id: string
  name: string
  email: string
  permissions: string[]
  roles: { role: { key: string } }[]
}
export interface ApiCategory {
  id: string
  name: string
  slug: string
  parentId: string | null
  active: boolean
}
export interface ApiVariant {
  id: string
  sku: string
  name: string
  priceMinor: string
  costMinor?: string
  currency: string
  taxRateBps: number
  active?: boolean
  available?: number
  attributes: { key: string; value: string }[]
}
export interface ApiProduct {
  id: string
  slug: string
  name: string
  description: string
  active?: boolean
  category: { id: string; name: string; slug: string }
  brand: { id: string; name: string }
  variants: ApiVariant[]
  media: { url: string; alt: string }[]
}
export interface OrderLine {
  id: string
  variantId: string
  productName: string
  variantName: string
  sku: string
  quantity: number
  unitPriceMinor: string
  totalMinor: string
}
export interface Order {
  id: string
  number: string
  createdAt: string
  status: string
  customerName: string
  totalMinor: string
  subtotalMinor: string
  taxMinor: string
  shippingMinor: string
  currency: string
  expiresAt: string
  items: OrderLine[]
  payments?: { id: string; status: string; provider: string }[]
  invoice?: { id: string; number: string }
}
export interface CartResponse {
  items: {
    variant: {
      id: string
      name: string
      sku: string
      priceMinor: string
      available: number
      product: { id: string; name: string; active: boolean; media: { url: string }[] }
    }
    quantity: number
    totalMinor: string
  }[]
  subtotalMinor: string
  taxMinor: string
  totalMinor: string
}
export interface Address {
  id: string
  name: string
  line1: string
  line2?: string
  city: string
  region: string
  postalCode: string
  country: string
  phone: string
}
export interface Location {
  id: string
  name: string
  active: boolean
  isDefault: boolean
}
export interface Balance {
  id: string
  variantId: string
  locationId: string
  onHand: number
  reserved: number
  available: number
  variant: { name: string; sku: string; product: { name: string } }
  location: Location
}
export interface Customer {
  id: string
  name: string
  email?: string
  phone?: string
  notes?: string
  marketingConsent: boolean
  createdAt: string
}
export interface Supplier {
  id: string
  name: string
  email: string
  phone?: string
  leadDays: number
  active: boolean
}
export interface Invoice {
  id: string
  number: string
  orderId: string
  totalMinor: string
  issuedAt: string
  customerName: string
}
export const minorMoney = (value: string | number, currency = 'INR') =>
  new Intl.NumberFormat('en-IN', { style: 'currency', currency }).format(Number(value) / 100)
