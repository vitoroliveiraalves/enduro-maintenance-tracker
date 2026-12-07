// Runs before the e2e server starts: fresh enduro_e2e database + the login test user.
import { rmSync } from 'node:fs'
import { createFreshDb, urlFor } from './test-db'

if (process.env.SMTP_CAPTURE_FILE) rmSync(process.env.SMTP_CAPTURE_FILE, { force: true })
process.env.DATABASE_URL = urlFor('enduro_e2e')
await createFreshDb('enduro_e2e')
const { auth } = await import('../../server/utils/auth')
await auth.api.signUpEmail({ body: { email: 'rider@example.com', password: 'enduro-pass-1', name: 'rider' } })
await auth.api.signUpEmail({ body: { email: 'admin@example.com', password: 'enduro-pass-1', name: 'admin' } })
process.exit(0)
