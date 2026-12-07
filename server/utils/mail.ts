import { appendFile, mkdir } from 'node:fs/promises'
import { dirname } from 'node:path'
import nodemailer, { type Transporter } from 'nodemailer'
import type { Locale } from '../../shared/utils/locale'

let cached: Transporter | null = null

/**
 * Maildev in dev (no SMTP_USER: no auth, no TLS). A real server logs in;
 * port 465 is implicit TLS, anything else must upgrade with STARTTLS.
 * SMTP_SECURE=true|false overrides the port's guess.
 */
export function smtpOptions(env: NodeJS.ProcessEnv = process.env) {
  const port = Number(env.SMTP_PORT || 587)
  const secure = env.SMTP_SECURE ? env.SMTP_SECURE === 'true' : port === 465
  const auth = env.SMTP_USER
    ? { user: env.SMTP_USER, pass: env.SMTP_PASS ?? '' }
    : undefined
  return {
    host: env.SMTP_HOST,
    port,
    secure,
    requireTLS: !secure && !!auth,
    auth,
  }
}

export function isMailConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(env.SMTP_HOST?.trim()) || (env.NODE_ENV !== 'production' && Boolean(env.SMTP_CAPTURE_FILE?.trim()))
}

export function resetMailTransport() {
  cached = null
}

function transport(env: NodeJS.ProcessEnv = process.env): Transporter {
  if (env !== process.env) return nodemailer.createTransport(smtpOptions(env))
  if (cached) return cached
  cached = nodemailer.createTransport(smtpOptions(env))
  return cached
}

export type Mail = {
  to: string
  subject: string
  text: string
}

export async function sendMail(mail: Mail, env: NodeJS.ProcessEnv = process.env) {
  const captureFile = env.NODE_ENV !== 'production' ? env.SMTP_CAPTURE_FILE?.trim() : ''
  if (captureFile) {
    await mkdir(dirname(captureFile), { recursive: true })
    await appendFile(
      captureFile,
      `${JSON.stringify({
        from: env.SMTP_FROM ?? 'Dirt Garage <no-reply@example.com>',
        to: mail.to,
        subject: mail.subject,
        text: mail.text,
        at: new Date().toISOString(),
      })}\n`,
      'utf8',
    )
    return
  }

  if (!env.SMTP_HOST?.trim()) {
    throw new Error('SMTP_HOST is not configured')
  }

  await transport(env).sendMail({
    from: env.SMTP_FROM,
    to: mail.to,
    subject: mail.subject,
    text: mail.text,
  })
}

export function resetEmail(opts: { url: string; locale?: Locale }): Mail {
  if (opts.locale === 'pt') {
    return {
      to: '',
      subject: 'Repor a palavra-passe do Dirt Garage',
      text: [
        'Olá,',
        '',
        'Pediu para repor a palavra-passe da sua conta Dirt Garage.',
        'Abra o link abaixo para definir uma nova palavra-passe — válido por 1 hora.',
        '',
        opts.url,
        '',
        'Se não fez este pedido, ignore esta mensagem; o pedido caduca sozinho.',
        '',
        'Dirt Garage',
      ].join('\n'),
    }
  }

  return {
    to: '',
    subject: 'Reset your Dirt Garage password',
    text: [
      'Hello,',
      '',
      'You requested a password reset for your Dirt Garage account.',
      'Open the link below to set a new password — valid for 1 hour.',
      '',
      opts.url,
      '',
      'If you did not request this, ignore this message; the link expires on its own.',
      '',
      'Dirt Garage',
    ].join('\n'),
  }
}
