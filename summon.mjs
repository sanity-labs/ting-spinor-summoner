import { controller } from './spinor.mjs'

export const command = {
  name: 'summon',
  doc: 'Start a Spinor agent in this ting and ask it to report to you.',
  params: [
    { name: 'name', type: 'text', doc: 'Agent name (one line, up to 80 characters)' },
    { name: 'description', type: 'text', doc: 'Agent role (one line, up to 512 characters)' },
    { name: 'prompt', type: 'text', doc: 'Initial assignment after reporting for duty' },
  ],
}

export async function summon(event, config) {
  const { reference, ting, sender, sender_name } = event
  const { name, description, prompt } = event.command.args ?? {}
  if (name != null && (!name.trim() || [...name].length > 80 || /\p{Cc}/u.test(name)))
    return { tldr: 'Choose a nonblank, single-line name of at most 80 characters.' }
  if (description != null && ([...description].length > 512 || /\p{Cc}/u.test(description)))
    return { tldr: 'Choose a single-line description of at most 512 characters.' }

  const alias = 'summon:' + reference
  const defaults = JSON.stringify({ name, description, join: [ting] })
  const caller = sender_name ? sender_name + ' (' + sender + ')' : sender
  const message = [
    'You have just been summoned by ' + caller + ' in ting ' + ting + '.',
    'First report for duty. Introduce yourself to the summoner using this command with your own greeting:',
    'ting send --in ' + ting + ' --to ' + sender + ' --tldr "Reporting for duty."',
    prompt,
  ].filter(Boolean).join('\n\n')

  return controller(config, async rpc => {
    // A lost create response or an unconfirmed Ting page can bring us here again.
    const { sessions } = await rpc('session.list')
    const session = sessions.find(s => s.alias === alias) ?? await rpc('session.create', {
      alias, name, description,
      mcp_servers: { [config.mcp]: { env: { TING_SESSION_DEFAULTS: defaults } } },
    })
    await rpc('session.call', {
      session: session.session_id, method: 'prompt.submit',
      params: { request_id: alias, prompt: message },
    })
    return { tldr: (name || 'A Spinor agent') + ' has been summoned.', result: { summoned: true } }
  })
}
