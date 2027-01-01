#!/usr/bin/env node
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { controller } from './spinor.mjs'
import { command, summon } from './summon.mjs'
import { client } from './ting.mjs'

const { SPINOR_WORKSPACE: workspace, TING_TOKEN: token, SUMMONER_KEYS: keys,
  SPINOR_RUNTIME_DIR: runtime = '/tmp/spinor-' + process.getuid(),
  TING_URL: url = 'http://127.0.0.1:7744', SUMMONER_SLUG: slug = 'spinor',
  TING_MCP_ID: mcp = 'ting' } = process.env
if (!workspace || !token || !keys) throw new Error('Set SPINOR_WORKSPACE, TING_TOKEN and SUMMONER_KEYS')
if (!/^[a-z2-7]{12}$/.test(workspace)) throw new Error('Invalid SPINOR_WORKSPACE')
if (!/^[a-z0-9-]+$/.test(slug)) throw new Error('Invalid SUMMONER_SLUG')
const config = { workspace, mcp, socket: join(runtime, workspace, 'controller.sock') }
const ting = client({ token, url, keys, identity: 'summoner:' + workspace })

await controller(config, () => {})
const profile = await ting('POST', 'iam', { name: slug, kind: 'system', description: command.doc })
await ting('PUT', 'commands', { commands: [command] })
await ting('PUT', 'join-all', {})
await ting('PUT', 'services/' + slug, {})
console.log(slug, profile.actor_id, 'serving workspace', workspace)

let stopping = false
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { stopping = true })

const instance = randomUUID()
async function listen() {
  const { lease } = await ting('POST', 'connect', { instance })
  const auth = { 'x-ting-lease': lease }
  const timer = setInterval(() => ting('POST', 'connection/renew', {}, auth).catch(console.error), 15000)
  try {
    while (!stopping) {
      const page = await ting('GET', 'connection/events?wait=3', undefined, auth)
      if (!page) continue
      for (const event of page.events) {
        if (event.command?.name !== command.name || !event.to.includes(profile.actor_id)) continue
        const reply = await summon(event, config)
        await ting('POST', 'tings/' + event.ting + '/messages',
          { reply_to: event.reference, ...reply }, { 'idempotency-key': 'reply-' + event.ting + '-' + event.id })
      }
      await ting('POST', 'connection/delivered', { through: page.next }, auth)
    }
  } finally {
    clearInterval(timer)
    await ting('DELETE', 'connection', undefined, auth).catch(() => {})
  }
}

while (!stopping) {
  try { await listen() }
  catch (error) {
    console.error(error.message)
    if (!stopping) await sleep(3000)
  }
}
