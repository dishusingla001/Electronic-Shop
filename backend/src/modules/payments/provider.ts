import Stripe from 'stripe'
import { config } from '../../config.js'
import { AppError } from '../../lib/errors.js'
export function stripeClient() {
  if (!config.STRIPE_SECRET_KEY)
    throw new AppError(503, 'STRIPE_NOT_CONFIGURED', 'Stripe is not configured.')
  return new Stripe(config.STRIPE_SECRET_KEY, { timeout: 10000, maxNetworkRetries: 1 })
}
export function stripeEnabled() {
  return !!config.STRIPE_SECRET_KEY && !!config.STRIPE_WEBHOOK_SECRET
}
export function verifyStripeEvent(payload: Buffer, signature: string) {
  if (!stripeEnabled())
    throw new AppError(
      503,
      'STRIPE_NOT_CONFIGURED',
      'Stripe and its webhook secret must both be configured.',
    )
  try {
    return stripeClient().webhooks.constructEvent(payload, signature, config.STRIPE_WEBHOOK_SECRET!)
  } catch {
    throw new AppError(
      400,
      'INVALID_WEBHOOK_SIGNATURE',
      'The payment webhook signature is invalid.',
    )
  }
}
