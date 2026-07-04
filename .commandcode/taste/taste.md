# Taste (Continuously Learned by [CommandCode][cmd])

[cmd]: https://commandcode.ai/

# whatsapp-api
- For the send-direct structured JSON format, include a separate `message_type` field (value: "text" or "template") to explicitly distinguish message types rather than inferring from event.type. Confidence: 0.70
- Remove the legacy flat format entirely. Only the structured format (recipient + event + payload) should be used for the send-direct endpoint. No backward compatibility with flat format. Confidence: 0.80
