import { supabaseAdmin } from '@/lib/automations/admin-client'
import { verifyIncomingJwt } from './jwt'

/**
 * Validates the API key from the request headers against the configured environment variables.
 * Checks the Authorization header (Bearer or direct token), x-api-key, and x-app-api-key.
 * Supports both static keys and short-lived JWTs (Scenario B).
 */
export function validateApiKey(request: Request): boolean {
  const externalKey = process.env.EXTERNAL_API_KEY
  const appKey = process.env.APP_API_KEY

  const expectedKey = externalKey || appKey
  if (!expectedKey) {
    console.warn('[API Auth] No EXTERNAL_API_KEY or APP_API_KEY configured in environment variables.')
    return false
  }

  // Extract from x-api-key or x-app-api-key
  const xApiKey = request.headers.get('x-api-key')
  const xAppApiKey = request.headers.get('x-app-api-key')

  // Extract from Authorization header
  let authHeaderToken = ''
  const authHeader = request.headers.get('authorization')
  if (authHeader) {
    if (authHeader.toLowerCase().startsWith('bearer ')) {
      authHeaderToken = authHeader.substring(7).trim()
    } else {
      authHeaderToken = authHeader.trim()
    }
  }

  const providedKey = xApiKey || xAppApiKey || authHeaderToken

  if (!providedKey) {
    return false
  }

  // If the provided token is a JWT, verify it using HMAC-SHA256 signature
  if (providedKey.includes('.')) {
    const decoded = verifyIncomingJwt(providedKey)
    return decoded.valid && !decoded.expired
  }

  return providedKey === expectedKey
}

/**
 * Resolves the user_id to associate with this API request.
 * 1. Checks if a valid JWT was used and extracts the user_id from the payload.
 * 2. Checks request body (e.g. body.user_id or body.userId)
 * 3. Checks query parameters (e.g. ?user_id=...)
 * 4. Falls back to querying the database for the first active whatsapp_config or profile
 */
export async function getUserIdFromRequest(request: Request, body?: unknown): Promise<string> {
  // 1. Check if a valid JWT is present in headers to extract user_id directly
  const authHeader = request.headers.get('authorization')
  if (authHeader) {
    let authHeaderToken = ''
    if (authHeader.toLowerCase().startsWith('bearer ')) {
      authHeaderToken = authHeader.substring(7).trim()
    } else {
      authHeaderToken = authHeader.trim()
    }
    if (authHeaderToken.includes('.')) {
      const decoded = verifyIncomingJwt(authHeaderToken)
      if (decoded.valid && decoded.payload?.user_id) {
        return String(decoded.payload.user_id)
      }
    }
  }

  // 2. Check body if passed
  if (body) {
    const b = body as Record<string, unknown>
    const bodyUserId = b.user_id || b.userId
    if (bodyUserId) return String(bodyUserId)
  }

  // 3. Check query params
  const url = new URL(request.url)
  const queryUserId = url.searchParams.get('user_id') || url.searchParams.get('userId')
  if (queryUserId) return queryUserId

  // 4. Fallback to first user in whatsapp_config
  const db = supabaseAdmin()
  const { data: config } = await db
    .from('whatsapp_config')
    .select('user_id')
    .limit(1)
    .maybeSingle()

  if (config?.user_id) {
    return config.user_id
  }

  // Fallback to first user in profiles
  const { data: profile } = await db
    .from('profiles')
    .select('user_id')
    .limit(1)
    .maybeSingle()

  if (profile?.user_id) {
    return profile.user_id
  }

  throw new Error('No default user found in the database')
}
