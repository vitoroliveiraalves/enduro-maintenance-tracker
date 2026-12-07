import { defineEventHandler, toWebRequest } from 'h3'
import { auth } from '../../utils/auth'
import { isMailConfigured } from '../../utils/mail'

export default defineEventHandler((event) => {
  const path = event.path.split('?')[0]?.replace(/\/+$/, '')
  if (event.method === 'POST' && path === '/api/auth/request-password-reset' && !isMailConfigured()) {
    return new Response(
      JSON.stringify({
        code: 'MAIL_NOT_CONFIGURED',
        message: 'Password reset email is not set up on this server.',
      }),
      { status: 503, headers: { 'content-type': 'application/json' } },
    )
  }
  return auth.handler(toWebRequest(event))
})
