import { betterAuth } from 'better-auth'
import { nextCookies } from 'better-auth/next-js'
import { jwt } from 'better-auth/plugins'
import { cimd } from '@better-auth/cimd'
import { fetchClientMetadataResource } from '@better-auth/cimd/node'
import { mcp } from '@better-auth/mcp'
import { pool } from './db'

const baseURL = process.env.BETTER_AUTH_URL ?? 'http://localhost:3000'
/** The MCP server's address; tokens issued to agents are bound to it. */
export const mcpResource = `${baseURL}/api/mcp`

export const auth = betterAuth({
  baseURL,
  database: pool,
  emailAndPassword: { enabled: true, minPasswordLength: 8 },
  disabledPaths: ['/token'],
  plugins: [
    jwt({ disableSettingJwtHeader: true }),
    // Access tokens are checked locally without a revocation lookup, so keep them short: an agent
    // disconnected on the AI agents page stops working within ten minutes.
    mcp({ loginPage: '/sign-in', consentPage: '/consent', resource: mcpResource, accessTokenExpiresIn: 600 }),
    cimd({ fetchClientMetadataResource, metadataProfile: 'mcp-2026-07-28' }),
    nextCookies(), // must stay last
  ],
})
