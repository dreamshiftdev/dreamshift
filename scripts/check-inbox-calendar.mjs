// Run after pnpm build: node scripts/check-inbox-calendar.mjs (CHROME can point to a Chromium binary).
import assert from 'node:assert/strict'
import { startTaskdesk } from './design-audit.mjs'
import { launch, newPage } from './headless.mjs'

const app = await startTaskdesk()
let driver
try {
  driver = await launch()
  const page = await newPage(driver.browser)
  await page.goto(app.url + '/#/inbox')
  const states = await page.eval(async () => {
    const fetch = window.fetch.bind(window)
    const pending = []
    window.fetch = (url, options) => {
      if (!String(url).startsWith('/api/inbox/calendar?')) return fetch(url, options)
      const query = new URL(url, location.href).searchParams
      return new Promise(resolve => pending.push({ day: query.get('day'), tz: query.get('tz'), resolve }))
    }
    const click = label => document.querySelector(`[aria-label="${label}"]`).click()
    const frame = () => new Promise(resolve => requestAnimationFrame(resolve))
    const waitFor = async n => {
      const until = Date.now() + 5000
      while (pending.length < n) {
        if (Date.now() > until) throw new Error(`Calendar request ${n} never started`)
        await frame()
      }
    }
    const reply = async (i, title, status = 200) => {
      const { day, tz, resolve } = pending[i]
      const start = Date.parse(day)
      const event = { id: title, title, allDay: true, start, end: start + 86_400_000, source: 'work', account: 'Work' }
      const result = { day, tz, events: [event], accounts: [{ source: 'work', account: 'Work', ok: true }] }
      resolve(Response.json(status === 200 ? result : { error: title }, { status }))
      await frame()
      await frame()
      return document.querySelector('.ib-cal').innerText
    }
    click('Show the calendar')
    await waitFor(1)
    click('Next day')
    await waitFor(2)
    await reply(1, 'New day')
    const navigated = await reply(0, 'Old day')
    click('Read the calendar again')
    await waitFor(3)
    click('Read the calendar again')
    await waitFor(4)
    const refreshing = await reply(2, 'Old refresh error', 500)
    const refreshed = await reply(3, 'Fresh meeting')
    click('Next day')
    await waitFor(5)
    click('Previous day')
    const cached = await reply(4, 'Other day error', 500)
    return { navigated, refreshing, refreshed, cached }
  })
  assert.match(states.navigated, /New day/)
  assert.match(states.refreshing, /Loading/)
  assert.doesNotMatch(states.refreshing, /Old refresh error/)
  assert.match(states.refreshed, /Fresh meeting/)
  assert.match(states.cached, /Fresh meeting/)
  assert.doesNotMatch(states.cached, /Loading|Other day error/)
} finally {
  await driver?.close()
  await app.stop()
}
