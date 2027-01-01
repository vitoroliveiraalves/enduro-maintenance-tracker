import base from './playwright.config'

/** The e2e stack left open for a person or an agent to use: `scripts/e2e-queue.sh --open`. */
export default { ...base, testDir: './tests/open', timeout: 0, workers: 1 }
