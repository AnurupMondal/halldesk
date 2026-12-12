import { createAuthClient } from 'better-auth/react'
import { oauthProviderClient } from '@better-auth/oauth-provider/client'

// oauthProviderClient carries an agent's sign-in request through the sign-in and consent pages.
export const authClient = createAuthClient({ plugins: [oauthProviderClient()] })
