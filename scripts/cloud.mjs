import { createHash } from 'node:crypto'

// The kslop API in memory. Share one account between pages to play on two devices.
export const account = () => ({ signedIn: false, online: true, save: null, stats: null, log: [] })

const etagOf = ({ schemaVersion, payload }) => createHash('sha256').update(`${schemaVersion}\n${JSON.stringify(payload)}`).digest('base64url')
export const store = (api, payload, schemaVersion) => (api.save = { schemaVersion, payload, updatedAt: Date.now(), etag: etagOf({ schemaVersion, payload }), bytes: JSON.stringify(payload).length })

export const connect = (page, api = account()) =>
  page.route('https://kslop-api.kaushrajesh.com/**', async (route) => {
    const request = route.request(), { pathname } = new URL(request.url()), method = request.method()
    if (!api.online) return route.abort()
    const answer = (status, body) =>
      route.fulfill({
        status,
        headers: {
          'Access-Control-Allow-Origin': new URL(page.url()).origin, 'Access-Control-Allow-Credentials': 'true',
          'Access-Control-Allow-Headers': 'Content-Type, If-Match', 'Access-Control-Allow-Methods': 'GET, PUT, POST',
        },
        ...(body && { contentType: 'application/json', body: JSON.stringify(body) }),
      })
    if (method === 'OPTIONS') return answer(204)
    api.log.push(`${method} ${pathname}`)
    if (pathname === '/auth/session') return answer(200, api.signedIn ? { authenticated: true, user: { id: 'u1', name: 'Player One', email: 'player@example.com', avatarUrl: null } } : { authenticated: false })
    if (!api.signedIn) return answer(401, { error: 'signed_out' })
    if (pathname.startsWith('/api/stats/')) return answer(200, (api.stats = request.postDataJSON()))
    if (method === 'GET') return api.save ? answer(200, api.save) : answer(204)
    const next = request.postDataJSON(), seen = request.headers()['if-match']?.replaceAll('"', '')
    if (api.save && api.save.etag !== etagOf(next) && api.save.etag !== seen) return answer(409, { error: 'conflict', server: api.save })
    return answer(200, store(api, next.payload, next.schemaVersion))
  })
