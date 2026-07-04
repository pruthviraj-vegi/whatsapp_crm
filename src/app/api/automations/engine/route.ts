import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { runAutomationsForTrigger } from '@/lib/automations/engine'
import { validateApiKey, getUserIdFromRequest } from '@/lib/auth/api-key'
import type { AutomationTriggerType } from '@/types'

/**
 * Manual trigger for testing or for external integrations that want
 * to fire automations. Dual authentication: either a valid user session
 * (for dashboard requests) OR a valid API key (for external triggers).
 */
export async function POST(request: Request) {
  let userId: string | null = null

  // 1. Check if the request is authenticated via API Key
  const isApiKeyAuthed = validateApiKey(request)

  if (isApiKeyAuthed) {
    try {
      const body = await request.clone().json().catch(() => null)
      userId = await getUserIdFromRequest(request, body)
    } catch (e: unknown) {
      return NextResponse.json({ error: e instanceof Error ? e.message : 'Unauthorized' }, { status: 401 })
    }
  } else {
    // 2. Fallback to standard Supabase session authentication
    const supabase = await createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()
    if (user) {
      userId = user.id
    }
  }

  if (!userId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const body = await request.json().catch(() => null)
  if (!body?.trigger_type) {
    return NextResponse.json({ error: 'trigger_type required' }, { status: 400 })
  }

  await runAutomationsForTrigger({
    userId,
    triggerType: body.trigger_type as AutomationTriggerType,
    contactId: body.contact_id ?? null,
    context: body.context ?? {},
  })

  return NextResponse.json({ ok: true })
}
