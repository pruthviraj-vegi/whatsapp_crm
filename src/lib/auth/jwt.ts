import crypto from 'crypto'

function base64UrlEncode(str: string | Buffer): string {
  const buf = typeof str === 'string' ? Buffer.from(str) : str
  return buf.toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
}

function base64UrlDecode(str: string): string {
  let base64 = str.replace(/-/g, '+').replace(/_/g, '/')
  while (base64.length % 4) {
    base64 += '='
  }
  return Buffer.from(base64, 'base64').toString()
}

export interface DecodedJwt {
  header: Record<string, unknown> | null
  payload: Record<string, unknown> | null
  valid: boolean
  expired: boolean
}

/**
 * Verifies an incoming JWT signed with the shared EXTERNAL_API_KEY/APP_API_KEY.
 * Used for incoming requests (Scenario B) to verify requests to CRM.
 */
export function verifyIncomingJwt(token: string): DecodedJwt {
  const secret = process.env.EXTERNAL_API_KEY || process.env.APP_API_KEY
  const result: DecodedJwt = {
    header: null,
    payload: null,
    valid: false,
    expired: false
  }

  if (!secret) {
    return result
  }

  const parts = token.split('.')
  if (parts.length !== 3) {
    return result
  }

  const [encodedHeader, encodedPayload, encodedSignature] = parts

  try {
    const header = JSON.parse(base64UrlDecode(encodedHeader))
    const payload = JSON.parse(base64UrlDecode(encodedPayload))

    result.header = header
    result.payload = payload

    if (header.alg !== 'HS256') {
      return result
    }

    const tokenInput = `${encodedHeader}.${encodedPayload}`
    const expectedSignature = base64UrlEncode(
      crypto
        .createHmac('sha256', secret)
        .update(tokenInput)
        .digest()
    )

    if (encodedSignature !== expectedSignature) {
      return result
    }

    result.valid = true

    // Check expiration
    const now = Math.floor(Date.now() / 1000)
    if (payload.exp && now > payload.exp) {
      result.expired = true
      result.valid = false
    }

    return result
  } catch {
    return result
  }
}
