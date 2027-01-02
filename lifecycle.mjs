import { controller } from './spinor.mjs'

const params = [{ name: 'iam', type: 'text', required: true, doc: 'Agent IAM, for example iam-abcde' }]
export const lifecycle = [
  { name: 'dismiss', doc: 'Stop a summoned agent and refuse messages until recall.', params },
  { name: 'recall', doc: 'Bring a dismissed agent back with the same session and IAM.', params },
]

const unmanaged = {
  tldr: 'This agent is not managed by this service.',
  result: { error: 'not_managed' },
}

export async function changeAgent({ name, args: { iam } }, config, ting) {
  if (!/^iam-[a-z0-9]{5}$/.test(iam)) return unmanaged
  const path = 'actors/' + iam
  let actor
  try {
    actor = await ting('GET', path)
  } catch (error) {
    if (error.status === 404) return unmanaged
    throw error
  }
  if (!actor.identity?.startsWith('spinor:')) return unmanaged
  const session = actor.identity.slice('spinor:'.length)
  return controller(config, async rpc => {
    const { sessions } = await rpc('session.list')
    const row = sessions.find(s => s.session_id === session)
    if (!row?.alias?.startsWith('summon:')) return unmanaged

    // Stop before revoking the lease. Permit enrollment before restarting the owner.
    const dismissed = name === 'dismiss'
    if (dismissed) {
      await rpc('session.dismiss', { session })
      await ting('PUT', path + '/dismissed', {})
    } else {
      await ting('DELETE', path + '/dismissed')
      await rpc('session.recall', { session })
    }
    return {
      tldr: iam + (dismissed ? ' dismissed.' : ' recalled.'),
      result: { iam, dismissed },
    }
  })
}
