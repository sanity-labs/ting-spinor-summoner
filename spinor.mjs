import { createConnection } from 'node:net'
import { createInterface } from 'node:readline'

// One connection per command. The controller can also send unsolicited notifications.
export async function controller({ socket, workspace }, run) {
  const peer = createConnection(socket)
  peer.setTimeout(40_000, () => peer.destroy(new Error('Controller timeout')))
  const lines = createInterface({ input: peer })[Symbol.asyncIterator]()
  let id = 0
  async function rpc(method, params = {}) {
    peer.write(JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) + '\n')
    while (true) {
      const line = await lines.next()
      if (line.done) throw new Error('Controller disconnected')
      const reply = JSON.parse(line.value)
      if (reply.id !== id) continue
      if (reply.error) throw new Error(method + ' failed: ' + reply.error.message)
      if (!reply.result) throw new Error('Missing response to ' + method)
      return reply.result
    }
  }
  try {
    const info = await rpc('initialize')
    if (info.workspace !== workspace) throw new Error('Unexpected controller workspace ' + info.workspace)
    return await run(rpc)
  } finally {
    peer.destroy()
  }
}
