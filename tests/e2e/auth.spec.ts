import { existsSync, readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'
import { E2E_USER, loginAs, signUpFresh, sql } from './helpers/login'

const MAIL_CAPTURE_FILE = '.output-e2e/mail-capture.ndjson'

type CapturedMail = { from: string; to: string; subject: string; text: string; at: string }

function readCapturedEmails(): CapturedMail[] {
  if (!existsSync(MAIL_CAPTURE_FILE)) return []
  return readFileSync(MAIL_CAPTURE_FILE, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as CapturedMail)
}

async function pollCapturedMail(to: string): Promise<CapturedMail> {
  const deadline = Date.now() + 15_000
  while (Date.now() < deadline) {
    const match = [...readCapturedEmails()].reverse().find((m) => m.to === to)
    if (match) return match
    await new Promise((r) => setTimeout(r, 200))
  }
  throw new Error(`No captured reset email arrived for ${to}`)
}

const uniq = () => `rider-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`

test('unauthenticated / redirects to /login', async ({ page }) => {
  await page.goto('/')
  await expect(page).toHaveURL(/\/login$/)
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible()
})

test('register lands on an empty garage with default categories; duplicate email is refused', async ({ page, context }) => {
  const email = uniq()
  await page.goto('/login')
  await page.getByRole('link', { name: 'Create an account' }).click()
  await expect(page).toHaveURL(/\/register$/)
  await expect(page.getByText('Your bikes, costs and invoice photos are stored on our server.')).toBeVisible()
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password (min. 8 characters)').fill('longenough1')
  await page.getByLabel('Confirm password').fill('longenough1')
  await page.getByRole('button', { name: 'Create account' }).click()
  await page.waitForURL('/')
  await expect(page.getByTestId('empty-garage')).toBeVisible()

  const db = sql()
  const rows = await db`select c.name from categories c join "user" u on u.id = c.user_id where u.email = ${email} order by c.name`
  await db.end()
  expect(rows.map((r) => r.name).sort()).toEqual(
    ['Maintenance', 'Parts', 'Tyres & mousse', 'Fuel', 'Oil & fluids', 'Race entries', 'Insurance / IUC / inspection', 'Upgrades', 'Gear', 'Labour', 'Other'].sort(),
  )

  await context.clearCookies()
  await page.goto('/register')
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password (min. 8 characters)').fill('longenough1')
  await page.getByLabel('Confirm password').fill('longenough1')
  await page.getByRole('button', { name: 'Create account' }).click()
  await expect(page.getByText('An account with this email already exists')).toBeVisible()
})

test('password shorter than 8 characters is rejected', async ({ page, request }) => {
  await page.goto('/register')
  await page.getByLabel('Email').fill(uniq())
  await page.getByLabel('Password (min. 8 characters)').fill('short')
  await page.getByLabel('Confirm password').fill('short')
  await page.getByRole('button', { name: 'Create account' }).click()
  await expect(page.getByText('Password must be at least 8 characters')).toBeVisible()
  await expect(page).toHaveURL(/\/register$/)

  // and the server enforces it too
  const res = await request.post('/api/auth/sign-up/email', {
    data: { email: uniq(), password: 'short', name: 'x' },
  })
  expect(res.status()).toBe(400)
})

test('wrong password shows the error', async ({ page }) => {
  await page.goto('/login')
  await page.getByLabel('Email').fill(E2E_USER.email)
  await page.getByLabel('Password').fill('not-the-password')
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByText('Wrong email or password')).toBeVisible()
})

test('correct login reaches the garage', async ({ page }) => {
  // A rider of its own: parallel specs add bikes to the shared rider@example.com.
  const fresh = await signUpFresh(page)
  await page.context().clearCookies()
  await loginAs(page, fresh)
  await expect(page.getByTestId('empty-garage')).toBeVisible()
})

test("user A cannot GET user B's bike", async ({ page }) => {
  const db = sql()
  const [b] = await db`insert into "user" (name, email) values ('b', ${uniq()}) returning id`
  const [bike] = await db`insert into bikes (user_id, name, make, model, year, stroke) values (${b!.id}, 'B bike', 'KTM', '300', 2022, '2T') returning id`
  await db.end()

  const anon = await page.request.get(`/api/bikes/${bike!.id}`)
  expect(anon.status()).toBe(401)

  await loginAs(page)
  const res = await page.request.get(`/api/bikes/${bike!.id}`)
  expect(res.status()).toBe(404)
})

test('forgot password sends reset email, resets password, and invalidates reused link', async ({ page }) => {
  const fresh = await signUpFresh(page)
  await page.context().clearCookies()

  await page.goto('/login')
  await page.getByTestId('forgot-link').click()
  await expect(page).toHaveURL(/\/forgot-password$/)

  await page.getByLabel('Email').fill(fresh.email)
  await page.getByRole('button', { name: 'Send reset link' }).click()
  await expect(page.getByTestId('forgot-sent')).toBeVisible()
  await expect(page.getByTestId('forgot-sent')).toContainText(fresh.email)

  const mail = await pollCapturedMail(fresh.email)
  expect(mail.subject).toBe('Reset your Dirt Garage password')
  const resetLink = mail.text.match(/https?:\/\/\S*\/api\/auth\/reset-password\/\S+/)?.[0]
  expect(resetLink).toBeTruthy()

  await page.goto(resetLink!)
  await expect(page).toHaveURL(/\/reset-password\?token=/)

  // Validation before submitting
  await page.getByLabel('New password (min. 8 characters)').fill('short')
  await page.getByLabel('Confirm new password').fill('short')
  await page.getByRole('button', { name: 'Save new password' }).click()
  await expect(page.getByText('Password must be at least 8 characters')).toBeVisible()

  await page.getByLabel('New password (min. 8 characters)').fill('newpassword1')
  await page.getByLabel('Confirm new password').fill('mismatch1')
  await page.getByRole('button', { name: 'Save new password' }).click()
  await expect(page.getByText('Passwords do not match')).toBeVisible()

  await page.getByLabel('New password (min. 8 characters)').fill('newpassword1')
  await page.getByLabel('Confirm new password').fill('newpassword1')
  await page.getByRole('button', { name: 'Save new password' }).click()

  await expect(page).toHaveURL(/\/login\?reset=1$/)
  await expect(page.getByTestId('reset-notice')).toBeVisible()

  // Old password is rejected
  await page.getByLabel('Email').fill(fresh.email)
  await page.getByLabel('Password').fill(fresh.password)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByText('Wrong email or password')).toBeVisible()

  // New password signs in cleanly
  await page.getByLabel('Password').fill('newpassword1')
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page).toHaveURL(/\/$/)
  await expect(page.getByTestId('empty-garage')).toBeVisible()

  // Reusing the reset link shows the invalid-link screen
  await page.goto(resetLink!)
  await expect(page.getByTestId('reset-invalid')).toBeVisible()
  await page.getByTestId('request-new-link').click()
  await expect(page).toHaveURL(/\/forgot-password$/)
})

test('forgot password is enumeration-safe for unknown emails', async ({ page }) => {
  const unknown = uniq()
  await page.goto('/forgot-password')
  await page.getByLabel('Email').fill(unknown)
  await page.getByRole('button', { name: 'Send reset link' }).click()
  await expect(page.getByTestId('forgot-sent')).toBeVisible()
  await page.waitForTimeout(300)
  expect(readCapturedEmails().some((m) => m.to === unknown)).toBe(false)
})

test('forgot password sends PT-PT email when phone locale is Portuguese', async ({ browser }) => {
  const ctx = await browser.newContext({ locale: 'pt-PT' })
  const page = await ctx.newPage()
  const fresh = await signUpFresh(page)
  await ctx.clearCookies()

  await page.goto('/forgot-password')
  await page.getByLabel('E-mail').fill(fresh.email)
  await page.getByRole('button', { name: 'Enviar link de recuperação' }).click()
  await expect(page.getByTestId('forgot-sent')).toBeVisible()

  const mail = await pollCapturedMail(fresh.email)
  expect(mail.subject).toBe('Repor a palavra-passe do Dirt Garage')
  expect(mail.text).toMatch(/palavra-passe/i)
  expect(mail.text).not.toMatch(/\bsenha\b/i)
  await ctx.close()
})

test('forgot password shows calm notice when email is not configured on the server', async ({ page }) => {
  await page.route('**/api/auth/request-password-reset', (route) =>
    route.fulfill({
      status: 503,
      contentType: 'application/json',
      body: JSON.stringify({ code: 'MAIL_NOT_CONFIGURED', message: 'Password reset email is not set up on this server.' }),
    }),
  )

  await page.goto('/forgot-password')
  await page.getByLabel('Email').fill('rider@example.com')
  await page.getByRole('button', { name: 'Send reset link' }).click()
  await expect(page.getByRole('alert')).toContainText('Password reset email is not set up on this server.')
  await expect(page.getByTestId('forgot-sent')).toHaveCount(0)
})

test('login screenshot', async ({ page }) => {
  test.skip(!process.env.SCREENSHOTS, 'screenshots only with SCREENSHOTS=1')
  await page.goto('/login')
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible()
  await page.screenshot({ path: 'tests/e2e/__screenshots__/login.png' })
})
