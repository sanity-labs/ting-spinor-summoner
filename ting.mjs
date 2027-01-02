// Ting's signed HTTP profile, using Node's Ed25519 and X25519 implementations.
// https://github.com/sanity-labs/ting/blob/v0.2.20/design/identity.md
import { createHash, createPrivateKey, createPublicKey, randomBytes, sign } from 'node:crypto'

function key(oid, hex) {
  const key = Buffer.from('302e020100300506032b65' + oid + '04220420' + hex, 'hex')
  return createPrivateKey({ key, format: 'der', type: 'pkcs8' })
}

export function client({ url, token, identity, keys }) {
  if (!/^[a-f0-9]{128}$/i.test(keys)) throw new Error('Expected a 64-byte hex SUMMONER_KEYS value')
  const signing = key('70', keys.slice(0, 64))
  const encryption = key('6e', keys.slice(64))
  const publicKeys = [signing, encryption].map(k =>
    createPublicKey(k).export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64')
  ).join(' ')

  return async (method, path, data, extra = {}) => {
    const endpoint = new URL(url.replace(/\/+$/, '') + '/v1/' + path)
    const body = JSON.stringify(data)
    const headers = {
      authorization: 'Bearer ' + token, 'x-ting-identity': identity, ...extra,
      'x-ting-keys': publicKeys,
      'content-digest': 'sha-256=:' + createHash('sha256').update(body ?? '').digest('base64') + ':',
    }
    const fields = {
      '@method': method, '@authority': endpoint.host,
      '@request-target': endpoint.pathname + endpoint.search, ...headers,
    }
    const names = Object.keys(fields).map(k => '"' + k + '"').join(' ')
    const nonce = randomBytes(16).toString('hex')
    const params = '(' + names + ');created=' + Math.floor(Date.now() / 1000) +
      ';nonce="' + nonce + '";alg="ed25519";tag="ting-v1"'
    fields['@signature-params'] = params
    const input = Object.entries(fields).map(([k, v]) => '"' + k + '": ' + v).join('\n')
    headers['signature-input'] = 'ting=' + params
    headers.signature = 'ting=:' + sign(null, Buffer.from(input), signing).toString('base64') + ':'
    headers['content-type'] = 'application/json'
    const res = await fetch(endpoint, { method, headers, body, redirect: 'error', signal: AbortSignal.timeout(20_000) })
    const value = await res.json()
    if (!res.ok) {
      const error = new Error(method + ' ' + path + ' HTTP ' + res.status + ' ' + (value.message ?? value.error))
      throw Object.assign(error, { status: res.status, code: value.error })
    }
    return value
  }
}
