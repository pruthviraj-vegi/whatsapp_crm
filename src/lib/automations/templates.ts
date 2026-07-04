import type {
  AutomationStepConfig,
  AutomationStepType,
  AutomationTriggerConfig,
  AutomationTriggerType,
} from '@/types'

export type TemplateSlug =
  | 'welcome_message'
  | 'out_of_office'
  | 'lead_qualifier'
  | 'follow_up_reminder'
  | 'interactive_main_menu'
  | 'statement_menu'
  | 'invoice_menu'
  | 'support_menu'

export interface TemplateStepSeed {
  step_type: AutomationStepType
  step_config: AutomationStepConfig
  branch?: 'yes' | 'no' | null
  /** Index (within this seed list) of the Condition parent, if nested. */
  parent_index?: number | null
}

export interface AutomationTemplateDefinition {
  slug: TemplateSlug
  name: string
  description: string
  trigger_type: AutomationTriggerType
  trigger_config: AutomationTriggerConfig
  steps: TemplateStepSeed[]
}

export const AUTOMATION_TEMPLATES: Record<TemplateSlug, AutomationTemplateDefinition> = {
  welcome_message: {
    slug: 'welcome_message',
    name: 'Welcome Message',
    description: 'Auto-reply to first-time contacts with a greeting.',
    trigger_type: 'first_inbound_message',
    trigger_config: {},
    steps: [
      {
        step_type: 'send_message',
        step_config: {
          text: "Hi! 👋 Thanks for reaching out. We'll get back to you shortly.",
        },
      },
      {
        step_type: 'add_tag',
        step_config: { tag_id: '' },
      },
    ],
  },
  out_of_office: {
    slug: 'out_of_office',
    name: 'Out of Office',
    description: 'Auto-reply during off-hours so nobody is left waiting.',
    trigger_type: 'new_message_received',
    trigger_config: {},
    steps: [
      {
        step_type: 'condition',
        step_config: {
          subject: 'time_of_day',
          operand: '18:00-09:00',
        },
      },
      {
        step_type: 'send_message',
        step_config: {
          text:
            "Thanks for your message! Our team is offline right now (9am–6pm) and will reply first thing tomorrow.",
        },
        parent_index: 0,
        branch: 'yes',
      },
    ],
  },
  lead_qualifier: {
    slug: 'lead_qualifier',
    name: 'Lead Qualifier',
    description: 'Ask qualification questions to filter inbound leads.',
    trigger_type: 'keyword_match',
    trigger_config: {
      keywords: ['pricing', 'quote', 'buy'],
      match_type: 'contains',
    },
    steps: [
      {
        step_type: 'send_message',
        step_config: {
          text:
            "Great — happy to help with pricing! Quick question: roughly how many seats are you looking for?",
        },
      },
      {
        step_type: 'wait',
        step_config: { amount: 10, unit: 'minutes' },
      },
      {
        step_type: 'assign_conversation',
        step_config: { mode: 'round_robin' },
      },
    ],
  },
  follow_up_reminder: {
    slug: 'follow_up_reminder',
    name: 'Follow-up Reminder',
    description: 'Send a nudge if a contact has not replied within 24 hours.',
    trigger_type: 'new_message_received',
    trigger_config: {},
    steps: [
      {
        step_type: 'wait',
        step_config: { amount: 1, unit: 'days' },
      },
      {
        step_type: 'send_message',
        step_config: {
          text:
            "Just circling back — did you have any other questions for us? Happy to help!",
        },
      },
    ],
  },
  interactive_main_menu: {
    slug: 'interactive_main_menu',
    name: 'Interactive Main Menu',
    description: 'Responds to "menu" and displays Statements, Invoices, and Support options.',
    trigger_type: 'keyword_match',
    trigger_config: {
      keywords: ['menu', 'help', 'options', 'start'],
      match_type: 'contains',
    },
    steps: [
      {
        step_type: 'send_message',
        step_config: {
          text:
            "Welcome to our WhatsApp Assistant! 🤖\n\nPlease select one of the options below by replying with the number:\n\n1️⃣ *Statements* (View/request statements)\n2️⃣ *Invoices* (Billing and invoice copy)\n3️⃣ *Support* (Talk to our support team)",
        },
      },
    ],
  },
  statement_menu: {
    slug: 'statement_menu',
    name: 'Statement Menu',
    description: 'Triggered when the user replies "1" or "statement".',
    trigger_type: 'keyword_match',
    trigger_config: {
      keywords: ['1', 'statement', 'statements'],
      match_type: 'exact',
    },
    steps: [
      {
        step_type: 'send_message',
        step_config: {
          text:
            "📁 *Statement Menu*\n\nPlease select the statement period:\n\n1️⃣1️⃣ Current Month Statement\n1️⃣2️⃣ Last Month Statement\n1️⃣3️⃣ Year-to-Date Statement\n\n↩️ Reply *0* to go back to the Main Menu.",
        },
      },
    ],
  },
  invoice_menu: {
    slug: 'invoice_menu',
    name: 'Invoice Menu',
    description: 'Triggered when the user replies "2" or "invoice".',
    trigger_type: 'keyword_match',
    trigger_config: {
      keywords: ['2', 'invoice', 'invoices'],
      match_type: 'exact',
    },
    steps: [
      {
        step_type: 'send_message',
        step_config: {
          text:
            "📄 *Invoice Menu*\n\nSelect an billing option:\n\n2️⃣1️⃣ Get copy of Last Invoice\n2️⃣2️⃣ View Unpaid Invoices\n2️⃣3️⃣ Request billing summary statement\n\n↩️ Reply *0* to go back to the Main Menu.",
        },
      },
    ],
  },
  support_menu: {
    slug: 'support_menu',
    name: 'Support Menu',
    description: 'Triggered when the user replies "3" or "support".',
    trigger_type: 'keyword_match',
    trigger_config: {
      keywords: ['3', 'support', 'helpdesk'],
      match_type: 'exact',
    },
    steps: [
      {
        step_type: 'send_message',
        step_config: {
          text:
            "🛠️ *Support Menu*\n\nHow can we help you today?\n\n3️⃣1️⃣ Technical Support Issue\n3️⃣2️⃣ Account & Login issues\n3️⃣3️⃣ Request Call Back\n\n↩️ Reply *0* to go back to the Main Menu.",
        },
      },
    ],
  },
}

export function getTemplate(slug: string): AutomationTemplateDefinition | null {
  return AUTOMATION_TEMPLATES[slug as TemplateSlug] ?? null
}
