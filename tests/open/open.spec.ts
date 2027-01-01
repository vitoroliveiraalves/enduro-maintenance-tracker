import { test } from '@playwright/test'

test('the app stays open until it is stopped', async ({ baseURL }) => {
  console.log(`Open at ${baseURL}`)
  await new Promise(() => {})
})
