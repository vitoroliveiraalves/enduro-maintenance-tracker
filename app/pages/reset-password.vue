<script setup lang="ts">
import { forgetThisDevice } from '~/composables/useSignOut'
import { authClient } from '~/lib/auth-client'
import { offlineMessage } from '~/offline/outbox'

const { t } = useI18n()
const route = useRoute()

const token = computed(() => (typeof route.query.token === 'string' ? route.query.token : ''))
const linkError = computed(() => route.query.error === 'INVALID_TOKEN')
const tokenInvalid = ref(false)
const invalid = computed(() => linkError.value || !token.value || tokenInvalid.value)

const password = ref('')
const confirm = ref('')
const error = ref('')
const busy = ref(false)

async function submit() {
  if (busy.value) return
  error.value = ''
  if (password.value.length < 8) {
    error.value = t.value.register.tooShort
    return
  }
  if (password.value !== confirm.value) {
    error.value = t.value.register.noMatch
    return
  }
  if (navigator.onLine === false) return void (error.value = offlineMessage())
  busy.value = true
  let res: Awaited<ReturnType<typeof authClient.resetPassword>>
  try {
    res = await authClient.resetPassword({
      newPassword: password.value,
      token: token.value,
    })
  } catch {
    busy.value = false
    return void (error.value = offlineMessage())
  }
  busy.value = false
  const err = res.error as { status?: number; code?: string } | null
  if (err) {
    if (err.code === 'INVALID_TOKEN' || err.code === 'TOKEN_EXPIRED') {
      tokenInvalid.value = true
    } else if (err.status === 429) {
      error.value = t.value.login.tooMany
    } else if (err.code === 'PASSWORD_TOO_SHORT') {
      error.value = t.value.register.tooShort
    } else {
      error.value = t.value.reset.failed
    }
    return
  }
  await forgetThisDevice()
  await navigateTo('/login?reset=1')
}
</script>

<template>
  <main class="mx-auto flex min-h-dvh max-w-sm lg:max-w-md flex-col justify-center px-5 py-8 lg:p-8">
    <div class="lg:border lg:border-text/15 lg:p-8 lg:rounded-2xl lg:bg-surface/80 lg:shadow-2xl">
      <div class="flex items-center gap-3 mb-2">
        <BrandMark />
        <h1 class="text-3xl font-bold text-accent-text tracking-tight">
          {{ invalid ? t.reset.invalidTitle : t.reset.title }}
        </h1>
      </div>

      <div v-if="invalid" data-testid="reset-invalid" class="mt-4 space-y-4">
        <p class="text-sm leading-relaxed text-muted">{{ t.reset.invalidBody }}</p>
        <NuxtLink
          to="/forgot-password"
          data-testid="request-new-link"
          class="block w-full rounded-lg bg-accent py-3 text-center text-base font-semibold text-on-accent hover:brightness-110 active:scale-95 transition"
        >
          {{ t.reset.requestNew }}
        </NuxtLink>
      </div>

      <template v-else>
        <p class="mt-1 text-xs text-muted font-tag uppercase tracking-wider">{{ t.reset.intro }}</p>

        <form class="mt-6 space-y-4" @submit.prevent="submit">
          <label class="block">
            <span class="text-sm text-muted">{{ t.reset.newPassword }}</span>
            <input
              v-model="password"
              type="password"
              autocomplete="new-password"
              required
              class="mt-1 w-full rounded-lg border border-white/10 bg-surface px-3 py-3 text-base text-text outline-none focus:border-accent"
            >
          </label>
          <label class="block">
            <span class="text-sm text-muted">{{ t.reset.confirm }}</span>
            <input
              v-model="confirm"
              type="password"
              autocomplete="new-password"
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
            {{ busy ? t.reset.saving : t.reset.save }}
          </button>
        </form>
      </template>

      <p class="mt-6 text-center text-sm text-muted">
        <NuxtLink to="/login" class="text-accent-text underline">{{ t.forgot.backToSignIn }}</NuxtLink>
      </p>
    </div>
  </main>
</template>
