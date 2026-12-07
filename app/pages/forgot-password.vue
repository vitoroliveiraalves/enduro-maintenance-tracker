<script setup lang="ts">
import { authClient } from '~/lib/auth-client'
import { offlineMessage } from '~/offline/outbox'

const { t, locale } = useI18n()

const email = ref('')
const sentEmail = ref('')
const sent = ref(false)
const error = ref('')
const busy = ref(false)

async function submit() {
  if (busy.value) return
  error.value = ''
  if (navigator.onLine === false) return void (error.value = offlineMessage())
  const addr = email.value.trim()
  busy.value = true
  let res: Awaited<ReturnType<typeof authClient.requestPasswordReset>>
  try {
    res = await authClient.requestPasswordReset({
      email: addr,
      redirectTo: `${window.location.origin}/reset-password`,
      fetchOptions: { headers: { 'x-locale': locale.value } },
    })
  } catch {
    busy.value = false
    return void (error.value = offlineMessage())
  }
  busy.value = false
  const err = res.error as { status?: number; code?: string } | null
  if (err) {
    if (err.status === 429) error.value = t.value.login.tooMany
    else if (err.status === 503 || err.code === 'MAIL_NOT_CONFIGURED' || err.code === 'RESET_PASSWORD_DISABLED') {
      error.value = t.value.forgot.notConfigured
    } else error.value = t.value.forgot.failed
    return
  }
  sentEmail.value = addr
  sent.value = true
}
</script>

<template>
  <main class="mx-auto flex min-h-dvh max-w-sm lg:max-w-md flex-col justify-center px-5 py-8 lg:p-8">
    <div class="lg:border lg:border-text/15 lg:p-8 lg:rounded-2xl lg:bg-surface/80 lg:shadow-2xl">
      <div class="flex items-center gap-3 mb-2">
        <BrandMark />
        <h1 class="text-3xl font-bold text-accent-text tracking-tight">
          {{ sent ? t.forgot.sentTitle : t.forgot.title }}
        </h1>
      </div>

      <template v-if="!sent">
        <p class="mt-1 text-xs text-muted font-tag uppercase tracking-wider">{{ t.forgot.intro }}</p>

        <form class="mt-6 space-y-4" @submit.prevent="submit">
          <label class="block" for="forgot-email">
            <span class="text-sm text-muted">{{ t.login.email }}</span>
            <input
              id="forgot-email"
              v-model="email"
              type="email"
              autocomplete="email"
              required
              class="mt-1 w-full rounded-lg border border-white/10 bg-surface px-3 py-3 text-base text-text outline-none focus:border-accent"
            >
          </label>
          <p v-if="error" role="alert" class="text-sm text-danger-text">{{ error }}</p>
          <button
            type="submit"
            :disabled="busy"
            class="w-full rounded-lg bg-accent py-3 text-base font-semibold text-on-accent disabled:opacity-60 hover:brightness-110 active:scale-95 transition"
          >
            {{ busy ? t.forgot.sending : t.forgot.send }}
          </button>
        </form>
      </template>

      <div v-else role="status" data-testid="forgot-sent" class="mt-4 space-y-4">
        <p class="text-sm leading-relaxed text-text">{{ t.forgot.sentBody(sentEmail) }}</p>
        <p class="rounded-lg bg-surface p-3 text-xs leading-relaxed text-muted">{{ t.forgot.spamHint }}</p>
      </div>

      <p class="mt-6 text-center text-sm text-muted">
        <NuxtLink to="/login" class="text-accent-text underline">{{ t.forgot.backToSignIn }}</NuxtLink>
      </p>
    </div>
  </main>
</template>
