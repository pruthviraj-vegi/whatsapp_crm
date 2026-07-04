"use client"

import React, { useState, useEffect, useRef } from "react"
import {
  X,
  BookOpen,
  Lightbulb,
  HelpCircle,
  Zap,
  MessageSquare,
  FileText,
  Tag,
  TagIcon,
  UserCheck,
  PencilLine,
  Briefcase,
  Hourglass,
  GitBranch,
  Webhook,
  CircleSlash,
  Sparkles,
  GripVertical,
  type LucideIcon,
} from "lucide-react"

import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

export interface GuidanceSidebarProps {
  active: {
    type: "trigger" | "step" | "general"
    itemType: string
  }
  onClose: () => void
}

interface GuidanceDetails {
  title: string
  badge: string
  badgeColor: string
  description: string
  howItWorks: string
  examples: { scenario: string; setup: string; result: string }[]
  proTip: string
}

const ICON_MAP: Record<string, LucideIcon> = {
  // Triggers
  new_message_received: Zap,
  first_inbound_message: Zap,
  keyword_match: Zap,
  new_contact_created: Zap,
  conversation_assigned: Zap,
  tag_added: Zap,
  time_based: Zap,
  // Steps
  send_message: MessageSquare,
  send_template: FileText,
  add_tag: Tag,
  remove_tag: TagIcon,
  assign_conversation: UserCheck,
  update_contact_field: PencilLine,
  create_deal: Briefcase,
  wait: Hourglass,
  condition: GitBranch,
  send_webhook: Webhook,
  close_conversation: CircleSlash,
}

const GUIDANCE_DATA: Record<string, GuidanceDetails> = {
  new_message_received: {
    title: "New Message Received",
    badge: "Trigger",
    badgeColor: "bg-blue-500/10 text-blue-400 border border-blue-500/20",
    description: "Fires whenever any incoming WhatsApp message is received from a contact.",
    howItWorks: "This trigger is highly generic. Every time a customer sends any kind of message (text, image, document, location), this automation will start running for that contact.",
    examples: [
      {
        scenario: "Auto-reply during off-hours",
        setup: "Trigger: New Message Received ➔ Action: Check Time of Day Condition",
        result: "A customer messages at night, and they get an automatic away reply template."
      }
    ],
    proTip: "To prevent infinite loops, avoid sending plain text replies back-to-back without delays or conditional checks."
  },
  first_inbound_message: {
    title: "First Message from Contact",
    badge: "Trigger",
    badgeColor: "bg-blue-500/10 text-blue-400 border border-blue-500/20",
    description: "Fires when a contact sends their first WhatsApp message to your business number.",
    howItWorks: "This trigger only fires once in a contact's lifecycle: the first time they ever message you. Useful for onboarding new users.",
    examples: [
      {
        scenario: "Welcome & Onboarding sequence",
        setup: "Trigger: First Message ➔ Action: Send Welcome Template",
        result: "A new lead gets a nice greeting and menu list of services right away."
      }
    ],
    proTip: "Great for capturing initial details, tagging them as 'New Lead', and sending opt-in templates."
  },
  keyword_match: {
    title: "Keyword Match",
    badge: "Trigger",
    badgeColor: "bg-blue-500/10 text-blue-400 border border-blue-500/20",
    description: "Fires when an incoming message contains or exactly matches specific keywords.",
    howItWorks: "Define keywords (case-insensitive). Choose 'Contains' (anywhere in message) or 'Exact' (match entire message exactly).",
    examples: [
      {
        scenario: "Customer requests pricing info",
        setup: "Keywords: 'price, pricing, cost' (Contains mode)",
        result: "If a user writes 'What is the price?', they immediately receive your pricing brochure."
      }
    ],
    proTip: "Separate multiple keywords using commas. For example: 'pricing, catalog, quote'."
  },
  new_contact_created: {
    title: "New Contact Created",
    badge: "Trigger",
    badgeColor: "bg-blue-500/10 text-blue-400 border border-blue-500/20",
    description: "Fires immediately when a new contact record is created in the database.",
    howItWorks: "Fires when a new contact is added, either manually in the CRM UI, or automatically when a new WhatsApp number messages you.",
    examples: [
      {
        scenario: "Syncing data to external tools",
        setup: "Trigger: New Contact Created ➔ Action: Send Webhook",
        result: "Automatically push the new lead's profile details to your company's master database."
      }
    ],
    proTip: "Use this to initialize default contact fields, send onboarding materials, or trigger external CRM syncs."
  },
  conversation_assigned: {
    title: "Conversation Assigned",
    badge: "Trigger",
    badgeColor: "bg-blue-500/10 text-blue-400 border border-blue-500/20",
    description: "Fires when a conversation gets assigned to any agent.",
    howItWorks: "Triggers on any owner assignment change, whether done manually by team members or automatically via round-robin routing.",
    examples: [
      {
        scenario: "Internal team notifications",
        setup: "Trigger: Conversation Assigned ➔ Action: Send Webhook to Slack",
        result: "Notify the assigned agent in Slack with a link to the open conversation."
      }
    ],
    proTip: "Perfect for starting SLA timers or alerting agents when a critical chat has been routed to them."
  },
  tag_added: {
    title: "Tag Added",
    badge: "Trigger",
    badgeColor: "bg-blue-500/10 text-blue-400 border border-blue-500/20",
    description: "Fires when a specific tag is attached to a contact.",
    howItWorks: "Define a tag. When that tag is added to a contact (by agents or by other automations), this flow will start.",
    examples: [
      {
        scenario: "Post-purchase customer survey",
        setup: "Trigger Tag: 'Purchased' ➔ Action: Wait 1 Day ➔ Send Survey Template",
        result: "One day after tagging a customer as 'Purchased', they receive a feedback survey."
      }
    ],
    proTip: "Ensure the tag spelling matches your tags system exactly to prevent misfires."
  },
  time_based: {
    title: "Time-Based Schedule",
    badge: "Trigger",
    badgeColor: "bg-blue-500/10 text-blue-400 border border-blue-500/20",
    description: "Triggers on a recurring schedule defined by a cron expression or specific daily time.",
    howItWorks: "Executes the automation for matching contacts according to the schedule (e.g. daily at 9 AM, or every Monday).",
    examples: [
      {
        scenario: "Daily morning follow-ups",
        setup: "Schedule: '0 9 * * *' (Daily at 9:00 AM)",
        result: "Every morning, the system runs through contacts matching your criteria and sends updates."
      }
    ],
    proTip: "Double-check your cron syntax. Standard format is: 'minute hour day-of-month month day-of-week'."
  },
  send_message: {
    title: "Send Message",
    badge: "Action",
    badgeColor: "bg-violet-500/10 text-violet-400 border border-violet-500/20",
    description: "Sends a standard plain text message to the contact.",
    howItWorks: "Directly sends the text you write to the user's WhatsApp. Useful for simple conversation responses.",
    examples: [
      {
        scenario: "Sending standard store hours",
        setup: "Message: 'Our store is open Mon-Fri from 9 AM to 6 PM.'",
        result: "The text is sent immediately to the user's chat."
      }
    ],
    proTip: "To comply with Meta guidelines, you can only send free-form text messages if the customer contacted you within the last 24 hours."
  },
  send_template: {
    title: "Send Template",
    badge: "Action",
    badgeColor: "bg-violet-500/10 text-violet-400 border border-violet-500/20",
    description: "Sends an approved Meta WhatsApp template to the contact.",
    howItWorks: "Allows sending structured templates approved by Meta. Supports dynamic parameters (like name, order ID) and document headers.",
    examples: [
      {
        scenario: "Automated billing/PDF invoice delivery",
        setup: "Template: 'invoice_delivery' | Param 1: Customer Name | Header URL: Billing PDF Link",
        result: "The user receives a styled message template containing a downloadable PDF invoice."
      }
    ],
    proTip: "Templates are required if you want to initiate a message to a customer outside the 24-hour support window."
  },
  add_tag: {
    title: "Add Tag",
    badge: "Action",
    badgeColor: "bg-violet-500/10 text-violet-400 border-violet-500/20",
    description: "Appends a new tag to the contact.",
    howItWorks: "Adds the specified tag ID to the contact's records, which helps you group or segment them later.",
    examples: [
      {
        scenario: "Marking leads as interested in a product",
        setup: "Tag ID: 'interested_product_x'",
        result: "The contact gets the tag and can now be filtered in your CRM or targeted by future campaigns."
      }
    ],
    proTip: "Tags can trigger other automations, allowing you to chain multiple workflows together."
  },
  remove_tag: {
    title: "Remove Tag",
    badge: "Action",
    badgeColor: "bg-violet-500/10 text-violet-400 border-violet-500/20",
    description: "Removes a specific tag from the contact.",
    howItWorks: "Detaches the tag from the contact. If the contact doesn't have the tag, nothing happens.",
    examples: [
      {
        scenario: "Clearing cold lead status",
        setup: "Tag ID: 'cold_lead'",
        result: "Once they respond or show interest, the 'cold_lead' tag is cleared from their profile."
      }
    ],
    proTip: "Use this to clean up temporary segments or flags as contacts move through your pipeline."
  },
  assign_conversation: {
    title: "Assign Conversation",
    badge: "Action",
    badgeColor: "bg-violet-500/10 text-violet-400 border-violet-500/20",
    description: "Assigns the conversation to a specific agent or a round-robin pool.",
    howItWorks: "Sets the owner of the chat. Can route conversations evenly among active agents, or target a specific user.",
    examples: [
      {
        scenario: "Routing sales requests",
        setup: "Mode: Round-robin",
        result: "New sales inquiries are assigned sequentially to members of your sales team."
      }
    ],
    proTip: "Routing conversations quickly ensures customers get responses faster, keeping your response times low."
  },
  update_contact_field: {
    title: "Update Contact Field",
    badge: "Action",
    badgeColor: "bg-violet-500/10 text-violet-400 border-violet-500/20",
    description: "Updates standard contact attributes like Name, Email, or Company.",
    howItWorks: "Overwrites or updates the selected field value in the CRM for this contact.",
    examples: [
      {
        scenario: "Updating contact email address",
        setup: "Field: 'Email' | Value: '{{vars.email}}'",
        result: "Saves the extracted email address directly to their CRM contact card."
      }
    ],
    proTip: "Make sure values match field types to avoid validation issues."
  },
  create_deal: {
    title: "Create Deal",
    badge: "Action",
    badgeColor: "bg-violet-500/10 text-violet-400 border-violet-500/20",
    description: "Creates a sales opportunity/deal linked to this contact.",
    howItWorks: "Generates a new deal in the specified CRM pipeline and stage with a custom title and estimated value.",
    examples: [
      {
        scenario: "Creating a deal from a WhatsApp lead",
        setup: "Pipeline: Sales | Stage: Qualified Lead | Value: $1,000",
        result: "A new deal appears on your kanban board under 'Qualified Lead'."
      }
    ],
    proTip: "Great for keeping track of your revenue pipeline without manual data entry."
  },
  wait: {
    title: "Wait (Delay)",
    badge: "Wait",
    badgeColor: "bg-slate-500/10 text-slate-400 border border-slate-500/20",
    description: "Pauses the workflow for a set amount of time.",
    howItWorks: "Halts the execution of subsequent steps for this contact until the specified duration (minutes, hours, or days) has elapsed.",
    examples: [
      {
        scenario: "Sending a follow-up 2 hours later",
        setup: "Delay: 2 Hours ➔ Action: Send Message",
        result: "The workflow pauses for 2 hours, then sends a follow-up text."
      }
    ],
    proTip: "Wait steps are crucial for natural, human-paced follow-ups and drip sequences."
  },
  condition: {
    title: "Condition (If/Else)",
    badge: "Condition",
    badgeColor: "bg-amber-500/10 text-amber-400 border border-amber-500/20",
    description: "Splits your workflow into two paths based on criteria.",
    howItWorks: "Evaluates criteria (e.g. tag presence, contact field value, message contents, time of day). Meets criteria ➔ Yes branch; otherwise ➔ No branch.",
    examples: [
      {
        scenario: "Varying paths for VIP clients",
        setup: "Subject: Tag Presence | Tag: 'VIP'",
        result: "VIP clients take the Yes branch (assigned to manager); others take the No branch (standard routing)."
      }
    ],
    proTip: "You can nest condition steps within other branches to build complex, multi-layered automated flows."
  },
  send_webhook: {
    title: "Send Webhook",
    badge: "Action",
    badgeColor: "bg-violet-500/10 text-violet-400 border-violet-500/20",
    description: "Sends an HTTP POST request to an external URL with a JSON payload.",
    howItWorks: "Sends raw data from your automation to a URL (like Zapier, Make, or your backend) to trigger external actions.",
    examples: [
      {
        scenario: "Syncing data to external database",
        setup: "URL: 'https://api.mycrm.com/leads' | Body: '{\"phone\": \"{{contact.phone}}\"}'",
        result: "Sends the customer phone number to your server as soon as the automation reaches this step."
      }
    ],
    proTip: "Always validate that your body template contains valid JSON syntax."
  },
  close_conversation: {
    title: "Close Conversation",
    badge: "Action",
    badgeColor: "bg-violet-500/10 text-violet-400 border-violet-500/20",
    description: "Closes the conversation in the CRM inbox.",
    howItWorks: "Automatically archives or moves the active conversation to the 'Closed' tab.",
    examples: [
      {
        scenario: "Archiving conversations after auto-replies",
        setup: "Action: Send Message ➔ Action: Close Conversation",
        result: "Resolves the chat automatically after answering common questions."
      }
    ],
    proTip: "Use this to keep your active inbox clean and focused only on chats that require human agents."
  }
}

export function GuidanceSidebar({ active, onClose }: GuidanceSidebarProps) {
  const isGeneral = active.type === "general" || !active.itemType || !GUIDANCE_DATA[active.itemType]
  const data = isGeneral ? null : GUIDANCE_DATA[active.itemType]
  const IconComponent = isGeneral ? BookOpen : (ICON_MAP[active.itemType] || HelpCircle)

  // Drag states
  const [position, setPosition] = useState({ x: 0, y: 0 })
  const [isDragging, setIsDragging] = useState(false)
  const dragRef = useRef<HTMLDivElement>(null)
  const startRef = useRef({ x: 0, y: 0 })

  const handleMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (
      (e.target as HTMLElement).closest("button") ||
      (e.target as HTMLElement).closest("input") ||
      (e.target as HTMLElement).closest("select")
    ) {
      return
    }
    setIsDragging(true)
    startRef.current = {
      x: e.clientX - position.x,
      y: e.clientY - position.y,
    }
    e.preventDefault()
  }

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (
      (e.target as HTMLElement).closest("button") ||
      (e.target as HTMLElement).closest("input") ||
      (e.target as HTMLElement).closest("select")
    ) {
      return
    }
    const touch = e.touches[0]
    setIsDragging(true)
    startRef.current = {
      x: touch.clientX - position.x,
      y: touch.clientY - position.y,
    }
  }

  useEffect(() => {
    const handleMouseMove = (e: MouseEvent) => {
      if (!isDragging) return
      setPosition({
        x: e.clientX - startRef.current.x,
        y: e.clientY - startRef.current.y,
      })
    }

    const handleMouseUp = () => {
      setIsDragging(false)
    }

    if (isDragging) {
      window.addEventListener("mousemove", handleMouseMove)
      window.addEventListener("mouseup", handleMouseUp)
    }

    return () => {
      window.removeEventListener("mousemove", handleMouseMove)
      window.removeEventListener("mouseup", handleMouseUp)
    }
  }, [isDragging])

  useEffect(() => {
    const handleTouchMove = (e: TouchEvent) => {
      if (!isDragging) return
      const touch = e.touches[0]
      setPosition({
        x: touch.clientX - startRef.current.x,
        y: touch.clientY - startRef.current.y,
      })
    }

    const handleTouchEnd = () => {
      setIsDragging(false)
    }

    if (isDragging) {
      window.addEventListener("touchmove", handleTouchMove)
      window.addEventListener("touchend", handleTouchEnd)
    }

    return () => {
      window.removeEventListener("touchmove", handleTouchMove)
      window.removeEventListener("touchend", handleTouchEnd)
    }
  }, [isDragging])

  return (
    <div
      ref={dragRef}
      style={{
        transform: `translate(${position.x}px, ${position.y}px)`,
        touchAction: "none",
      }}
      className={cn(
        "fixed left-4 top-[76px] z-30 flex w-[calc(100vw-32px)] sm:w-[350px] md:w-[380px] flex-col rounded-xl border border-slate-800 bg-slate-900/90 backdrop-blur-md shadow-2xl transition-all duration-300 ease-in-out max-h-[calc(100vh-110px)] overflow-hidden",
        isDragging && "transition-none shadow-violet-500/10 border-slate-700 bg-slate-900/95"
      )}
    >
      {/* Sidebar Header */}
      <div
        onMouseDown={handleMouseDown}
        onTouchStart={handleTouchStart}
        className={cn(
          "flex items-center justify-between border-b border-slate-800 px-4 py-4 select-none",
          isDragging ? "cursor-grabbing" : "cursor-grab"
        )}
      >
        <div className="flex items-center gap-2">
          <GripVertical className="h-4 w-4 text-slate-500 shrink-0" />
          <BookOpen className="h-4 w-4 text-violet-400 shrink-0" />
          <h3 className="text-sm font-semibold text-white">Guidance & Examples</h3>
        </div>
        <Button
          variant="ghost"
          size="icon"
          onClick={onClose}
          className="h-8 w-8 text-slate-400 hover:bg-slate-800 hover:text-white"
        >
          <X className="h-4 w-4" />
        </Button>
      </div>

      {/* Sidebar Content */}
      <div className="flex-1 overflow-y-auto px-5 py-5 space-y-6">
        {!data ? (
          // General Welcome Guide
          <div className="space-y-6">
            <div className="rounded-lg bg-violet-600/10 border border-violet-500/20 p-4 space-y-3">
              <div className="flex items-center gap-2">
                <Sparkles className="h-5 w-5 text-violet-400" />
                <h4 className="font-semibold text-white text-sm">Automation Builder</h4>
              </div>
              <p className="text-xs text-slate-300 leading-relaxed">
                Create powerful automated workflows to respond to customer messages, assign chats, update contact details, and connect with external services.
              </p>
            </div>

            <div className="space-y-4">
              <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-400">Quick Start Guide</h4>
              <ul className="space-y-3 text-xs text-slate-300">
                <li className="flex gap-2">
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-slate-800 text-[10px] font-bold text-violet-400">1</span>
                  <span><strong>Choose a Trigger:</strong> Click the Trigger card at the top to configure when the workflow starts.</span>
                </li>
                <li className="flex gap-2">
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-slate-800 text-[10px] font-bold text-violet-400">2</span>
                  <span><strong>Add Action Steps:</strong> Click the <code className="bg-slate-800 px-1 py-0.5 rounded text-white font-mono text-[10px]">+</code> button in the flow to insert messaging, tagging, routing, or wait steps.</span>
                </li>
                <li className="flex gap-2">
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-slate-800 text-[10px] font-bold text-violet-400">3</span>
                  <span><strong>Apply Conditions:</strong> Branch your automation into Yes/No paths based on user segments or keywords.</span>
                </li>
                <li className="flex gap-2">
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-slate-800 text-[10px] font-bold text-violet-400">4</span>
                  <span><strong>Toggle Active & Save:</strong> When ready, flip the Active switch and click Save to apply.</span>
                </li>
              </ul>
            </div>

            <div className="rounded-lg bg-slate-950/60 border border-slate-800 p-3 flex gap-2">
              <Lightbulb className="h-4 w-4 text-amber-400 shrink-0 mt-0.5" />
              <div className="text-xs text-slate-400">
                <strong>Tip:</strong> Expand any trigger or action block in the canvas to see its description and examples here.
              </div>
            </div>
          </div>
        ) : (
          // Detail Guide for Selected Step/Trigger
          <div className="space-y-6 animate-fadeIn">
            {/* Header Title + Badge */}
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className={cn("text-[10px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded-full border", data.badgeColor)}>
                  {data.badge}
                </span>
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-800 text-slate-300">
                  <IconComponent className="h-4 w-4" />
                </div>
              </div>
              <h4 className="text-base font-semibold text-white">{data.title}</h4>
              <p className="text-xs text-slate-300 leading-relaxed font-normal">{data.description}</p>
            </div>

            {/* How it Works */}
            <div className="space-y-2 border-t border-slate-800/60 pt-4">
              <h5 className="text-xs font-semibold text-slate-400 uppercase tracking-wider">How it works</h5>
              <p className="text-xs text-slate-300 leading-relaxed">{data.howItWorks}</p>
            </div>

            {/* Examples */}
            {data.examples && data.examples.length > 0 && (
              <div className="space-y-3 border-t border-slate-800/60 pt-4">
                <h5 className="text-xs font-semibold text-slate-400 uppercase tracking-wider">Example Scenario</h5>
                {data.examples.map((ex, idx) => (
                  <div key={idx} className="rounded-lg bg-slate-950/80 border border-slate-800 p-3 space-y-2 text-xs">
                    <div>
                      <span className="font-semibold text-slate-200 block mb-1">Scenario:</span>
                      <span className="text-slate-300">{ex.scenario}</span>
                    </div>
                    <div className="space-y-1">
                      <span className="font-semibold text-slate-400 text-[10px] uppercase tracking-wide block">Setup:</span>
                      <code className="block bg-slate-900 border border-slate-800 px-2 py-1.5 rounded text-white font-mono text-[10px] leading-relaxed whitespace-pre-wrap">
                        {ex.setup}
                      </code>
                    </div>
                    <div>
                      <span className="font-semibold text-slate-400 text-[10px] uppercase tracking-wide block">Result:</span>
                      <p className="text-slate-300 italic mt-0.5">
                        ➔ {ex.result}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Pro Tip */}
            {data.proTip && (
              <div className="rounded-lg border border-violet-500/20 bg-violet-600/5 p-3 flex gap-3 pt-4 border-t">
                <Lightbulb className="h-4 w-4 text-violet-400 shrink-0 mt-0.5" />
                <div className="space-y-1 text-xs">
                  <span className="font-semibold text-violet-300 block">Pro Tip</span>
                  <p className="text-slate-300 leading-relaxed">{data.proTip}</p>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
