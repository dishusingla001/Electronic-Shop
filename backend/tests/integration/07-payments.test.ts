import { describe, it, expect } from 'vitest'
import request from 'supertest'
import Stripe from 'stripe'
import { app, db, register, checkoutFixture } from '../helpers.js'
import { config } from '../../src/config.js'
describe('payments, invoices, refunds and signed webhooks', () => {
  it('does not settle or acknowledge a signed event with an insufficient actual captured amount', async () => {
    const previous = { key: config.STRIPE_SECRET_KEY, secret: config.STRIPE_WEBHOOK_SECRET }
    config.STRIPE_SECRET_KEY = process.env.TEST_STRIPE_API_KEY
    config.STRIPE_WEBHOOK_SECRET = process.env.TEST_STRIPE_WEBHOOK_SECRET
    try {
      const f = await checkoutFixture(1, 2)
      const payment = await db.payment.create({
        data: {
          orderId: f.order.id,
          provider: 'STRIPE',
          amountMinor: BigInt(f.order.totalMinor),
          currency: 'INR',
          providerReference: `pi_${crypto.randomUUID()}`,
        },
      })
      const sdk = new Stripe(config.STRIPE_SECRET_KEY!)
      const eventId = `evt_${crypto.randomUUID()}`
      const payload = JSON.stringify({
        id: eventId,
        object: 'event',
        type: 'payment_intent.succeeded',
        data: {
          object: {
            id: payment.providerReference,
            status: 'succeeded',
            amount: Number(payment.amountMinor),
            amount_received: Number(payment.amountMinor) - 1,
            currency: 'inr',
            metadata: { brandmartPaymentId: payment.id },
          },
        },
      })
      const signature = sdk.webhooks.generateTestHeaderString({
        payload,
        secret: config.STRIPE_WEBHOOK_SECRET!,
      })
      expect(
        (
          await request(app)
            .post('/api/v1/webhooks/stripe')
            .set('Content-Type', 'application/json')
            .set('Stripe-Signature', signature)
            .send(payload)
        ).status,
      ).toBe(409)
      expect((await db.payment.findUniqueOrThrow({ where: { id: payment.id } })).status).toBe(
        'PENDING',
      )
      expect(await db.invoice.count({ where: { orderId: f.order.id } })).toBe(0)
      expect(await db.webhookEvent.count({ where: { eventId } })).toBe(0)
      expect(
        (await db.inventoryBalance.findUniqueOrThrow({ where: { id: f.balance.id } })).onHand,
      ).toBe(2)
    } finally {
      config.STRIPE_SECRET_KEY = previous.key
      config.STRIPE_WEBHOOK_SECRET = previous.secret
    }
  })
  it('prevents customer captures, settles stock once and issues one immutable invoice', async () => {
    const f = await checkoutFixture(2, 5)
    const intent = await request(app)
      .post('/api/v1/payments/intents')
      .auth(f.customer.token, { type: 'bearer' })
      .set('Idempotency-Key', crypto.randomUUID())
      .send({ orderId: f.order.id, provider: 'MANUAL' })
    expect(intent.status).toBe(201)
    const id = intent.body.data.payment.id
    expect(
      (
        await request(app)
          .post(`/api/v1/payments/${id}/confirm`)
          .auth(f.customer.token, { type: 'bearer' })
          .send({ reference: 'Cash receipt' })
      ).status,
    ).toBe(403)
    const sales = await register('SALES')
    for (let i = 0; i < 2; i++)
      expect(
        (
          await request(app)
            .post(`/api/v1/payments/${id}/confirm`)
            .auth(sales.token, { type: 'bearer' })
            .send({ reference: `receipt-${id}` })
        ).status,
      ).toBe(200)
    const balance = await db.inventoryBalance.findUniqueOrThrow({ where: { id: f.balance.id } })
    expect(balance.onHand).toBe(3)
    expect(balance.reserved).toBe(0)
    expect(await db.stockMovement.count({ where: { referenceId: f.order.id, kind: 'SALE' } })).toBe(
      1,
    )
    expect(await db.invoice.count({ where: { orderId: f.order.id } })).toBe(1)
    const invoice = await db.invoice.findUniqueOrThrow({ where: { orderId: f.order.id } })
    await expect(
      db.invoice.update({ where: { id: invoice.id }, data: { totalMinor: 1n } }),
    ).rejects.toThrow()
    expect(
      (
        await request(app)
          .get(`/api/v1/invoices/${invoice.id}`)
          .auth(f.customer.token, { type: 'bearer' })
      ).status,
    ).toBe(200)
    const other = await register()
    expect(
      (
        await request(app)
          .get(`/api/v1/invoices/${invoice.id}`)
          .auth(other.token, { type: 'bearer' })
      ).status,
    ).toBe(404)
  })
  it('serializes competing refunds, creates credit notes and never restocks automatically', async () => {
    const f = await checkoutFixture(1, 4)
    const sales = await register('SALES')
    const intent = await request(app)
      .post('/api/v1/payments/intents')
      .auth(f.customer.token, { type: 'bearer' })
      .set('Idempotency-Key', crypto.randomUUID())
      .send({ orderId: f.order.id, provider: 'MANUAL' })
    const id = intent.body.data.payment.id
    await request(app)
      .post(`/api/v1/payments/${id}/confirm`)
      .auth(sales.token, { type: 'bearer' })
      .send({ reference: `cash-${id}` })
    const refund = () =>
      request(app)
        .post(`/api/v1/payments/${id}/refunds`)
        .auth(sales.token, { type: 'bearer' })
        .set('Idempotency-Key', crypto.randomUUID())
        .send({ amountMinor: 8000, reason: 'Approved partial refund' })
    const results = await Promise.all([refund(), refund()])
    expect(results.map((r) => r.status).sort()).toEqual([201, 409])
    expect(await db.creditNote.count({ where: { refund: { paymentId: id } } })).toBe(1)
    expect(
      (await db.inventoryBalance.findUniqueOrThrow({ where: { id: f.balance.id } })).onHand,
    ).toBe(3)
    expect((await db.payment.findUniqueOrThrow({ where: { id } })).status).toBe(
      'PARTIALLY_REFUNDED',
    )
  })
  it('fails closed without Stripe configuration and does not allow unsigned success events', async () => {
    const f = await checkoutFixture()
    expect(
      (
        await request(app)
          .post('/api/v1/payments/intents')
          .auth(f.customer.token, { type: 'bearer' })
          .set('Idempotency-Key', crypto.randomUUID())
          .send({ orderId: f.order.id, provider: 'STRIPE' })
      ).status,
    ).toBe(503)
    expect(
      (
        await request(app)
          .post('/api/v1/webhooks/stripe')
          .set('Content-Type', 'application/json')
          .send('{"type":"payment_intent.succeeded"}')
      ).status,
    ).toBe(503)
  })
  it('verifies signed captures, deduplicates delivery and tracks late captures without selling stock', async () => {
    const previous = { key: config.STRIPE_SECRET_KEY, secret: config.STRIPE_WEBHOOK_SECRET }
    config.STRIPE_SECRET_KEY = process.env.TEST_STRIPE_API_KEY
    config.STRIPE_WEBHOOK_SECRET = process.env.TEST_STRIPE_WEBHOOK_SECRET
    try {
      const f = await checkoutFixture(1, 3)
      const payment = await db.payment.create({
        data: {
          orderId: f.order.id,
          provider: 'STRIPE',
          amountMinor: BigInt(f.order.totalMinor),
          currency: 'INR',
          providerReference: `pi_${crypto.randomUUID()}`,
        },
      })
      const sdk = new Stripe(config.STRIPE_SECRET_KEY!)
      const event = {
        id: `evt_${crypto.randomUUID()}`,
        object: 'event',
        type: 'payment_intent.succeeded',
        data: {
          object: {
            id: payment.providerReference,
            amount: Number(payment.amountMinor),
            amount_received: Number(payment.amountMinor),
            status: 'succeeded',
            currency: 'inr',
            metadata: { brandmartPaymentId: payment.id },
          },
        },
      }
      const payload = JSON.stringify(event)
      const signature = sdk.webhooks.generateTestHeaderString({
        payload,
        secret: config.STRIPE_WEBHOOK_SECRET!,
      })
      const deliver = () =>
        request(app)
          .post('/api/v1/webhooks/stripe')
          .set('Content-Type', 'application/json')
          .set('Stripe-Signature', signature)
          .send(payload)
      expect((await deliver()).status).toBe(200)
      expect((await deliver()).body.data.duplicate).toBe(true)
      expect(await db.invoice.count({ where: { orderId: f.order.id } })).toBe(1)
      const late = await checkoutFixture(1, 2)
      await request(app)
        .post(`/api/v1/orders/${late.order.id}/cancel`)
        .auth(late.customer.token, { type: 'bearer' })
      const latePayment = await db.payment.create({
        data: {
          orderId: late.order.id,
          provider: 'STRIPE',
          amountMinor: BigInt(late.order.totalMinor),
          currency: 'INR',
        },
      })
      const latePayload = JSON.stringify({
        ...event,
        id: `evt_${crypto.randomUUID()}`,
        data: {
          object: {
            id: `pi_${crypto.randomUUID()}`,
            amount: Number(latePayment.amountMinor),
            amount_received: Number(latePayment.amountMinor),
            status: 'succeeded',
            currency: 'inr',
            metadata: { brandmartPaymentId: latePayment.id },
          },
        },
      })
      expect(
        (
          await request(app)
            .post('/api/v1/webhooks/stripe')
            .set('Content-Type', 'application/json')
            .set(
              'Stripe-Signature',
              sdk.webhooks.generateTestHeaderString({
                payload: latePayload,
                secret: config.STRIPE_WEBHOOK_SECRET!,
              }),
            )
            .send(latePayload)
        ).status,
      ).toBe(200)
      expect((await db.order.findUniqueOrThrow({ where: { id: late.order.id } })).status).toBe(
        'PAYMENT_REVIEW',
      )
      expect(
        (await db.inventoryBalance.findUniqueOrThrow({ where: { id: late.balance.id } })).onHand,
      ).toBe(2)
      expect(
        await db.alert.count({ where: { entityKey: late.order.id, type: 'PAYMENT_REVIEW' } }),
      ).toBe(1)
      expect(
        (
          await request(app)
            .post('/api/v1/webhooks/stripe')
            .set('Content-Type', 'application/json')
            .set('Stripe-Signature', 'invalid')
            .send(payload)
        ).status,
      ).toBe(400)
    } finally {
      config.STRIPE_SECRET_KEY = previous.key
      config.STRIPE_WEBHOOK_SECRET = previous.secret
    }
  })
})
