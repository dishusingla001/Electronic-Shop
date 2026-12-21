import { describe, it, expect } from 'vitest'
import request from 'supertest'
import { app, register, paidOrderFixture } from '../helpers.js'
describe('verified-purchase reviews', () => {
  it('requires delivery and purchase, prevents duplicate reviews, and protects ownership/moderation', async () => {
    const f = await paidOrderFixture()
    const input = {
      rating: 5,
      title: 'Thoughtful technology',
      body: 'An example review for a delivered purchase.',
    }
    const post = () =>
      request(app)
        .post(`/api/v1/products/${f.product.id}/reviews`)
        .auth(f.customer.token, { type: 'bearer' })
        .send(input)
    expect((await post()).status).toBe(403)
    for (const status of ['PROCESSING', 'SHIPPED', 'DELIVERED'])
      expect(
        (
          await request(app)
            .patch(`/api/v1/orders/${f.order.id}/status`)
            .auth(f.sales.token, { type: 'bearer' })
            .send({ status })
        ).status,
      ).toBe(200)
    const created = await post()
    expect(created.status).toBe(201)
    expect((await post()).status).toBe(409)
    const other = await register()
    expect(
      (
        await request(app)
          .patch(`/api/v1/reviews/${created.body.data.id}`)
          .auth(other.token, { type: 'bearer' })
          .send({ rating: 1 })
      ).status,
    ).toBe(404)
    expect(
      (
        await request(app)
          .patch(`/api/v1/reviews/${created.body.data.id}`)
          .auth(f.customer.token, { type: 'bearer' })
          .send({ status: 'PUBLISHED' })
      ).status,
    ).toBe(422)
    const support = await register('SUPPORT')
    expect(
      (
        await request(app)
          .patch(`/api/v1/reviews/${created.body.data.id}/moderation`)
          .auth(support.token, { type: 'bearer' })
          .send({ status: 'HIDDEN', reason: 'Example moderation action' })
      ).status,
    ).toBe(200)
    const publicList = await request(app).get(`/api/v1/products/${f.product.id}/reviews`)
    expect(publicList.body.meta.total).toBe(0)
    expect(JSON.stringify(publicList.body)).not.toContain(f.customer.user.email)
  })
})
