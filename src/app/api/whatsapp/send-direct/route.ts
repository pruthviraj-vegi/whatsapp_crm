import { NextResponse } from 'next/server'
import { sendTextMessage, sendTemplateMessage } from '@/lib/whatsapp/meta-api'
import { decrypt, encrypt, isLegacyFormat } from '@/lib/whatsapp/encryption'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import {
  sanitizePhoneForMeta,
  isValidE164,
  phoneVariants,
  phonesMatch,
  isRecipientNotAllowedError,
} from '@/lib/whatsapp/phone-utils'
import { validateApiKey, getUserIdFromRequest } from '@/lib/auth/api-key'
import type { MessageTemplate } from '@/types'
import { isMessageTemplate } from '@/lib/whatsapp/template-row-guard'

// ─── Structured JSON types ────────────────────────────────────────────────

interface Attachment {
  type: string
  url: string
  filename?: string
  status?: string
  generated_at?: string
}

interface NormalizedBody {
  phone: string
  contact_name?: string
  message_type: 'text' | 'template'
  content_text?: string
  template_name?: string
  template_language?: string
  template_params?: string[]
  template_message_params?: Record<string, unknown>
  media_url?: string
  media_filename?: string
  metadata?: Record<string, unknown>
}

// ─── Normalization ────────────────────────────────────────────────────────

function normalizeBody(body: Record<string, unknown>): NormalizedBody {
  const recipient = body.recipient as Record<string, unknown>
  const event = (body.event ?? {}) as Record<string, unknown>
  const payload = (body.payload ?? {}) as Record<string, unknown>
  const attributes =
    (payload.attributes as Record<string, string | undefined>) ?? {}
  const attachments = (payload.attachments as Attachment[]) ?? []

  const phone = String(recipient.phone ?? '')
  const contactName =
    typeof recipient.name === 'string' ? recipient.name : undefined
  const eventType = typeof event.type === 'string' ? event.type : ''
  const eventLanguage =
    typeof event.language === 'string' ? event.language : 'en_US'
  const messageType: 'text' | 'template' =
    typeof event.message_type === 'string' &&
    (event.message_type === 'text' || event.message_type === 'template')
      ? event.message_type
      : 'template'

  const attrValues = Object.values(attributes).filter(
    (v): v is string => typeof v === 'string'
  )

  const contentText =
    messageType === 'text'
      ? Object.values(attributes)
          .filter((v): v is string => typeof v === 'string')
          .join('\n') || undefined
      : undefined

  const firstAttachment = attachments.length > 0 ? attachments[0] : undefined

  return {
    phone,
    contact_name: contactName,
    message_type: messageType,
    content_text: contentText,
    template_name: messageType === 'template' ? eventType : undefined,
    template_language: messageType === 'template' ? eventLanguage : undefined,
    template_params: messageType === 'template' ? attrValues : undefined,
    media_url: firstAttachment?.url,
    media_filename: firstAttachment?.filename,
    metadata: {
      event,
      payload: { ...payload, attachments },
    },
  }
}

// ─── Route handler ────────────────────────────────────────────────────────

export async function POST(request: Request) {
  try {
    const isApiKeyAuthed = validateApiKey(request)
    if (!isApiKeyAuthed) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const body = await request.json().catch(() => null)
    if (!body) {
      return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
    }

    const normalized = normalizeBody(body as Record<string, unknown>)

    const {
      phone,
      contact_name,
      message_type,
      content_text,
      media_url,
      media_filename,
      template_name,
      template_language,
      template_params,
      template_message_params,
      metadata,
    } = normalized

    if (!phone) {
      return NextResponse.json(
        { error: 'recipient.phone is required' },
        { status: 400 }
      )
    }

    if (!message_type) {
      return NextResponse.json(
        { error: 'message_type is required' },
        { status: 400 }
      )
    }

    if (message_type === 'text' && !content_text) {
      return NextResponse.json(
        { error: 'content_text is required for text messages' },
        { status: 400 }
      )
    }

    if (message_type === 'template' && !template_name) {
      return NextResponse.json(
        { error: 'template_name is required for template messages' },
        { status: 400 }
      )
    }

    // Resolve target User ID
    let userId: string
    try {
      userId = await getUserIdFromRequest(request, body)
    } catch (e: unknown) {
      return NextResponse.json(
        { error: e instanceof Error ? e.message : 'No target user found' },
        { status: 400 }
      )
    }

    const db = supabaseAdmin()

    // Sanitize and validate phone
    const sanitizedPhone = sanitizePhoneForMeta(phone)
    if (!isValidE164(sanitizedPhone)) {
      return NextResponse.json(
        { error: 'Invalid phone number format' },
        { status: 400 }
      )
    }

    // Find or Create Contact
    const { data: contacts, error: contactsError } = await db
      .from('contacts')
      .select('*')
      .eq('user_id', userId)

    if (contactsError) {
      console.error('Error fetching contacts:', contactsError)
      return NextResponse.json(
        { error: 'Failed to query contacts' },
        { status: 500 }
      )
    }

    let contact = contacts?.find((c) => phonesMatch(c.phone, phone))

    if (!contact) {
      const { data: newContact, error: createError } = await db
        .from('contacts')
        .insert({
          user_id: userId,
          phone: sanitizedPhone,
          name: contact_name || phone,
        })
        .select()
        .single()

      if (createError) {
        console.error('Error creating contact:', createError)
        return NextResponse.json(
          { error: 'Failed to create contact' },
          { status: 500 }
        )
      }
      contact = newContact
    } else if (contact_name && contact_name !== contact.name) {
      await db
        .from('contacts')
        .update({ name: contact_name, updated_at: new Date().toISOString() })
        .eq('id', contact.id)
      contact.name = contact_name
    }

    // Find or Create Conversation
    const { data: convData, error: convError } = await db
      .from('conversations')
      .select('*')
      .eq('user_id', userId)
      .eq('contact_id', contact.id)
      .maybeSingle()

    let conversation = convData

    if (convError) {
      console.error('Error fetching conversation:', convError)
      return NextResponse.json(
        { error: 'Failed to query conversation' },
        { status: 500 }
      )
    }

    if (!conversation) {
      const { data: newConv, error: createError } = await db
        .from('conversations')
        .insert({
          user_id: userId,
          contact_id: contact.id,
        })
        .select()
        .single()

      if (createError) {
        console.error('Error creating conversation:', createError)
        return NextResponse.json(
          { error: 'Failed to create conversation' },
          { status: 500 }
        )
      }
      conversation = newConv
    }

    // Fetch and Decrypt WhatsApp Config
    const { data: config, error: configError } = await db
      .from('whatsapp_config')
      .select('*')
      .eq('user_id', userId)
      .single()

    if (configError || !config) {
      return NextResponse.json(
        { error: 'WhatsApp not configured for target user.' },
        { status: 400 }
      )
    }

    const accessToken = decrypt(config.access_token)

    // Self-heal legacy CBC tokens
    if (isLegacyFormat(config.access_token)) {
      void db
        .from('whatsapp_config')
        .update({ access_token: encrypt(accessToken) })
        .eq('id', config.id)
        .then(({ error }) => {
          if (error) {
            console.warn(
              '[whatsapp/send-direct] access_token GCM upgrade failed:',
              error.message
            )
          }
        })
    }

    let waMessageId = ''
    let workingPhone = sanitizedPhone

    const resolvedTemplateName = template_name ?? ''
    // For template sends, load message template row and resolve language
    let templateRow: MessageTemplate | null = null
    let resolvedTemplateLang = template_language || 'en_US'

    if (message_type === 'template' && resolvedTemplateName) {
      const { data: templatesData, error: templatesError } = await db
        .from('message_templates')
        .select('*')
        .eq('user_id', userId)
        .eq('name', resolvedTemplateName)

      if (templatesError) {
        console.error('Error fetching templates from DB:', templatesError)
      }

      if (templatesData && templatesData.length > 0) {
        // Find exact language match if possible, otherwise use the first template found
        const exactMatch = templatesData.find((t) => t.language === template_language)
        const selectedTemplate = exactMatch || templatesData[0]

        if (selectedTemplate && !isMessageTemplate(selectedTemplate)) {
          return NextResponse.json(
            {
              error:
                'Template row is malformed locally — run "Sync from Meta" in Settings to repair it.',
            },
            { status: 500 }
          )
        }
        templateRow = selectedTemplate as MessageTemplate
        resolvedTemplateLang = templateRow.language || template_language || 'en_US'
      } else {
        // Fall back to requested language if not found in local DB
        resolvedTemplateLang = template_language || 'en_US'
      }
    }

    const attemptSend = async (targetPhone: string): Promise<string> => {
      if (message_type === 'template') {
        const result = await sendTemplateMessage({
          phoneNumberId: config.phone_number_id,
          accessToken,
          to: targetPhone,
          templateName: resolvedTemplateName,
          language: resolvedTemplateLang,
          template: templateRow ?? undefined,
          messageParams: template_message_params ?? undefined,
          params: template_params || [],
          headerDocumentUrl: media_url || undefined,
          headerDocumentFilename: media_filename
            ? media_filename.replace(/[\/\\]/g, '_')
            : undefined,
        })
        return result.messageId
      }

      const result = await sendTextMessage({
        phoneNumberId: config.phone_number_id,
        accessToken,
        to: targetPhone,
        text: content_text ?? '',
      })
      return result.messageId
    }

    try {
      const variants = phoneVariants(sanitizedPhone)
      let lastError: unknown = null

      for (const variant of variants) {
        try {
          waMessageId = await attemptSend(variant)
          workingPhone = variant
          lastError = null
          break
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err)
          if (!isRecipientNotAllowedError(message)) {
            throw err
          }
          lastError = err
          console.warn(
            `[whatsapp/send-direct] variant "${variant}" rejected by Meta, trying next…`
          )
        }
      }

      if (lastError) throw lastError
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unknown Meta API error'
      console.error('Meta API send failed for all variants:', message)
      return NextResponse.json(
        { error: `Meta API error: ${message}` },
        { status: 502 }
      )
    }

    // Auto-correct contact phone if alternate variant succeeded
    if (workingPhone !== sanitizedPhone) {
      console.log(
        `[whatsapp/send-direct] Auto-corrected contact phone: ${sanitizedPhone} → ${workingPhone}`
      )
      await db
        .from('contacts')
        .update({ phone: workingPhone })
        .eq('id', contact.id)
    }

    // Insert message record
    const { data: messageRecord, error: msgError } = await db
      .from('messages')
      .insert({
        conversation_id: conversation.id,
        sender_type: 'agent',
        content_type: message_type,
        content_text: content_text || null,
        media_url: media_url || null,
        template_name: template_name || null,
        message_id: waMessageId,
        status: 'sent',
      })
      .select()
      .single()

    if (msgError) {
      console.error('Error inserting sent message:', msgError)
      return NextResponse.json(
        {
          error: `Message sent to Meta but failed to save to DB: ${msgError.message}`,
        },
        { status: 500 }
      )
    }

    // Update conversation
    await db
      .from('conversations')
      .update({
        last_message_text: content_text || `[${message_type}]`,
        last_message_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq('id', conversation.id)

    // Pause active flows for this contact
    try {
      await db
        .from('flow_runs')
        .update({
          status: 'paused_by_agent',
          ended_at: new Date().toISOString(),
          end_reason: 'agent_replied',
        })
        .eq('user_id', userId)
        .eq('contact_id', contact.id)
        .eq('status', 'active')
    } catch (err) {
      console.error('[whatsapp/send-direct] pause-on-agent-send failed:', err)
    }

    return NextResponse.json({
      success: true,
      message_id: messageRecord.id,
      whatsapp_message_id: waMessageId,
    })
  } catch (error) {
    console.error('Error in WhatsApp send-direct POST:', error)
    return NextResponse.json(
      { error: 'Failed to send message' },
      { status: 500 }
    )
  }
}
