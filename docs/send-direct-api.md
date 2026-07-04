# Send Direct API

`POST /api/whatsapp/send-direct` — send WhatsApp messages from an external app or service.

---

## Authentication

Pass your API key via **any** of these headers:

| Header | Example |
|---|---|
| `x-api-key` | `x-api-key: e98970b1...` |
| `x-app-api-key` | `x-app-api-key: e98970b1...` |
| `Authorization` | `Authorization: Bearer e98970b1...` |

### API Key Setup

Set one of these env vars in your `.env.local`:

```bash
EXTERNAL_API_KEY=your-64-char-hex-key   # preferred
APP_API_KEY=your-key                     # fallback
```

Generate a secure key:

```bash
openssl rand -hex 32
```

### JWT Auth (alternative)

You can also pass a short-lived JWT signed with the same HMAC key. The JWT payload can include `user_id` to target a specific user:

```
Authorization: Bearer <your-jwt>
```

---

## Resolving the Target User

The endpoint figures out which WhatsApp account to send from using this priority:

1. `user_id` from JWT payload
2. `user_id` or `userId` in the request body
3. `user_id` or `userId` query param (`?user_id=...`)
4. Falls back to the first WhatsApp config in the database

**Recommendation:** if you have multiple users, pass `user_id` in the body.

---

## Request Format

The endpoint accepts a structured JSON body with `recipient`, `event`, and `payload` sections.

#### Template Message

```json
{
  "recipient": {
    "name": "John Doe",
    "phone": "+911234567890"
  },
  "event": {
    "type": "last_invoice_generated",
    "message_type": "template",
    "language": "en"
  },
  "payload": {
    "attributes": {
      "customer_name": "John Doe",
      "invoice_number": "INV-001"
    },
    "attachments": [
      {
        "type": "document",
        "url": "https://example.com/invoices/INV-001.pdf",
        "filename": "invoice.pdf"
      }
    ]
  }
}
```

#### Text Message

```json
{
  "recipient": {
    "name": "John Doe",
    "phone": "+911234567890"
  },
  "event": {
    "type": "direct_message",
    "message_type": "text"
  },
  "payload": {
    "attributes": {
      "body": "Hey John, your invoice INV-001 is ready. Check your email."
    }
  }
}
```

### Field Reference — Structured

#### `recipient` (required)

| Field | Type | Required | Notes |
|---|---|---|---|
| `phone` | string | Yes | Any format — gets sanitized to E.164 automatically |
| `name` | string | No | Creates or updates the contact name in the inbox |

#### `event` (required)

| Field | Type | Required | Notes |
|---|---|---|---|
| `type` | string | Yes for template | Template name registered in Meta (e.g. `last_invoice_generated`). Ignored for text messages |
| `message_type` | `"text"` or `"template"` | Yes | Declares what kind of message to send |
| `language` | string | No | Template language code. Defaults to `en_US` |

#### `payload` (optional)

| Field | Type | Required | Notes |
|---|---|---|---|
| `attributes` | object | Depends on template | Key-value pairs mapped to template parameters (for templates) or joined as the message body (for text) |
| `attachments` | array | No | Media files to attach. First attachment's `url` becomes the media |

**Attachment object:**

| Field | Type | Notes |
|---|---|---|
| `type` | string | e.g. `document`, `image`, `video` |
| `url` | string | Public URL to the file |
| `filename` | string | Display name |
| `status` | string | Your app's status |
| `generated_at` | string | Timestamp |

---

## Response

### Success (200)

```json
{
  "success": true,
  "message_id": "f3a2b1c4-...",
  "whatsapp_message_id": "wamid.HBgM..."
}
```

| Field | Notes |
|---|---|
| `message_id` | Local database ID |
| `whatsapp_message_id` | Meta's WhatsApp message ID |

### Errors

| Status | Body | Cause |
|---|---|---|
| 401 | `{"error": "Unauthorized"}` | Missing or invalid API key |
| 400 | `{"error": "Invalid JSON body"}` | Body couldn't be parsed |
| 400 | `{"error": "recipient.phone is required"}` | Missing recipient phone |
| 400 | `{"error": "message_type is required"}` | Missing `event.message_type` |
| 400 | `{"error": "content_text is required for text messages"}` | Text message without body |
| 400 | `{"error": "template_name is required for template messages"}` | Template message without template name |
| 400 | `{"error": "Invalid phone number format"}` | Phone couldn't be normalized to E.164 |
| 400 | `{"error": "WhatsApp not configured for target user."}` | Target user has no WhatsApp config |
| 400 | `{"error": "No target user found"}` | Couldn't resolve a user |
| 502 | `{"error": "Meta API error: ..."}` | Meta rejected the send |
| 500 | `{"error": "Failed to send message"}` | Internal error |

---

## How It Works

1. **Auth** — validates API key or JWT from headers
2. **Normalize** — parses `recipient`, `event`, and `payload` into internal format
3. **Phone** — sanitizes to E.164, validates
4. **Contact** — finds existing or creates new contact
5. **Conversation** — finds existing or creates new conversation
6. **Config** — fetches and decrypts the user's WhatsApp credentials
7. **Template row** — for template messages, loads the Meta template from local DB
8. **Send** — calls Meta Cloud API. Retries with phone number variants (e.g. `+91` prefix) if Meta rejects with "recipient not allowed"
9. **Auto-correct** — if an alternate phone variant succeeded, updates the contact
10. **Persist** — inserts message record into `messages` table
11. **Pause flows** — pauses any active flow runs for this contact (avoids bot/agent collision)

---

## Example: Python

```python
import requests

response = requests.post(
    "https://your-app.com/api/whatsapp/send-direct",
    headers={"x-api-key": "your-api-key"},
    json={
        "recipient": {
            "name": "John Doe",
            "phone": "+911234567890"
        },
        "event": {
            "type": "last_invoice_generated",
            "message_type": "template",
            "language": "en"
        },
        "payload": {
            "attributes": {
                "customer_name": "John Doe",
                "invoice_number": "INV-001"
            },
            "attachments": [
                {
                    "type": "document",
                    "url": "https://example.com/invoices/INV-001.pdf",
                    "filename": "invoice.pdf"
                }
            ]
        }
    }
)

print(response.json())
```

## Example: cURL

```bash
curl -X POST https://your-app.com/api/whatsapp/send-direct \
  -H "Content-Type: application/json" \
  -H "x-api-key: your-api-key" \
  -d '{
    "recipient": {
      "name": "John Doe",
      "phone": "+911234567890"
    },
    "event": {
      "type": "last_invoice_generated",
      "message_type": "template",
      "language": "en"
    },
    "payload": {
      "attributes": {
        "customer_name": "John Doe",
        "invoice_number": "INV-001"
      }
    }
  }'
```

---

## Extending in the Future

The structured format is designed for forward compatibility. To add new features, add keys at the root level or inside `payload` — old integrations keep working:

```json
{
  "recipient": { ... },
  "event": { ... },
  "payload": { ... },
  "schedule": { "send_at": "2026-06-05T09:00:00Z" },
  "fallback": { "channels": ["sms", "email"] },
  "priority": "high"
}
```
