import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { isMailConfigured, resetEmail, resetMailTransport, sendMail, smtpOptions } from '../../../server/utils/mail'

const tempDirs: string[] = []

afterEach(() => {
  resetMailTransport()
  while (tempDirs.length) {
    const dir = tempDirs.pop()!
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('smtpOptions', () => {
  it('maildev in dev: no auth, no TLS', () => {
    expect(smtpOptions({ SMTP_HOST: 'localhost', SMTP_PORT: '1026' })).toEqual({
      host: 'localhost',
      port: 1026,
      secure: false,
      requireTLS: false,
      auth: undefined,
    })
  })

  it('a real server on 587: login and STARTTLS required', () => {
    expect(
      smtpOptions({
        SMTP_HOST: 'smtp.example.com',
        SMTP_PORT: '587',
        SMTP_USER: 'app@example.com',
        SMTP_PASS: 'secret',
      }),
    ).toEqual({
      host: 'smtp.example.com',
      port: 587,
      secure: false,
      requireTLS: true,
      auth: { user: 'app@example.com', pass: 'secret' },
    })
  })

  it('port 465 is implicit TLS unless SMTP_SECURE says otherwise', () => {
    expect(
      smtpOptions({
        SMTP_HOST: 'h',
        SMTP_PORT: '465',
        SMTP_USER: 'u',
        SMTP_PASS: 'p',
      }),
    ).toMatchObject({ secure: true, requireTLS: false })
    expect(smtpOptions({ SMTP_HOST: 'h', SMTP_PORT: '2525', SMTP_SECURE: 'true' })).toMatchObject({ secure: true })
    expect(smtpOptions({ SMTP_HOST: 'h', SMTP_PORT: '465', SMTP_SECURE: 'false' })).toMatchObject({ secure: false })
  })
})

describe('isMailConfigured', () => {
  it('detects SMTP_HOST and non-prod capture file', () => {
    expect(isMailConfigured({ NODE_ENV: 'test' })).toBe(false)
    expect(isMailConfigured({ NODE_ENV: 'production', SMTP_CAPTURE_FILE: '/tmp/mail.ndjson' })).toBe(false)
    expect(isMailConfigured({ NODE_ENV: 'test', SMTP_CAPTURE_FILE: '/tmp/mail.ndjson' })).toBe(true)
    expect(isMailConfigured({ NODE_ENV: 'production', SMTP_HOST: 'smtp.example.com' })).toBe(true)
  })
})

describe('resetEmail', () => {
  it('formats English reset email with URL and 1-hour expiry', () => {
    const mail = resetEmail({ url: 'http://example.test/api/auth/reset-password/abc123?callbackURL=%2Freset-password', locale: 'en' })
    expect(mail.subject).toBe('Reset your Dirt Garage password')
    expect(mail.text).toContain('http://example.test/api/auth/reset-password/abc123?callbackURL=%2Freset-password')
    expect(mail.text).toMatch(/1 hour/i)
    expect(mail.text).toContain('Dirt Garage')
  })

  it('formats PT-PT reset email without PT-BR vocabulary', () => {
    const mail = resetEmail({ url: 'http://example.test/api/auth/reset-password/xyz', locale: 'pt' })
    expect(mail.subject).toBe('Repor a palavra-passe do Dirt Garage')
    expect(mail.text).toContain('http://example.test/api/auth/reset-password/xyz')
    expect(mail.text).toMatch(/1 hora/i)
    expect(mail.text).toMatch(/palavra-passe/i)
    expect(mail.text).not.toMatch(/\bsenha\b|\busuário\b|\bvocê\b/i)
  })
})

describe('sendMail', () => {
  it('writes JSON lines to SMTP_CAPTURE_FILE in non-production', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'enduro-mail-'))
    tempDirs.push(dir)
    const captureFile = join(dir, 'nested', 'mail.ndjson')

    await sendMail(
      { to: 'rider@example.com', subject: 'Reset', text: 'Hello' },
      { NODE_ENV: 'test', SMTP_CAPTURE_FILE: captureFile, SMTP_FROM: 'Dirt Garage <no-reply@example.com>' },
    )

    const lines = readFileSync(captureFile, 'utf8').trim().split('\n')
    expect(lines).toHaveLength(1)
    expect(JSON.parse(lines[0]!)).toMatchObject({
      from: 'Dirt Garage <no-reply@example.com>',
      to: 'rider@example.com',
      subject: 'Reset',
      text: 'Hello',
    })
  })

  it('throws when SMTP_HOST is missing and capture is off', async () => {
    await expect(sendMail({ to: 'rider@example.com', subject: 'Reset', text: 'Hello' }, { NODE_ENV: 'production' })).rejects.toThrow(
      'SMTP_HOST is not configured',
    )
  })
})
