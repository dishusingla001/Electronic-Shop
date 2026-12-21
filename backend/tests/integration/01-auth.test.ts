import { describe, it, expect } from 'vitest'
import request from 'supertest'
import { app, db, register, testPassword } from '../helpers.js'
describe('authentication and foundation', () => {
  it('serves readiness, structured errors and valid OpenAPI', async () => {
    expect((await request(app).get('/health/ready')).status).toBe(200)
    const missing = await request(app).get('/api/v1/missing')
    expect(missing.status).toBe(404)
    expect(missing.body.error.requestId).toBeTruthy()
    const docs = await request(app).get('/api/openapi.json')
    expect(docs.body.openapi).toBe('3.0.3')
    expect(docs.body.paths['/api/v1/auth/register']).toBeTruthy()
  })
  it('rejects mass-assigned roles and weak passwords', async () => {
    const bad = await request(app)
      .post('/api/v1/auth/register')
      .send({ email: 'test@example.com', password: 'weak', name: 'Test', roles: ['OWNER'] })
    expect(bad.status).toBe(422)
    expect(await db.user.findUnique({ where: { email: 'test@example.com' } })).toBeNull()
  })
  it('hashes passwords, sets HttpOnly refresh cookies, and protects private routes', async () => {
    const account = await register()
    const stored = await db.user.findUniqueOrThrow({ where: { id: account.user.id } })
    expect(stored.passwordHash).toMatch(/^\$argon2id\$/)
    expect(stored.passwordHash).not.toContain(account.password)
    expect((await request(app).get('/api/v1/auth/me')).status).toBe(401)
    const me = await request(app).get('/api/v1/auth/me').auth(account.token, { type: 'bearer' })
    expect(me.status).toBe(200)
    expect(me.body.data.roles).toEqual([{ role: { key: 'CUSTOMER' } }])
    expect(JSON.stringify(me.body)).not.toContain('passwordHash')
  })
  it('authenticates valid credentials and returns generic errors', async () => {
    const a = await register()
    const login = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: a.user.email, password: a.password })
    expect(login.status).toBe(200)
    expect(login.headers['set-cookie'][0]).toContain('HttpOnly')
    expect(login.headers['set-cookie'][0]).toContain('SameSite=Strict')
    expect(
      (
        await request(app)
          .post('/api/v1/auth/login')
          .send({ email: a.user.email, password: testPassword() })
      ).body.error.code,
    ).toBe('INVALID_CREDENTIALS')
  })
  it('rotates refresh tokens and revokes the session on replay', async () => {
    const a = await register()
    const missingOrigin = await request(app).post('/api/v1/auth/refresh').set('Cookie', a.cookie)
    expect(missingOrigin.status).toBe(403)
    const refresh = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Origin', 'http://localhost:5173')
      .set('Cookie', a.cookie)
    expect(refresh.status).toBe(200)
    expect(refresh.headers['set-cookie'][0]).not.toContain(a.cookie)
    const replay = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Origin', 'http://localhost:5173')
      .set('Cookie', a.cookie)
    expect(replay.status).toBe(401)
    expect(replay.body.error.code).toBe('REFRESH_REPLAY')
    expect(
      (
        await request(app)
          .get('/api/v1/auth/me')
          .auth(refresh.body.data.accessToken, { type: 'bearer' })
      ).status,
    ).toBe(401)
    expect(
      await db.auditLog.count({ where: { actorId: a.user.id, action: 'auth.refresh_replay' } }),
    ).toBe(1)
  })
  it('logout revokes access immediately and password changes revoke every session', async () => {
    const a = await register()
    expect(
      (
        await request(app)
          .post('/api/v1/auth/logout')
          .set('Origin', 'http://localhost:5173')
          .set('Cookie', a.cookie)
      ).status,
    ).toBe(204)
    expect(
      (await request(app).get('/api/v1/auth/me').auth(a.token, { type: 'bearer' })).status,
    ).toBe(401)
    const b = await register()
    expect(
      (
        await request(app)
          .post('/api/v1/auth/change-password')
          .auth(b.token, { type: 'bearer' })
          .send({ currentPassword: b.password, newPassword: testPassword() })
      ).status,
    ).toBe(204)
    expect(
      (await request(app).get('/api/v1/auth/me').auth(b.token, { type: 'bearer' })).status,
    ).toBe(401)
  })
  it('rejects tampered access tokens and disallowed origins', async () => {
    const a = await register()
    expect(
      (
        await request(app)
          .get('/api/v1/auth/me')
          .auth(a.token.slice(0, -8) + 'invalid', { type: 'bearer' })
      ).status,
    ).toBe(401)
    expect(
      (await request(app).get('/health/live').set('Origin', 'https://untrusted.example')).status,
    ).toBe(403)
  })
})
