import { randomBytes, randomUUID, createHash } from 'node:crypto'
import { SignJWT, jwtVerify } from 'jose'
import { hash, verify, Algorithm } from '@node-rs/argon2'
import type { RequestHandler } from 'express'
import { config } from '../../config.js'
import { db } from '../../lib/db.js'
import { AppError } from '../../lib/errors.js'
const secret = new TextEncoder().encode(config.ACCESS_TOKEN_SECRET)
export const passwordHash = (password: string) =>
  hash(password, { algorithm: Algorithm.Argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 })
export const passwordMatches = (hashValue: string, password: string) => verify(hashValue, password)
export function newRefresh() {
  const raw = randomBytes(48).toString('base64url')
  return { raw, hash: hashRefresh(raw) }
}
export function hashRefresh(raw: string) {
  return createHash('sha256').update(raw).digest('hex')
}
export function accessToken(userId: string, sessionId: string) {
  return new SignJWT({ kind: 'access', sid: sessionId })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject(userId)
    .setIssuer(config.ACCESS_TOKEN_ISSUER)
    .setAudience(config.ACCESS_TOKEN_AUDIENCE)
    .setJti(randomUUID())
    .setIssuedAt()
    .setExpirationTime(`${config.ACCESS_TOKEN_TTL_SECONDS}s`)
    .sign(secret)
}
export async function verifyAccess(token: string) {
  try {
    const { payload } = await jwtVerify(token, secret, {
      algorithms: ['HS256'],
      issuer: config.ACCESS_TOKEN_ISSUER,
      audience: config.ACCESS_TOKEN_AUDIENCE,
      typ: 'JWT',
      requiredClaims: ['exp', 'iat', 'jti', 'sub'],
    })
    if (payload.kind !== 'access' || typeof payload.sid !== 'string' || !payload.sub)
      throw Error('Invalid claims')
    return { userId: payload.sub, sessionId: payload.sid }
  } catch {
    throw new AppError(401, 'INVALID_ACCESS_TOKEN', 'The access token is invalid or expired.')
  }
}
export const authenticate: RequestHandler = async (req, _res, next) => {
  const match = req.get('Authorization')?.match(/^Bearer ([A-Za-z0-9._-]{1,8000})$/)
  if (!match) throw new AppError(401, 'UNAUTHENTICATED', 'A Bearer access token is required.')
  const claims = await verifyAccess(match[1])
  const session = await db.session.findUnique({
    where: { id: claims.sessionId },
    include: {
      user: {
        include: {
          roles: {
            include: { role: { include: { permissions: { include: { permission: true } } } } },
          },
        },
      },
    },
  })
  if (
    !session ||
    session.userId !== claims.userId ||
    session.revokedAt ||
    session.expiresAt <= new Date() ||
    session.user.status !== 'ACTIVE'
  )
    throw new AppError(401, 'SESSION_REVOKED', 'The session is no longer active.')
  req.actor = {
    id: session.userId,
    sessionId: session.id,
    roles: session.user.roles.map((r) => r.role.key),
    permissions: new Set(
      session.user.roles.flatMap((r) => r.role.permissions.map((p) => p.permission.code)),
    ),
  }
  next()
}
export function requirePermission(permission: string): RequestHandler {
  return (req, _res, next) => {
    if (!req.actor?.permissions.has(permission))
      throw new AppError(403, 'FORBIDDEN', 'You do not have permission for this action.')
    next()
  }
}
export const cookieName =
  config.NODE_ENV === 'production' ? '__Secure-brandmart.refresh' : 'brandmart.refresh'
export const cookieOptions = {
  httpOnly: true,
  secure: config.NODE_ENV === 'production',
  sameSite: 'strict' as const,
  path: '/api/v1/auth',
  maxAge: config.REFRESH_TOKEN_TTL_DAYS * 86400000,
}
export const cookieOrigin: RequestHandler = (req, _res, next) => {
  if (!config.origins.includes(req.get('Origin') || ''))
    throw new AppError(
      403,
      'ORIGIN_REJECTED',
      'An allowed Origin header is required for cookie authentication.',
    )
  next()
}
