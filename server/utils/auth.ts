import { betterAuth } from 'better-auth'
import { eq } from 'drizzle-orm'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import { isLocale, pickLocale } from '../../shared/utils/locale'
import { db, schema } from '../db/client'
import { ipAddressOptions } from './auth-ip'
import { DEFAULT_CATEGORIES } from './categories-seed'
import { resetEmail, sendMail } from './mail'

const baseURL = process.env.BETTER_AUTH_URL ?? 'http://localhost:3010'

const authMax = Number(process.env.AUTH_RATE_LIMIT_MAX ?? 10)

export const auth = betterAuth({
  appName: 'Dirt Garage',
  secret: process.env.BETTER_AUTH_SECRET,
  baseURL,
  database: drizzleAdapter(db, {
    provider: 'pg',
    schema: {
      user: schema.user,
      session: schema.session,
      account: schema.account,
      verification: schema.verification,
      rateLimit: schema.rateLimit,
    },
  }),
  advanced: {
    database: { generateId: 'uuid' },
    ipAddress: ipAddressOptions(),
  },
  emailAndPassword: {
    enabled: true,
    disableSignUp: false,
    minPasswordLength: 8,
    autoSignIn: true,
    revokeSessionsOnPasswordReset: true,
    resetPasswordTokenExpiresIn: 3600,
    sendResetPassword: async ({ user, url }, request) => {
      const requested = request?.headers.get('x-locale')
      const locale = isLocale(requested) ? requested : pickLocale(request?.headers.get('accept-language'))
      await sendMail({
        ...resetEmail({ url, locale }),
        to: user.email,
      })
    },
  },
  // better-auth's built-in IP rate limiter; credential endpoints get a tighter window.
  rateLimit: {
    enabled: true,
    storage: 'database',
    customRules: {
      '/sign-in/email': { window: 60, max: authMax },
      '/sign-up/email': { window: 60, max: authMax },
      '/request-password-reset': { window: 300, max: authMax },
      '/reset-password': { window: 60, max: authMax },
      '/get-session': { window: 60, max: Math.max(authMax, 600) },
    },
  },
  databaseHooks: {
    user: {
      create: {
        after: async (user) => {
          await db
            .insert(schema.categories)
            .values(DEFAULT_CATEGORIES.map((c) => ({ ...c, userId: user.id })))
        },
      },
    },
    session: {
      create: {
        after: async (session) => {
          await db.update(schema.user).set({ lastLoginAt: new Date() }).where(eq(schema.user.id, session.userId))
        },
      },
    },
  },
})
