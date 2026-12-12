import { auth } from '@/lib/auth'

// OAuth discovery for AI agents: Better Auth answers the root /.well-known paths
// (protected resource for /api/mcp, authorization server for /api/auth); anything else is a 404 from it.
export const GET = (request: Request) => auth.handler(request)
