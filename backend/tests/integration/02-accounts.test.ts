import { describe, it, expect } from 'vitest'
import request from 'supertest'
import { app, db, register } from '../helpers.js'
describe('users, RBAC, customers and addresses', () => {
  it('protects staff lists and excludes password hashes from results', async () => {
    const customer = await register()
    expect(
      (await request(app).get('/api/v1/users').auth(customer.token, { type: 'bearer' })).status,
    ).toBe(403)
    const admin = await register('ADMIN')
    const list = await request(app)
      .get('/api/v1/users?limit=1&page=1')
      .auth(admin.token, { type: 'bearer' })
    expect(list.status).toBe(200)
    expect(list.body.data).toHaveLength(1)
    expect(list.body.meta.total).toBeGreaterThan(0)
    expect(JSON.stringify(list.body)).not.toContain('passwordHash')
    expect(
      (await request(app).get('/api/v1/users?limit=999').auth(admin.token, { type: 'bearer' }))
        .status,
    ).toBe(422)
  })
  it('only owners can grant roles and the last owner cannot remove their grant', async () => {
    const admin = await register('ADMIN')
    const customer = await register()
    expect(
      (
        await request(app)
          .put(`/api/v1/users/${customer.user.id}/roles`)
          .auth(admin.token, { type: 'bearer' })
          .send({ roles: ['OWNER'] })
      ).status,
    ).toBe(403)
    const owner = await register('OWNER')
    const denied = await request(app)
      .put(`/api/v1/users/${owner.user.id}/roles`)
      .auth(owner.token, { type: 'bearer' })
      .send({ roles: ['CUSTOMER'] })
    expect(denied.status).toBe(409)
    const granted = await request(app)
      .put(`/api/v1/users/${customer.user.id}/roles`)
      .auth(owner.token, { type: 'bearer' })
      .send({ roles: ['CUSTOMER', 'ANALYST'] })
    expect(granted.status).toBe(200)
    const me = await request(app).get('/api/v1/auth/me').auth(customer.token, { type: 'bearer' })
    expect(me.body.data.permissions).toContain('market:read')
  })
  it('disabling a user revokes access immediately', async () => {
    const admin = await register('ADMIN')
    const customer = await register()
    const result = await request(app)
      .patch(`/api/v1/users/${customer.user.id}`)
      .auth(admin.token, { type: 'bearer' })
      .send({ status: 'DISABLED' })
    expect(result.status).toBe(200)
    expect(
      (await request(app).get('/api/v1/auth/me').auth(customer.token, { type: 'bearer' })).status,
    ).toBe(401)
  })
  it('enforces address ownership and prevents changing a customer owner', async () => {
    const a = await register(),
      b = await register()
    const address = await request(app)
      .post('/api/v1/addresses')
      .auth(a.token, { type: 'bearer' })
      .send({
        name: 'Example',
        line1: '123 Test Lane',
        city: 'Bengaluru',
        region: 'KA',
        postalCode: '560001',
        country: 'IN',
        phone: '9876543210',
      })
    expect(address.status).toBe(201)
    const id = address.body.data.id
    expect(
      (await request(app).get('/api/v1/addresses').auth(b.token, { type: 'bearer' })).body.data,
    ).toEqual([])
    expect(
      (
        await request(app)
          .patch(`/api/v1/addresses/${id}`)
          .auth(b.token, { type: 'bearer' })
          .send({ city: 'Mumbai' })
      ).status,
    ).toBe(404)
    expect(
      (
        await request(app)
          .patch(`/api/v1/addresses/${id}`)
          .auth(a.token, { type: 'bearer' })
          .send({ customerId: b.user.id })
      ).status,
    ).toBe(422)
    expect(
      (await request(app).delete(`/api/v1/addresses/${id}`).auth(a.token, { type: 'bearer' }))
        .status,
    ).toBe(204)
  })
  it('keeps internal customer notes private and creates transaction-bound immutable audit records', async () => {
    const a = await register()
    const admin = await register('ADMIN')
    const customer = await db.customer.findUniqueOrThrow({ where: { userId: a.user.id } })
    expect(
      (
        await request(app)
          .patch(`/api/v1/customers/${customer.id}`)
          .auth(admin.token, { type: 'bearer' })
          .send({ notes: 'Internal support note' })
      ).status,
    ).toBe(200)
    const own = await request(app).get('/api/v1/customers/me').auth(a.token, { type: 'bearer' })
    expect(own.body.data.notes).toBeUndefined()
    const logs = await request(app)
      .get(`/api/v1/audit-logs?entityType=Customer`)
      .auth(admin.token, { type: 'bearer' })
    expect(logs.body.data.some((l: { entityId: string }) => l.entityId === customer.id)).toBe(true)
    const log = await db.auditLog.findFirstOrThrow({ where: { entityId: customer.id } })
    await expect(
      db.auditLog.update({ where: { id: log.id }, data: { action: 'tampered' } }),
    ).rejects.toThrow()
  })
})
