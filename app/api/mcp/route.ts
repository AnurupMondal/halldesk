import { requireMcpAuth } from '@better-auth/mcp'
import { createMcpHandler } from '@modelcontextprotocol/server'
import { auth, mcpResource } from '@/lib/auth'
import { buildServer } from '@/lib/mcp-tools'

// A fresh server per request, built for the person the agent's token belongs to.
const handler = createMcpHandler((ctx) => buildServer(String(ctx.authInfo?.extra?.userId ?? ''))) // default: also serves 2025-era clients statelessly, so older agents can connect

export const POST = requireMcpAuth(
  auth,
  (request, claims) => {
    if (!claims.sub) return new Response('Token has no user', { status: 401 })
    return handler.fetch(request, {
      authInfo: {
        token: '',
        clientId: String(claims.azp ?? claims.client_id ?? 'unknown'),
        scopes: String(claims.scope ?? '').split(' ').filter(Boolean),
        extra: { userId: claims.sub },
      },
    })
  },
  { resource: mcpResource },
)
