"use client"

import React, { useState, useEffect } from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { createClient } from "@/lib/supabase/client"
import {
  ArrowLeft,
  ChevronRight,
  Plus,
  Trash2,
  GripVertical,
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
  Zap,
  Loader2,
  ArrowDown,
  ArrowUp,
  BookOpen,
  X,
  HelpCircle,
} from "lucide-react"

import { Button } from "@/components/ui/button"
import { GuidanceSidebar } from "./guidance-sidebar"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Switch } from "@/components/ui/switch"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import type {
  AutomationStepType,
  AutomationTriggerType,
  KeywordMatchTriggerConfig,
  MessageTemplate,
} from "@/types"
import { cn } from "@/lib/utils"

type ParentScope =
  | { kind: "root" }
  | { kind: "branch"; parentCid: string; branch: "yes" | "no" }

type StepPath = (
  | { kind: "root"; index: number }
  | { kind: "branch"; parentCid: string; branch: "yes" | "no"; index: number }
)[]

const LayoutContext = React.createContext<{
  isHorizontal: boolean
  isDraggingId: string | null
  setIsDraggingId: (id: string | null) => void
  moveStepToPosition: (sourceCid: string, parentScope: ParentScope, targetIndex: number) => void
}>({
  isHorizontal: false,
  isDraggingId: null,
  setIsDraggingId: () => {},
  moveStepToPosition: () => {},
})

// ------------------------------------------------------------
// Types (builder-local — mirror the flattened rows we POST)
// ------------------------------------------------------------

export interface BuilderStep {
  /** Client id; the API assigns real UUIDs server-side. */
  cid: string
  step_type: AutomationStepType
  step_config: Record<string, unknown>
  branches?: { yes: BuilderStep[]; no: BuilderStep[] }
}

export interface BuilderInitial {
  id?: string
  name: string
  description: string
  trigger_type: AutomationTriggerType
  trigger_config: Record<string, unknown>
  is_active: boolean
  steps: BuilderStep[]
}

// ------------------------------------------------------------
// Step metadata — one source of truth for icon + label + border color
// ------------------------------------------------------------

interface StepMeta {
  label: string
  icon: typeof Zap
  /** Left-border accent color per spec. */
  border: string
}

const STEP_META: Record<AutomationStepType, StepMeta> = {
  send_message: { label: "Send Message", icon: MessageSquare, border: "border-l-primary" },
  send_template: { label: "Send Template", icon: FileText, border: "border-l-primary" },
  add_tag: { label: "Add Tag", icon: Tag, border: "border-l-primary" },
  remove_tag: { label: "Remove Tag", icon: TagIcon, border: "border-l-primary" },
  assign_conversation: { label: "Assign Conversation", icon: UserCheck, border: "border-l-primary" },
  update_contact_field: { label: "Update Contact Field", icon: PencilLine, border: "border-l-primary" },
  create_deal: { label: "Create Deal", icon: Briefcase, border: "border-l-primary" },
  wait: { label: "Wait", icon: Hourglass, border: "border-l-slate-500" },
  condition: { label: "Condition (If/Else)", icon: GitBranch, border: "border-l-amber-500" },
  send_webhook: { label: "Send Webhook", icon: Webhook, border: "border-l-primary" },
  close_conversation: { label: "Close Conversation", icon: CircleSlash, border: "border-l-primary" },
}

const ADDABLE_STEPS: AutomationStepType[] = [
  "send_message",
  "send_template",
  "add_tag",
  "remove_tag",
  "assign_conversation",
  "update_contact_field",
  "create_deal",
  "wait",
  "condition",
  "send_webhook",
  "close_conversation",
]

const TRIGGER_OPTIONS: { value: AutomationTriggerType; label: string; hint: string }[] = [
  { value: "new_message_received", label: "New Message Received", hint: "Any incoming message" },
  {
    value: "first_inbound_message",
    label: "First Message from Contact",
    hint: "First time this contact ever messages you (works for manually-added contacts too)",
  },
  { value: "keyword_match", label: "Keyword Match", hint: "Message contains specific keyword(s)" },
  { value: "new_contact_created", label: "New Contact Created", hint: "When a contact is auto-created from an incoming message" },
  { value: "conversation_assigned", label: "Conversation Assigned", hint: "When assigned to an agent" },
  { value: "tag_added", label: "Tag Added", hint: "When a tag is added to a contact" },
  { value: "time_based", label: "Time-Based", hint: "On a recurring schedule" },
]

function cid(): string {
  return (
    "c_" +
    (typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : Math.random().toString(36).slice(2) + Date.now().toString(36))
  )
}

function blankConfig(type: AutomationStepType): Record<string, unknown> {
  switch (type) {
    case "send_message":
      return { text: "" }
    case "send_template":
      return { template_name: "", language: "en_US" }
    case "add_tag":
    case "remove_tag":
      return { tag_id: "" }
    case "assign_conversation":
      return { mode: "round_robin" }
    case "update_contact_field":
      return { field: "name", value: "" }
    case "create_deal":
      return { pipeline_id: "", stage_id: "", title: "", value: 0 }
    case "wait":
      return { amount: 1, unit: "hours" }
    case "condition":
      return { subject: "tag_presence", operand: "", value: "" }
    case "send_webhook":
      return { url: "", headers: {}, body_template: "" }
    case "close_conversation":
      return {}
    default:
      return {}
  }
}

// ------------------------------------------------------------
// Main builder component
// ------------------------------------------------------------

function findStepByCid(steps: BuilderStep[], cid: string): BuilderStep | null {
  for (const s of steps) {
    if (s.cid === cid) return s
    if (s.branches) {
      const foundYes = findStepByCid(s.branches.yes, cid)
      if (foundYes) return foundYes
      const foundNo = findStepByCid(s.branches.no, cid)
      if (foundNo) return foundNo
    }
  }
  return null
}

function removeStepFromList(steps: BuilderStep[], cid: string): BuilderStep[] {
  return steps
    .filter((s) => s.cid !== cid)
    .map((s) => {
      if (s.branches) {
        return {
          ...s,
          branches: {
            yes: removeStepFromList(s.branches.yes, cid),
            no: removeStepFromList(s.branches.no, cid),
          },
        }
      }
      return s
    })
}

function insertStepAtPosition(
  steps: BuilderStep[],
  parentScope: ParentScope,
  targetIndex: number,
  stepToMove: BuilderStep
): BuilderStep[] {
  if (parentScope.kind === "root") {
    const result = [...steps]
    result.splice(targetIndex, 0, stepToMove)
    return result
  }

  return steps.map((s) => {
    if (s.cid === parentScope.parentCid) {
      const yes = s.branches?.yes ?? []
      const no = s.branches?.no ?? []
      if (parentScope.branch === "yes") {
        const nextYes = [...yes]
        nextYes.splice(targetIndex, 0, stepToMove)
        return {
          ...s,
          branches: {
            yes: nextYes,
            no,
          },
        }
      } else {
        const nextNo = [...no]
        nextNo.splice(targetIndex, 0, stepToMove)
        return {
          ...s,
          branches: {
            yes,
            no: nextNo,
          },
        }
      }
    }
    if (s.branches) {
      return {
        ...s,
        branches: {
          yes: insertStepAtPosition(s.branches.yes, parentScope, targetIndex, stepToMove),
          no: insertStepAtPosition(s.branches.no, parentScope, targetIndex, stepToMove),
        },
      }
    }
    return s
  })
}


// ------------------------------------------------------------
// Canvas Position and Layout Helpers
// ------------------------------------------------------------

interface CanvasNode {
  id: string
  type: "trigger" | "step"
  step?: BuilderStep
  parentScope: ParentScope
  parentPath: StepPath
  index: number
  total: number
}

function flattenSteps(
  steps: BuilderStep[],
  parentPath: StepPath = [],
  nodes: CanvasNode[] = []
): CanvasNode[] {
  const parentScope: ParentScope =
    parentPath.length === 0
      ? { kind: "root" }
      : (() => {
          const last = parentPath[parentPath.length - 1]
          if (last.kind !== "branch") return { kind: "root" } as const
          return { kind: "branch", parentCid: last.parentCid, branch: last.branch } as const
        })()

  steps.forEach((step, idx) => {
    const path: StepPath = [
      ...parentPath,
      parentScope.kind === "root"
        ? { kind: "root", index: idx }
        : { kind: "branch", parentCid: parentScope.parentCid, branch: parentScope.branch, index: idx },
    ]
    nodes.push({
      id: step.cid,
      type: "step",
      step,
      parentScope,
      parentPath,
      index: idx,
      total: steps.length,
    })
    if (step.step_type === "condition" && step.branches) {
      const yesPath: StepPath = [
        ...path,
        { kind: "branch", parentCid: step.cid, branch: "yes", index: 0 },
      ]
      flattenSteps(step.branches.yes, yesPath, nodes)

      const noPath: StepPath = [
        ...path,
        { kind: "branch", parentCid: step.cid, branch: "no", index: 0 },
      ]
      flattenSteps(step.branches.no, noPath, nodes)
    }
  })
  return nodes
}

interface ConnectionLink {
  fromId: string
  toId: string
  label?: string
}

function getConnections(steps: BuilderStep[]): ConnectionLink[] {
  const links: ConnectionLink[] = []

  if (steps.length > 0) {
    links.push({ fromId: "trigger", toId: steps[0].cid })
  }

  function traverse(list: BuilderStep[]) {
    list.forEach((step, idx) => {
      if (idx < list.length - 1) {
        links.push({ fromId: step.cid, toId: list[idx + 1].cid })
      }
      if (step.step_type === "condition" && step.branches) {
        if (step.branches.yes.length > 0) {
          links.push({ fromId: step.cid, toId: step.branches.yes[0].cid, label: "Yes" })
        }
        if (step.branches.no.length > 0) {
          links.push({ fromId: step.cid, toId: step.branches.no[0].cid, label: "No" })
        }
        traverse(step.branches.yes)
        traverse(step.branches.no)
      }
    })
  }

  traverse(steps)
  return links
}

interface CanvasAddButton {
  id: string
  parentScope: ParentScope
  index: number
  x: number
  y: number
  label?: string
  fromId: string
}

function getCanvasAddButtons(
  steps: BuilderStep[],
  positions: Record<string, { x: number; y: number }>,
  defaultPositions: Record<string, { x: number; y: number }>
): CanvasAddButton[] {
  const buttons: CanvasAddButton[] = []

  const getPos = (id: string) => positions[id] || defaultPositions[id] || { x: 1200, y: 100 }

  if (steps.length === 0) {
    const triggerPos = getPos("trigger")
    const triggerDim = getNodeDimensions("trigger")
    buttons.push({
      id: "add-trigger-end",
      parentScope: { kind: "root" },
      index: 0,
      x: triggerPos.x + triggerDim.width / 2,
      y: triggerPos.y + triggerDim.height + 40,
      fromId: "trigger",
    })
    return buttons
  }

  function traverse(list: BuilderStep[], parentScope: ParentScope) {
    list.forEach((step, idx) => {
      const stepPos = getPos(step.cid)
      const stepDim = getNodeDimensions(step.cid, step.step_type)

      if (idx === list.length - 1) {
        buttons.push({
          id: `add-end-${step.cid}`,
          parentScope,
          index: idx + 1,
          x: stepPos.x + stepDim.width / 2,
          y: stepPos.y + stepDim.height + 40,
          fromId: step.cid,
        })
      }

      if (step.step_type === "condition" && step.branches) {
        const branchY = stepPos.y + stepDim.height + 40
        if (step.branches.yes.length === 0) {
          buttons.push({
            id: `add-yes-${step.cid}`,
            parentScope: { kind: "branch", parentCid: step.cid, branch: "yes" },
            index: 0,
            x: stepPos.x + stepDim.width / 2 - 120,
            y: branchY,
            label: "Yes",
            fromId: step.cid,
          })
        } else {
          traverse(step.branches.yes, { kind: "branch", parentCid: step.cid, branch: "yes" })
        }

        if (step.branches.no.length === 0) {
          buttons.push({
            id: `add-no-${step.cid}`,
            parentScope: { kind: "branch", parentCid: step.cid, branch: "no" },
            index: 0,
            x: stepPos.x + stepDim.width / 2 + 120,
            y: branchY,
            label: "No",
            fromId: step.cid,
          })
        } else {
          traverse(step.branches.no, { kind: "branch", parentCid: step.cid, branch: "no" })
        }
      }
    })
  }

  traverse(steps, { kind: "root" })
  return buttons
}

function getNodeDimensions(id: string, stepType?: string) {
  if (id === "trigger") {
    return { width: 320, height: 72 }
  }
  const isCondition = stepType === "condition"
  const width = isCondition ? 400 : 320
  const height = 72
  return { width, height }
}

function getConnectorAnchors(
  fromPos: { x: number; y: number },
  fromDim: { width: number; height: number },
  toPos: { x: number; y: number },
  toDim: { width: number; height: number }
) {
  const fromCenter = { x: fromPos.x + fromDim.width / 2, y: fromPos.y + fromDim.height / 2 }
  const toCenter = { x: toPos.x + toDim.width / 2, y: toPos.y + toDim.height / 2 }

  const dx = toCenter.x - fromCenter.x
  const dy = toCenter.y - fromCenter.y

  let startX = fromCenter.x
  let startY = fromCenter.y
  let endX = toCenter.x
  let endY = toCenter.y
  let direction: "left" | "right" | "top" | "bottom" = "bottom"

  if (Math.abs(dx) > Math.abs(dy)) {
    if (dx > 0) {
      startX = fromPos.x + fromDim.width
      startY = fromPos.y + fromDim.height / 2
      endX = toPos.x
      endY = toPos.y + toDim.height / 2
      direction = "right"
    } else {
      startX = fromPos.x
      startY = fromPos.y + fromDim.height / 2
      endX = toPos.x + toDim.width
      endY = toPos.y + toDim.height / 2
      direction = "left"
    }
  } else {
    if (dy > 0) {
      startX = fromPos.x + fromDim.width / 2
      startY = fromPos.y + fromDim.height
      endX = toPos.x + toDim.width / 2
      endY = toPos.y
      direction = "bottom"
    } else {
      startX = fromPos.x + fromDim.width / 2
      startY = fromPos.y
      endX = toPos.x + toDim.width / 2
      endY = toPos.y + toDim.height
      direction = "top"
    }
  }

  return { startX, startY, endX, endY, direction }
}

function getBezierPath(
  startX: number,
  startY: number,
  endX: number,
  endY: number,
  direction: "left" | "right" | "top" | "bottom"
) {
  if (direction === "left" || direction === "right") {
    const controlX = startX + (endX - startX) / 2
    return `M ${startX} ${startY} C ${controlX} ${startY}, ${controlX} ${endY}, ${endX} ${endY}`
  } else {
    const controlY = startY + (endY - startY) / 2
    return `M ${startX} ${startY} C ${startX} ${controlY}, ${endX} ${controlY}, ${endX} ${endY}`
  }
}

function computeDefaultPositionsVertical(
  steps: BuilderStep[],
  positions: Record<string, { x: number; y: number }> = {},
  startX = 1200,
  startY = 100,
  levelWidth = 460
): Record<string, { x: number; y: number }> {
  positions["trigger"] = { x: startX - 160, y: startY }

  const currentY = startY + 140

  function layoutList(list: BuilderStep[], x: number, y: number): number {
    let nextY = y
    list.forEach((step) => {
      const isCondition = step.step_type === "condition"
      const width = isCondition ? 400 : 320
      positions[step.cid] = { x: x - width / 2, y: nextY }
      if (isCondition && step.branches) {
        const yesX = x - levelWidth / 2
        const noX = x + levelWidth / 2
        const branchY = nextY + 160
        
        const yesEndY = layoutList(step.branches.yes, yesX, branchY)
        const noEndY = layoutList(step.branches.no, noX, branchY)
        
        nextY = Math.max(yesEndY, noEndY) + 120
      } else {
        nextY += 120
      }
    })
    return nextY
  }

  layoutList(steps, startX, currentY)
  return positions
}

function computeDefaultPositions(
  steps: BuilderStep[]
): Record<string, { x: number; y: number }> {
  const positions: Record<string, { x: number; y: number }> = {}
  return computeDefaultPositionsVertical(steps, positions)
}

function extractSavedPositions(initial: BuilderInitial): Record<string, { x: number; y: number }> {
  const positions: Record<string, { x: number; y: number }> = {}
  
  if (initial.trigger_config?.__canvas_position) {
    const pos = initial.trigger_config.__canvas_position as { x: number; y: number }
    if (pos && typeof pos.x === "number" && typeof pos.y === "number") {
      positions["trigger"] = pos
    }
  }

  function traverse(list: BuilderStep[]) {
    list.forEach((step) => {
      if (step.step_config?.__canvas_position) {
        const pos = step.step_config.__canvas_position as { x: number; y: number }
        if (pos && typeof pos.x === "number" && typeof pos.y === "number") {
          positions[step.cid] = pos
        }
      }
      if (step.branches) {
        traverse(step.branches.yes)
        traverse(step.branches.no)
      }
    })
  }

  traverse(initial.steps)
  return positions
}

function injectPositionsIntoSteps(
  steps: BuilderStep[],
  positions: Record<string, { x: number; y: number }>
): BuilderStep[] {
  return steps.map((s) => {
    const pos = positions[s.cid]
    const step_config = pos
      ? { ...s.step_config, __canvas_position: pos }
      : s.step_config
    return {
      ...s,
      step_config,
      branches: s.branches
        ? {
            yes: injectPositionsIntoSteps(s.branches.yes, positions),
            no: injectPositionsIntoSteps(s.branches.no, positions),
          }
        : undefined,
    }
  })
}

// ------------------------------------------------------------
// Main builder component
// ------------------------------------------------------------

export function AutomationBuilder({ initial }: { initial: BuilderInitial }) {
  const router = useRouter()
  const isEditing = !!initial.id
  const [state, setState] = useState<BuilderInitial>(initial)
  const [saving, setSaving] = useState(false)
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null)

  // Guidance states
  const [showGuidance, setShowGuidance] = useState(true)
  const [activeGuidance, setActiveGuidance] = useState<{
    type: "trigger" | "step" | "general"
    itemType: string
  }>({ type: "general", itemType: "" })

  // Layout & Canvas states
  const [isDraggingId, setIsDraggingId] = useState<string | null>(null)
  const [positions, setPositions] = useState<Record<string, { x: number; y: number }>>(() => {
    const saved = extractSavedPositions(initial)
    const defaults = computeDefaultPositions(initial.steps)
    return { ...defaults, ...saved }
  })
  const [draggedNode, setDraggedNode] = useState<{
    id: string
    startX: number
    startY: number
    initX: number
    initY: number
  } | null>(null)
  const [isPanning, setIsPanning] = useState(false)
  const panStart = React.useRef({ x: 0, y: 0, scrollLeft: 0, scrollTop: 0 })

  const canvasContainerRef = React.useRef<HTMLDivElement>(null)

  // Scroll to center initially
  useEffect(() => {
    if (canvasContainerRef.current) {
      canvasContainerRef.current.scrollLeft = 800
      canvasContainerRef.current.scrollTop = 20
    }
  }, [])

  const defaultPositions = React.useMemo(() => {
    return computeDefaultPositions(state.steps)
  }, [state.steps])

  const flatNodes = React.useMemo(() => {
    return flattenSteps(state.steps)
  }, [state.steps])

  const connections = React.useMemo(() => {
    return getConnections(state.steps)
  }, [state.steps])

  const addButtons = React.useMemo(() => {
    return getCanvasAddButtons(state.steps, positions, defaultPositions)
  }, [state.steps, positions, defaultPositions])

  const handleMouseDown = (e: React.MouseEvent, nodeId: string) => {
    const pos = positions[nodeId] || defaultPositions[nodeId] || { x: 1200, y: 100 }
    setDraggedNode({
      id: nodeId,
      startX: e.clientX,
      startY: e.clientY,
      initX: pos.x,
      initY: pos.y,
    })
    e.preventDefault()
  }

  useEffect(() => {
    if (!draggedNode) return

    const handleMouseMove = (e: MouseEvent) => {
      const dx = e.clientX - draggedNode.startX
      const dy = e.clientY - draggedNode.startY
      setPositions((prev) => ({
        ...prev,
        [draggedNode.id]: {
          x: Math.max(0, draggedNode.initX + dx),
          y: Math.max(0, draggedNode.initY + dy),
        },
      }))
    }

    const handleMouseUp = () => {
      setDraggedNode(null)
    }

    window.addEventListener("mousemove", handleMouseMove)
    window.addEventListener("mouseup", handleMouseUp)
    return () => {
      window.removeEventListener("mousemove", handleMouseMove)
      window.removeEventListener("mouseup", handleMouseUp)
    }
  }, [draggedNode])

  const handleCanvasMouseDown = (e: React.MouseEvent) => {
    if ((e.target as HTMLElement).closest(".z-10") || (e.target as HTMLElement).closest("button")) {
      return
    }
    if (!canvasContainerRef.current) return
    setIsPanning(true)
    panStart.current = {
      x: e.clientX,
      y: e.clientY,
      scrollLeft: canvasContainerRef.current.scrollLeft,
      scrollTop: canvasContainerRef.current.scrollTop,
    }
    e.preventDefault()
  }

  useEffect(() => {
    if (!isPanning) return

    const handleMouseMove = (e: MouseEvent) => {
      if (!canvasContainerRef.current) return
      const dx = e.clientX - panStart.current.x
      const dy = e.clientY - panStart.current.y
      canvasContainerRef.current.scrollLeft = panStart.current.scrollLeft - dx
      canvasContainerRef.current.scrollTop = panStart.current.scrollTop - dy
    }

    const handleMouseUp = () => {
      setIsPanning(false)
    }

    window.addEventListener("mousemove", handleMouseMove)
    window.addEventListener("mouseup", handleMouseUp)
    return () => {
      window.removeEventListener("mousemove", handleMouseMove)
      window.removeEventListener("mouseup", handleMouseUp)
    }
  }, [isPanning])

  

  function moveStepToPosition(sourceCid: string, parentScope: ParentScope, targetIndex: number) {
    setState((s) => {
      const stepToMove = findStepByCid(s.steps, sourceCid)
      if (!stepToMove) return s
      const stepsWithoutSource = removeStepFromList(s.steps, sourceCid)
      const finalSteps = insertStepAtPosition(stepsWithoutSource, parentScope, targetIndex, stepToMove)
      return { ...s, steps: finalSteps }
    })
  }

  useEffect(() => {
    if (selectedNodeId === "trigger") {
      setActiveGuidance({ type: "trigger", itemType: state.trigger_type })
    } else if (selectedNodeId) {
      const step = findStepByCid(state.steps, selectedNodeId)
      if (step) {
        setActiveGuidance({ type: "step", itemType: step.step_type })
      }
    } else {
      setActiveGuidance({ type: "general", itemType: "" })
    }
  }, [selectedNodeId, state.steps, state.trigger_type])

  function patchTop<K extends keyof BuilderInitial>(key: K, value: BuilderInitial[K]) {
    setState((s) => ({ ...s, [key]: value }))
  }

  // --- Step tree mutations (immutable) ---

  function updateStep(path: StepPath, updater: (s: BuilderStep) => BuilderStep) {
    setState((s) => ({ ...s, steps: mapAtPath(s.steps, path, updater) }))
  }

  function addStepAt(parent: ParentScope, index: number, type: AutomationStepType) {
    const node: BuilderStep = {
      cid: cid(),
      step_type: type,
      step_config: blankConfig(type),
      branches: type === "condition" ? { yes: [], no: [] } : undefined,
    }
    setState((s) => ({ ...s, steps: insertAt(s.steps, parent, index, node) }))
    setSelectedNodeId(node.cid)
  }

  function deleteStepAt(path: StepPath) {
    setState((s) => ({ ...s, steps: removeAt(s.steps, path) }))
  }

  function moveStepAt(path: StepPath, direction: -1 | 1) {
    setState((s) => ({ ...s, steps: moveAt(s.steps, path, direction) }))
  }

  async function save() {
    setSaving(true)
    try {
      const updatedSteps = injectPositionsIntoSteps(state.steps, positions)
      const updatedTriggerConfig = {
        ...state.trigger_config,
        __canvas_position: positions["trigger"] || null,
      }

      const payload = {
        name: state.name || "Untitled automation",
        description: state.description || null,
        trigger_type: state.trigger_type,
        trigger_config: updatedTriggerConfig,
        is_active: state.is_active,
        steps: toApiSteps(updatedSteps),
      }

      const res = isEditing
        ? await fetch(`/api/automations/${initial.id}`, {
            method: "PATCH",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(payload),
          })
        : await fetch(`/api/automations`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(payload),
          })

      const body = await res.json().catch(() => ({}))
      if (!res.ok) {
        const firstIssue: { path?: string; message?: string } | undefined =
          body?.issues?.[0]
        if (firstIssue?.message) {
          toast.error(firstIssue.message, {
            description: firstIssue.path ? `at ${firstIssue.path}` : undefined,
          })
        } else {
          toast.error(body?.error ?? "Save failed")
        }
        return
      }
      toast.success(isEditing ? "Automation saved" : "Automation created")
      if (!isEditing && body?.automation?.id) {
        router.replace(`/automations/${body.automation.id}/edit`)
      }
    } finally {
      setSaving(false)
    }
  }

  return (
    <LayoutContext.Provider
      value={{
        isHorizontal: false,
        isDraggingId,
        setIsDraggingId,
        moveStepToPosition,
      }}
    >
      <div className="fixed inset-0 flex flex-col bg-slate-950 text-white">
        <header className="flex flex-shrink-0 items-center gap-2 border-b border-slate-800 bg-slate-900/80 px-3 py-3 sm:gap-3 sm:px-4">
          <button
            type="button"
            onClick={() => router.push("/automations")}
            className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-md text-slate-400 transition-colors hover:bg-slate-800 hover:text-white"
            aria-label="Back to automations"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
          <input
            value={state.name}
            onChange={(e) => patchTop("name", e.target.value)}
            placeholder="Untitled automation"
            className="min-w-0 flex-1 rounded-md bg-transparent px-2 py-1 text-sm font-semibold text-white placeholder:text-slate-500 focus:bg-slate-800 focus:outline-none sm:text-base"
          />
          
          
          <div className="flex items-center gap-2 text-xs text-slate-400">
            <span className="hidden sm:inline">Active</span>
            <Switch
              checked={state.is_active}
              onCheckedChange={(v) => patchTop("is_active", !!v)}
              aria-label="Active"
            />
          </div>
          <Button
            variant="ghost"
            size="icon"
            onClick={() => setShowGuidance(!showGuidance)}
            className={cn(
              "text-slate-400 hover:text-white hover:bg-slate-800 shrink-0",
              showGuidance && "text-violet-400 hover:text-violet-300 bg-slate-800"
            )}
            title="Toggle Guidance Panel"
          >
            <BookOpen className="h-4 w-4" />
          </Button>
          <Button
            onClick={save}
            disabled={saving}
            className="bg-violet-600 text-white hover:bg-violet-700"
          >
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
            {isEditing ? "Save" : "Save Draft"}
          </Button>
        </header>

        {/* Main Workspace Area (Split Screen) */}
        <div className="flex flex-1 overflow-hidden">
          {/* Canvas Wrapper */}
          <div
            ref={canvasContainerRef}
            onMouseDown={handleCanvasMouseDown}
            className={cn(
              "relative flex-1 overflow-auto bg-slate-950 select-none cursor-grab active:cursor-grabbing",
              isPanning ? "cursor-grabbing" : ""
            )}
          >
            {/* Draggable Inner Canvas Space */}
            <div
              className="relative bg-[radial-gradient(circle,#1e293b_1px,transparent_1px)] [background-size:20px_20px]"
              style={{
                width: "2400px",
                height: "1800px",
              }}
            >
              {/* SVG Link lines overlay */}
              <svg
                className="absolute inset-0 pointer-events-none"
                style={{ width: "100%", height: "100%" }}
              >
                <defs>
                  <marker
                    id="arrow"
                    viewBox="0 0 10 10"
                    refX="6"
                    refY="5"
                    markerWidth="6"
                    markerHeight="6"
                    orient="auto-start-reverse"
                  >
                    <path d="M 0 1 L 10 5 L 0 9 z" fill="#6366f1" />
                  </marker>
                </defs>

                {/* Connection lines */}
                {connections.map((conn) => {
                  const fromPos = positions[conn.fromId] || defaultPositions[conn.fromId]
                  const toPos = positions[conn.toId] || defaultPositions[conn.toId]
                  if (!fromPos || !toPos) return null

                  const fromStep = conn.fromId === "trigger" ? null : findStepByCid(state.steps, conn.fromId)
                  const toStep = findStepByCid(state.steps, conn.toId)

                  const fromDim = getNodeDimensions(
                    conn.fromId,
                    fromStep?.step_type
                  )
                  const toDim = getNodeDimensions(
                    conn.toId,
                    toStep?.step_type
                  )

                                    const { startX, startY, endX, endY, direction } = getConnectorAnchors(fromPos, fromDim, toPos, toDim)

                  return (
                    <g key={`${conn.fromId}-${conn.toId}`}>
                      <path
                        d={getBezierPath(startX, startY, endX, endY, direction)}
                        fill="none"
                        stroke="#4338ca"
                        strokeWidth="2.5"
                        markerEnd="url(#arrow)"
                      />
                      {conn.label && (
                        <g>
                          <rect
                            x={(startX + endX) / 2 - 16}
                            y={(startY + endY) / 2 - 10}
                            width="32"
                            height="16"
                            rx="4"
                            fill="#1e1b4b"
                            stroke="#4338ca"
                            strokeWidth="1"
                          />
                          <text
                            x={(startX + endX) / 2}
                            y={(startY + endY) / 2 + 2}
                            textAnchor="middle"
                            fill={conn.label === "Yes" ? "#a78bfa" : "#f43f5e"}
                            className="text-[9px] font-extrabold uppercase select-none"
                          >
                            {conn.label}
                          </text>
                        </g>
                      )}
                    </g>
                  )
                })}

                {/* Dashed lines to terminal Add Buttons */}
                {addButtons.map((btn) => {
                  const fromPos = positions[btn.fromId] || defaultPositions[btn.fromId]
                  if (!fromPos) return null
                  const fromStep = btn.fromId === "trigger" ? null : findStepByCid(state.steps, btn.fromId)
                  const fromDim = getNodeDimensions(
                    btn.fromId,
                    fromStep?.step_type
                  )

                  const anchors = getConnectorAnchors(fromPos, fromDim, { x: btn.x - 16, y: btn.y - 16 }, { width: 32, height: 32 })

                  return (
                    <path
                      key={`dashed-${btn.id}`}
                      d={getBezierPath(anchors.startX, anchors.startY, btn.x, btn.y, anchors.direction)}
                      fill="none"
                      stroke="#475569"
                      strokeWidth="1.5"
                      strokeDasharray="4 4"
                    />
                  )
                })}
              </svg>

              {/* Render Trigger card */}
              <div
                style={{
                  position: "absolute",
                  left: `${(positions["trigger"] || defaultPositions["trigger"])?.x ?? 1040}px`,
                  top: `${(positions["trigger"] || defaultPositions["trigger"])?.y ?? 100}px`,
                }}
              >
                                <TriggerCard
                  type={state.trigger_type}
                  selected={selectedNodeId === "trigger"}
                  onClick={() => setSelectedNodeId(selectedNodeId === "trigger" ? null : "trigger")}
                  dragHandleProps={{
                    onMouseDown: (e) => handleMouseDown(e, "trigger")
                  }}
                />
              </div>

              {/* Render Step cards */}
              {flatNodes.map((node) => {
                const pos = positions[node.id] || defaultPositions[node.id]
                if (!pos) return null
                return (
                  <div
                    key={node.id}
                    style={{
                      position: "absolute",
                      left: `${pos.x}px`,
                      top: `${pos.y}px`,
                    }}
                  >
                    <StepRendererCard
                      step={node.step!}
                      selected={selectedNodeId === node.id}
                      onClick={() => setSelectedNodeId(selectedNodeId === node.id ? null : node.id)}
                      dragHandleProps={{
                        onMouseDown: (e) => handleMouseDown(e, node.id)
                      }}
                    />
                  </div>
                )
              })}

              {/* Render Midpoint Add Buttons */}
              {connections.map((conn) => {
                const fromPos = positions[conn.fromId] || defaultPositions[conn.fromId]
                const toPos = positions[conn.toId] || defaultPositions[conn.toId]
                if (!fromPos || !toPos) return null

                const fromStep = conn.fromId === "trigger" ? null : findStepByCid(state.steps, conn.fromId)
                const fromDim = getNodeDimensions(
                  conn.fromId,
                  fromStep?.step_type
                )

                                const toStep = findStepByCid(state.steps, conn.toId)
                const toDim = getNodeDimensions(conn.toId, toStep?.step_type)

                const anchors = getConnectorAnchors(fromPos, fromDim, toPos, toDim)

                const midX = (anchors.startX + anchors.endX) / 2
                const midY = (anchors.startY + anchors.endY) / 2

                let targetScope: ParentScope = { kind: "root" }
                let targetIndex = 0

                if (conn.fromId === "trigger") {
                  targetScope = { kind: "root" }
                  targetIndex = 0
                } else {
                  const fNode = flatNodes.find((n) => n.id === conn.fromId)
                  if (fNode) {
                    if (conn.label === "Yes") {
                      targetScope = { kind: "branch", parentCid: conn.fromId, branch: "yes" }
                      targetIndex = 0
                    } else if (conn.label === "No") {
                      targetScope = { kind: "branch", parentCid: conn.fromId, branch: "no" }
                      targetIndex = 0
                    } else {
                      targetScope = fNode.parentScope
                      targetIndex = fNode.index + 1
                    }
                  }
                }

                return (
                  <div
                    key={`mid-add-${conn.fromId}-${conn.toId}`}
                    style={{
                      position: "absolute",
                      left: `${midX}px`,
                      top: `${midY}px`,
                      transform: "translate(-50%, -50%)",
                      zIndex: 20,
                    }}
                  >
                    <AddButton
                      onPick={(t) => addStepAt(targetScope, targetIndex, t)}
                      onDropStep={(sourceCid) => moveStepToPosition(sourceCid, targetScope, targetIndex)}
                    />
                  </div>
                )
              })}

              {/* Render Terminal Add Buttons */}
              {addButtons.map((btn) => (
                <div
                  key={`term-add-${btn.id}`}
                  style={{
                    position: "absolute",
                    left: `${btn.x}px`,
                    top: `${btn.y}px`,
                    transform: "translate(-50%, -50%)",
                    zIndex: 20,
                  }}
                >
                  <AddButton
                    label={btn.label}
                    onPick={(t) => addStepAt(btn.parentScope, btn.index, t)}
                    onDropStep={(sourceCid) => moveStepToPosition(sourceCid, btn.parentScope, btn.index)}
                  />
                </div>
              ))}
            </div>
          </div>

          {/* Guidance Sidebar */}
          {showGuidance && (
            <GuidanceSidebar
              active={activeGuidance}
              onClose={() => setShowGuidance(false)}
            />
          )}

          {/* Right-side Settings Editor Panel */}
          {selectedNodeId && (
            <div className="fixed right-4 top-[76px] z-30 flex w-[calc(100vw-32px)] sm:w-[380px] flex-col rounded-xl border border-slate-800 bg-slate-900/95 backdrop-blur-md shadow-2xl max-h-[calc(100vh-110px)] overflow-hidden">
              {/* Panel Header */}
              <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3 bg-slate-950/40">
                <div className="flex items-center gap-2">
                  <div className="flex h-8 w-8 items-center justify-center rounded-md bg-violet-500/10 text-violet-400">
                    {selectedNodeId === "trigger" ? (
                      <Zap className="h-4 w-4" />
                    ) : (
                      (() => {
                        const step = findStepByCid(state.steps, selectedNodeId)
                        const Icon = step ? STEP_META[step.step_type]?.icon : HelpCircle
                        return <Icon className="h-4 w-4" />
                      })()
                    )}
                  </div>
                  <div>
                    <h3 className="text-sm font-medium text-white">
                      {selectedNodeId === "trigger" ? "Configure Trigger" : "Configure Step"}
                    </h3>
                    <p className="text-[10px] text-slate-500 uppercase tracking-wider">
                      {selectedNodeId === "trigger"
                        ? (TRIGGER_OPTIONS.find((o) => o.value === state.trigger_type)?.label ?? state.trigger_type)
                        : (() => {
                            const step = findStepByCid(state.steps, selectedNodeId)
                            return step ? STEP_META[step.step_type]?.label : ""
                          })()}
                    </p>
                  </div>
                </div>
                <Button
                  variant="ghost"
                  size="icon"
                  onClick={() => setSelectedNodeId(null)}
                  className="h-8 w-8 text-slate-400 hover:text-white"
                  title="Close panel"
                >
                  <X className="h-4 w-4" />
                </Button>
              </div>

              {/* Panel Content */}
              <div className="flex-1 overflow-y-auto p-4 space-y-4">
                {selectedNodeId === "trigger" ? (
                  <div className="space-y-4">
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-400">
                        Trigger type
                      </label>
                      <select
                        value={state.trigger_type}
                        onChange={(e) => patchTop("trigger_type", e.target.value as AutomationTriggerType)}
                        className="w-full rounded-md border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-white focus:border-violet-500 focus:outline-none"
                      >
                        {TRIGGER_OPTIONS.map((o) => (
                          <option key={o.value} value={o.value}>
                            {o.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    {state.trigger_type === "keyword_match" && (
                      <KeywordMatchConfig
                        config={state.trigger_config as unknown as KeywordMatchTriggerConfig}
                        onChange={(c) => patchTop("trigger_config", c)}
                      />
                    )}
                    {state.trigger_type === "tag_added" && (
                      <div>
                        <label className="mb-1 block text-xs font-medium text-slate-400">
                          Tag ID
                        </label>
                        <Input
                          placeholder="tag_id_example"
                          value={(state.trigger_config.tag_id as string) ?? ""}
                          onChange={(e) =>
                            patchTop("trigger_config", { ...state.trigger_config, tag_id: e.target.value })
                          }
                          className="bg-slate-800 text-white border-slate-700 focus-visible:ring-violet-500"
                        />
                      </div>
                    )}
                    {state.trigger_type === "time_based" && (
                      <div>
                        <label className="mb-1 block text-xs font-medium text-slate-400">
                          Schedule (Cron expression or HH:mm)
                        </label>
                        <Input
                          placeholder="e.g. 0 9 * * * or 09:00"
                          value={(state.trigger_config.schedule as string) ?? ""}
                          onChange={(e) =>
                            patchTop("trigger_config", { ...state.trigger_config, schedule: e.target.value })
                          }
                          className="bg-slate-800 text-white border-slate-700 focus-visible:ring-violet-500"
                        />
                      </div>
                    )}
                  </div>
                ) : (
                  (() => {
                    const node = flatNodes.find((n) => n.id === selectedNodeId)
                    if (!node || !node.step) return null
                    const path: StepPath = [
                      ...node.parentPath,
                      node.parentScope.kind === "root"
                        ? { kind: "root", index: node.index }
                        : { kind: "branch", parentCid: node.parentScope.parentCid, branch: node.parentScope.branch, index: node.index },
                    ]
                    return (
                      <div className="space-y-6">
                        <StepEditor
                          step={node.step}
                          onChange={(next) => updateStep(path, () => next)}
                        />

                        {/* Reordering and Actions inside the editor panel */}
                        <div className="border-t border-slate-800 pt-4 space-y-3">
                          <label className="block text-xs font-medium text-slate-500 uppercase tracking-wider">
                            Actions & Reordering
                          </label>
                          <div className="flex items-center justify-between gap-3">
                            <div className="flex gap-2">
                              <Button
                                variant="outline"
                                size="sm"
                                disabled={node.index === 0}
                                onClick={() => moveStepAt(path, -1)}
                                className="border-slate-800 bg-slate-900 text-slate-300 hover:bg-slate-800"
                              >
                                <ArrowUp className="h-3.5 w-3.5 mr-1" />
                                Move Up
                              </Button>
                              <Button
                                variant="outline"
                                size="sm"
                                disabled={node.index === node.total - 1}
                                onClick={() => moveStepAt(path, 1)}
                                className="border-slate-800 bg-slate-900 text-slate-300 hover:bg-slate-800"
                              >
                                <ArrowDown className="h-3.5 w-3.5 mr-1" />
                                Move Down
                              </Button>
                            </div>
                            <Button
                              variant="destructive"
                              size="sm"
                              onClick={() => {
                                deleteStepAt(path)
                                setSelectedNodeId(null)
                              }}
                            >
                              <Trash2 className="h-3.5 w-3.5 mr-1" />
                              Delete
                            </Button>
                          </div>
                        </div>
                      </div>
                    )
                  })()
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </LayoutContext.Provider>
  )
}

// ------------------------------------------------------------
// Canvas Card and Step Components
// ------------------------------------------------------------

function StepRendererCard({
  step,
  selected,
  onClick,
  dragHandleProps,
}: {
  step: BuilderStep
  selected: boolean
  onClick: () => void
  dragHandleProps: { onMouseDown: (e: React.MouseEvent) => void }
}) {
  const meta = STEP_META[step.step_type]
  const Icon = meta.icon
  const isCondition = step.step_type === "condition"

  const width = isCondition
    ? "w-full max-w-[400px] sm:w-[400px]"
    : "w-full max-w-[320px] sm:w-80"

  return (
    <div className={cn("z-10 flex flex-col", width)}>
      <div
        className={cn(
          "rounded-lg border border-l-4 bg-slate-900 shadow-lg transition-all duration-200 hover:border-slate-700",
          selected
            ? "border-slate-700 ring-2 ring-violet-500 shadow-[0_0_15px_rgba(139,92,246,0.25)]"
            : "border-slate-800",
          meta.border
        )}
      >
        <button
          type="button"
          onClick={onClick}
          className="flex w-full items-center gap-3 px-4 py-3 text-left"
        >
          <div
            {...dragHandleProps}
            className="cursor-grab active:cursor-grabbing p-1 -ml-1 mr-1 shrink-0"
            onClick={(e) => e.stopPropagation()}
          >
            <GripVertical className="h-4 w-4 text-slate-500" />
          </div>
          <div className="flex h-8 w-8 items-center justify-center rounded-md bg-slate-800 text-slate-300">
            <Icon className="h-4 w-4" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-[11px] uppercase tracking-wide text-slate-400">
              {isCondition ? "Condition" : step.step_type === "wait" ? "Wait" : "Action"}
            </div>
            <div className="truncate text-sm font-medium text-white">{meta.label}</div>
            <div className="truncate text-[11px] text-slate-500">{previewFor(step)}</div>
          </div>
          <ChevronRight
            className={cn("h-4 w-4 text-slate-400 transition-transform shrink-0", selected && "text-violet-400 rotate-90")}
          />
        </button>
      </div>
    </div>
  )
}


function AddButton({
  onPick,
  onDropStep,
  label,
}: {
  onPick: (t: AutomationStepType) => void
  onDropStep?: (sourceCid: string) => void
  label?: string
}) {
  const [isDragOver, setIsDragOver] = useState(false)

  return (
    <div
      onDragOver={(e) => {
        if (onDropStep) {
          e.preventDefault()
          setIsDragOver(true)
          e.dataTransfer.dropEffect = "move"
        }
      }}
      onDragLeave={() => setIsDragOver(false)}
      onDrop={(e) => {
        if (onDropStep) {
          e.preventDefault()
          setIsDragOver(false)
          const sourceCid = e.dataTransfer.getData("text/plain")
          if (sourceCid) {
            onDropStep(sourceCid)
          }
        }
      }}
      className={cn(
        "relative flex items-center justify-center transition-all duration-200 select-none",
        isDragOver && "scale-125"
      )}
    >
      <DropdownMenu>
        <DropdownMenuTrigger
          className={cn(
            "flex h-8 w-8 items-center justify-center rounded-full border-2 border-dashed bg-slate-950 text-slate-400 transition-all hover:border-violet-500 hover:bg-violet-500/10 hover:text-violet-400 data-[popup-open]:border-violet-500 data-[popup-open]:bg-violet-500/20 data-[popup-open]:text-violet-400",
            isDragOver
              ? "border-violet-500 bg-violet-500/20 text-violet-400 scale-110 shadow-[0_0_10px_rgba(139,92,246,0.3)]"
              : "border-slate-700"
          )}
          aria-label="Add step"
        >
          <Plus className="h-4 w-4" />
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="start"
          className="max-h-80 min-w-56 overflow-y-auto border-slate-700 bg-slate-900"
        >
          {ADDABLE_STEPS.map((t) => {
            const Icon = STEP_META[t].icon
            return (
              <DropdownMenuItem key={t} onClick={() => onPick(t)}>
                <Icon className="h-4 w-4 mr-2" />
                {STEP_META[t].label}
              </DropdownMenuItem>
            )
          })}
        </DropdownMenuContent>
      </DropdownMenu>
      {label && (
        <span className="absolute left-10 text-[10px] font-bold uppercase text-slate-400 pointer-events-none select-none bg-slate-950 px-1 py-0.5 rounded border border-slate-800">
          {label}
        </span>
      )}
    </div>
  )
}
// ------------------------------------------------------------
// Trigger card component
// ------------------------------------------------------------

function TriggerCard({
  type,
  selected,
  onClick,
  dragHandleProps,
}: {
  type: AutomationTriggerType
  selected: boolean
  onClick: () => void
  dragHandleProps: { onMouseDown: (e: React.MouseEvent) => void }
}) {
  return (
    <div className="z-10 w-full max-w-[320px] sm:w-80 transition-all duration-200">
      <div
        className={cn(
          "rounded-lg border border-l-4 border-l-blue-500 bg-slate-900 shadow-lg transition-all duration-200 hover:border-slate-700",
          selected
            ? "border-slate-700 ring-2 ring-violet-500 shadow-[0_0_15px_rgba(139,92,246,0.25)]"
            : "border-slate-800"
        )}
      >
        <button
          type="button"
          onClick={onClick}
          className="flex w-full items-center gap-3 px-4 py-3 text-left"
        >
          <div
            {...dragHandleProps}
            className="cursor-grab active:cursor-grabbing p-1 -ml-1 mr-1 shrink-0"
            onClick={(e) => e.stopPropagation()}
          >
            <GripVertical className="h-4 w-4 text-slate-500" />
          </div>
          <div className="flex h-8 w-8 items-center justify-center rounded-md bg-blue-500/10 text-blue-400">
            <Zap className="h-4 w-4" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-[11px] uppercase tracking-wide text-blue-300">Trigger</div>
            <div className="truncate text-sm font-medium text-white">
              {TRIGGER_OPTIONS.find((o) => o.value === type)?.label ?? type}
            </div>
          </div>
          <ChevronRight
            className={cn("h-4 w-4 text-slate-400 transition-transform shrink-0", selected && "text-violet-400 rotate-90")}
          />
        </button>
      </div>
    </div>
  )
}

function KeywordMatchConfig({
  config,
  onChange,
}: {
  config: KeywordMatchTriggerConfig
  onChange: (c: Record<string, unknown>) => void
}) {
  const keywords = React.useMemo(() => config?.keywords ?? [], [config?.keywords])
  const [inputValue, setInputValue] = React.useState("")
  const hasInitialized = React.useRef(false)

  // Initialize input value once from props on mount
  React.useEffect(() => {
    if (!hasInitialized.current && keywords.length > 0) {
      setInputValue(keywords.join(", "))
      hasInitialized.current = true
    }
  }, [keywords])

  return (
    <div className="space-y-2">
      <div>
        <label className="mb-1 block text-xs font-medium text-slate-400">
          Keywords (comma-separated)
        </label>
        <Input
          value={inputValue}
          onChange={(e) => {
            const val = e.target.value
            setInputValue(val)
            onChange({
              ...config,
              keywords: val
                .split(",")
                .map((s) => s.trim())
                .filter(Boolean),
            })
          }}
          className="bg-slate-800 text-white"
        />
      </div>
      <div>
        <label className="mb-1 block text-xs font-medium text-slate-400">
          Match type
        </label>
        <select
          value={config?.match_type ?? "contains"}
          onChange={(e) => onChange({ ...config, match_type: e.target.value as "exact" | "contains" })}
          className="w-full rounded-md border border-slate-700 bg-slate-800 px-2 py-1.5 text-sm text-white focus:outline-none"
        >
          <option value="contains">Contains</option>
          <option value="exact">Exact</option>
        </select>
      </div>
    </div>
  )
}

// ------------------------------------------------------------
// ------------------------------------------------------------

function StepEditor({
  step,
  onChange,
}: {
  step: BuilderStep
  onChange: (s: BuilderStep) => void
}) {
  const cfg = step.step_config
  const set = (patch: Record<string, unknown>) =>
    onChange({ ...step, step_config: { ...cfg, ...patch } })

  switch (step.step_type) {
    case "send_message":
      return (
        <FieldBlock label="Message text">
          <Textarea
            value={(cfg.text as string) ?? ""}
            onChange={(e) => set({ text: e.target.value })}
            placeholder="Hi! Thanks for reaching out…"
            className="min-h-24 bg-slate-800 text-white"
          />
        </FieldBlock>
      )
    case "send_template":
      return <SendTemplateEditorFields cfg={cfg} set={set} />
    case "add_tag":
    case "remove_tag":
      return (
        <FieldBlock label="Tag id">
          <Input
            value={(cfg.tag_id as string) ?? ""}
            onChange={(e) => set({ tag_id: e.target.value })}
            className="bg-slate-800 text-white"
          />
        </FieldBlock>
      )
    case "assign_conversation":
      return (
        <>
          <FieldBlock label="Mode">
            <select
              value={(cfg.mode as string) ?? "round_robin"}
              onChange={(e) => set({ mode: e.target.value })}
              className="w-full rounded-md border border-slate-700 bg-slate-800 px-2 py-1.5 text-sm text-white"
            >
              <option value="round_robin">Round-robin</option>
              <option value="specific">Specific agent</option>
            </select>
          </FieldBlock>
          {cfg.mode === "specific" && (
            <FieldBlock label="Agent id">
              <Input
                value={(cfg.agent_id as string) ?? ""}
                onChange={(e) => set({ agent_id: e.target.value })}
                className="bg-slate-800 text-white"
              />
            </FieldBlock>
          )}
        </>
      )
    case "update_contact_field":
      return (
        <>
          <FieldBlock label="Field">
            <select
              value={(cfg.field as string) ?? "name"}
              onChange={(e) => set({ field: e.target.value })}
              className="w-full rounded-md border border-slate-700 bg-slate-800 px-2 py-1.5 text-sm text-white"
            >
              <option value="name">Name</option>
              <option value="email">Email</option>
              <option value="company">Company</option>
            </select>
          </FieldBlock>
          <FieldBlock label="Value">
            <Input
              value={(cfg.value as string) ?? ""}
              onChange={(e) => set({ value: e.target.value })}
              className="bg-slate-800 text-white"
            />
          </FieldBlock>
        </>
      )
    case "create_deal":
      return (
        <>
          <FieldBlock label="Pipeline id">
            <Input
              value={(cfg.pipeline_id as string) ?? ""}
              onChange={(e) => set({ pipeline_id: e.target.value })}
              className="bg-slate-800 text-white"
            />
          </FieldBlock>
          <FieldBlock label="Stage id">
            <Input
              value={(cfg.stage_id as string) ?? ""}
              onChange={(e) => set({ stage_id: e.target.value })}
              className="bg-slate-800 text-white"
            />
          </FieldBlock>
          <FieldBlock label="Title">
            <Input
              value={(cfg.title as string) ?? ""}
              onChange={(e) => set({ title: e.target.value })}
              className="bg-slate-800 text-white"
            />
          </FieldBlock>
          <FieldBlock label="Value">
            <Input
              type="number"
              value={(cfg.value as number) ?? 0}
              onChange={(e) => set({ value: Number(e.target.value) })}
              className="bg-slate-800 text-white"
            />
          </FieldBlock>
        </>
      )
    case "wait":
      return (
        <div className="grid grid-cols-2 gap-2">
          <FieldBlock label="Amount">
            <Input
              type="number"
              min={1}
              value={(cfg.amount as number) ?? 1}
              onChange={(e) => set({ amount: Math.max(1, Number(e.target.value)) })}
              className="bg-slate-800 text-white"
            />
          </FieldBlock>
          <FieldBlock label="Unit">
            <select
              value={(cfg.unit as string) ?? "hours"}
              onChange={(e) => set({ unit: e.target.value })}
              className="w-full rounded-md border border-slate-700 bg-slate-800 px-2 py-1.5 text-sm text-white"
            >
              <option value="minutes">Minutes</option>
              <option value="hours">Hours</option>
              <option value="days">Days</option>
            </select>
          </FieldBlock>
        </div>
      )
    case "condition":
      return (
        <>
          <FieldBlock label="Subject">
            <select
              value={(cfg.subject as string) ?? "tag_presence"}
              onChange={(e) => set({ subject: e.target.value })}
              className="w-full rounded-md border border-slate-700 bg-slate-800 px-2 py-1.5 text-sm text-white"
            >
              <option value="tag_presence">Tag presence</option>
              <option value="contact_field">Contact field</option>
              <option value="message_content">Message content</option>
              <option value="time_of_day">Time of day</option>
            </select>
          </FieldBlock>
          <FieldBlock label="Operand">
            <Input
              placeholder={
                cfg.subject === "time_of_day"
                  ? "HH:mm-HH:mm"
                  : cfg.subject === "contact_field"
                  ? "name / email / company"
                  : cfg.subject === "tag_presence"
                  ? "tag id"
                  : ""
              }
              value={(cfg.operand as string) ?? ""}
              onChange={(e) => set({ operand: e.target.value })}
              className="bg-slate-800 text-white"
            />
          </FieldBlock>
          {(cfg.subject === "contact_field" || cfg.subject === "message_content") && (
            <FieldBlock label="Value">
              <Input
                value={(cfg.value as string) ?? ""}
                onChange={(e) => set({ value: e.target.value })}
                className="bg-slate-800 text-white"
              />
            </FieldBlock>
          )}
        </>
      )
    case "send_webhook":
      return (
        <>
          <FieldBlock label="URL">
            <Input
              value={(cfg.url as string) ?? ""}
              onChange={(e) => set({ url: e.target.value })}
              className="bg-slate-800 text-white"
            />
          </FieldBlock>
          <FieldBlock label="Body template (JSON)">
            <Textarea
              value={(cfg.body_template as string) ?? ""}
              onChange={(e) => set({ body_template: e.target.value })}
              className="min-h-20 bg-slate-800 font-mono text-xs text-white"
            />
          </FieldBlock>
        </>
      )
    case "close_conversation":
      return (
        <p className="text-xs text-slate-400">
          No configuration needed.
        </p>
      )
    default:
      return null
  }
}

function SendTemplateEditorFields({
  cfg,
  set,
}: {
  cfg: Record<string, unknown>
  set: (patch: Record<string, unknown>) => void
}) {
  const [templates, setTemplates] = useState<MessageTemplate[]>([])
  const [loading, setLoading] = useState(true)
  const [manual, setManual] = useState(false)

  useEffect(() => {
    async function load() {
      try {
        const supabase = createClient()
        const { data } = await supabase
          .from("message_templates")
          .select("*")
          .order("name", { ascending: true })
        if (data) setTemplates(data)
      } catch (err) {
        console.warn("Failed to load templates in builder:", err)
      } finally {
        setLoading(false)
      }
    }
    load()
  }, [])

  // If a template is not in the fetched list (e.g. they loaded an old automation
  // or customized it), default to manual input so they don't lose their data.
  useEffect(() => {
    if (!loading && templates.length > 0 && cfg.template_name) {
      const exists = templates.some((t) => t.name === cfg.template_name)
      if (!exists) {
        setManual(true)
      }
    }
  }, [loading, templates, cfg.template_name])

  const selectedTemplate = templates.find((t) => t.name === cfg.template_name)
  const bodyText = selectedTemplate?.body_text || ""
  const isDocumentHeader = selectedTemplate?.header_type === "document"

  // Parse parameters count from bodyText, e.g. {{1}}, {{2}}...
  const getPlaceholderCount = (text: string) => {
    const matches = text.match(/\{\{(\d+)\}\}/g)
    if (!matches) return 0
    const nums = matches.map(m => parseInt(m.replace(/[\{\}]/g, ''), 10))
    return Math.max(...nums, 0)
  }

  const paramCount = getPlaceholderCount(bodyText)
  const vars = (cfg.variables as Record<string, string>) || {}
  const setVar = (key: string, val: string) => {
    set({ variables: { ...vars, [key]: val } })
  }

  return (
    <>
      <FieldBlock label="Template">
        <div className="flex flex-col gap-2">
          {!manual ? (
            <select
              value={(cfg.template_name as string) ?? ""}
              onChange={(e) => {
                const name = e.target.value
                const match = templates.find((t) => t.name === name)
                set({
                  template_name: name,
                  language: match?.language ?? "en_US",
                })
              }}
              disabled={loading}
              className="w-full rounded-md border border-slate-700 bg-slate-800 px-2 py-1.5 text-sm text-white disabled:opacity-50"
            >
              <option value="">
                {loading ? "Loading templates..." : "-- Select a template --"}
              </option>
              {templates.map((t) => (
                <option key={t.id} value={t.name}>
                  {t.name} ({t.language ?? "en_US"})
                </option>
              ))}
            </select>
          ) : (
            <Input
              value={(cfg.template_name as string) ?? ""}
              onChange={(e) => set({ template_name: e.target.value })}
              placeholder="e.g. hello_world"
              className="bg-slate-800 text-white"
            />
          )}

          <button
            type="button"
            onClick={() => setManual(!manual)}
            className="self-start text-[11px] text-violet-400 hover:text-violet-300"
          >
            {manual ? "Select from approved templates" : "Enter template name manually"}
          </button>
        </div>
      </FieldBlock>

      <FieldBlock label="Language">
        <Input
          value={(cfg.language as string) ?? ""}
          onChange={(e) => set({ language: e.target.value })}
          placeholder="e.g. en_US"
          className="bg-slate-800 text-white"
        />
      </FieldBlock>

      {(manual || isDocumentHeader) && (
        <>
          <FieldBlock label="Header Document URL (Optional)">
            <Input
              value={(cfg.header_document_url as string) ?? ""}
              onChange={(e) => set({ header_document_url: e.target.value })}
              placeholder="e.g. {{ vars.url }}"
              className="bg-slate-800 text-white"
            />
          </FieldBlock>

          <FieldBlock label="Header Document Filename (Optional)">
            <Input
              value={(cfg.header_document_filename as string) ?? ""}
              onChange={(e) => set({ header_document_filename: e.target.value })}
              placeholder="e.g. Statement.pdf"
              className="bg-slate-800 text-white"
            />
          </FieldBlock>
        </>
      )}

      {bodyText && (
        <div className="my-3 rounded-md bg-slate-950 p-3 text-xs border border-slate-800">
          <div className="font-semibold text-slate-300 mb-1">Body Preview:</div>
          <p className="whitespace-pre-wrap text-slate-400 font-mono leading-relaxed">{bodyText}</p>
        </div>
      )}

      {!manual && paramCount > 0 && (
        <div className="space-y-2 mt-2">
          <div className="text-xs font-semibold text-slate-400">Template Variables</div>
          {Array.from({ length: paramCount }).map((_, idx) => {
            const key = String(idx + 1)
            return (
              <FieldBlock key={key} label={`Body Parameter {{${key}}}`}>
                <Input
                  value={vars[key] ?? ""}
                  onChange={(e) => setVar(key, e.target.value)}
                  placeholder={`Value for parameter ${key}`}
                  className="bg-slate-800 text-white"
                />
              </FieldBlock>
            )
          })}
        </div>
      )}

      {manual && (
        <div className="space-y-2 mt-2">
          <div className="text-xs font-semibold text-slate-400">Template Variables</div>
          {Object.keys(vars).sort((a, b) => Number(a) - Number(b)).map((key) => (
            <div key={key} className="flex gap-2 items-center mb-2">
              <span className="text-xs text-slate-400 min-w-16">Param {key}:</span>
              <Input
                value={vars[key] ?? ""}
                onChange={(e) => setVar(key, e.target.value)}
                placeholder="Value"
                className="bg-slate-800 text-white flex-1"
              />
              <button
                type="button"
                onClick={() => {
                  const copy = { ...vars }
                  delete copy[key]
                  set({ variables: copy })
                }}
                className="text-red-400 hover:text-red-300 text-xs"
              >
                Remove
              </button>
            </div>
          ))}
          <button
            type="button"
            onClick={() => {
              const nextKey = String(Object.keys(vars).length + 1)
              setVar(nextKey, "")
            }}
            className="text-xs text-violet-400 hover:text-violet-300 mt-1"
          >
            + Add template variable
          </button>
        </div>
      )}
    </>
  )
}

function FieldBlock({
  label,
  children,
}: {
  label: string
  children: React.ReactNode
}) {
  return (
    <div className="mb-2 last:mb-0">
      <label className="mb-1 block text-xs font-medium text-slate-400">{label}</label>
      {children}
    </div>
  )
}

function previewFor(step: BuilderStep): string {
  switch (step.step_type) {
    case "send_message":
      return (step.step_config.text as string) || "no text yet"
    case "send_template":
      return (step.step_config.template_name as string) || "pick a template"
    case "wait":
      return `${step.step_config.amount ?? "?"} ${step.step_config.unit ?? ""}`
    case "condition":
      return `when ${step.step_config.subject ?? "?"}`
    case "send_webhook":
      return (step.step_config.url as string) || "no url"
    default:
      return ""
  }
}

// ------------------------------------------------------------
// Tree mutation helpers
// ------------------------------------------------------------

function insertAt(
  steps: BuilderStep[],
  parent: ParentScope,
  index: number,
  node: BuilderStep,
): BuilderStep[] {
  if (parent.kind === "root") {
    const copy = [...steps]
    copy.splice(index, 0, node)
    return copy
  }
  return steps.map((s) => {
    if (s.cid !== parent.parentCid || !s.branches) return s
    const list = [...s.branches[parent.branch]]
    list.splice(index, 0, node)
    return { ...s, branches: { ...s.branches, [parent.branch]: list } }
  })
}

function mapAtPath(
  steps: BuilderStep[],
  path: StepPath,
  updater: (s: BuilderStep) => BuilderStep,
): BuilderStep[] {
  if (path.length === 0) return steps
  const head = path[0]
  const rest = path.slice(1)

  if (head.kind === "root") {
    return steps.map((s, i) => {
      if (i !== head.index) return s
      return rest.length === 0
        ? updater(s)
        : { ...s, branches: walkBranches(s.branches, rest, updater) }
    })
  }
  return steps.map((s) => {
    if (s.cid !== head.parentCid || !s.branches) return s
    const bucket = s.branches[head.branch]
    const updated = bucket.map((child, i) => {
      if (i !== head.index) return child
      return rest.length === 0
        ? updater(child)
        : { ...child, branches: walkBranches(child.branches, rest, updater) }
    })
    return { ...s, branches: { ...s.branches, [head.branch]: updated } }
  })
}

function walkBranches(
  branches: BuilderStep["branches"],
  path: StepPath,
  updater: (s: BuilderStep) => BuilderStep,
): BuilderStep["branches"] {
  if (!branches) return branches
  const head = path[0]
  if (head.kind !== "branch") return branches
  const bucket = branches[head.branch]
  const rest = path.slice(1)
  const updated = bucket.map((child, i) => {
    if (i !== head.index) return child
    return rest.length === 0
      ? updater(child)
      : { ...child, branches: walkBranches(child.branches, rest, updater) }
  })
  return { ...branches, [head.branch]: updated }
}

function removeAt(steps: BuilderStep[], path: StepPath): BuilderStep[] {
  if (path.length === 0) return steps
  const head = path[0]
  const rest = path.slice(1)
  if (head.kind === "root") {
    if (rest.length === 0) return steps.filter((_, i) => i !== head.index)
    return steps.map((s, i) =>
      i !== head.index ? s : { ...s, branches: removeFromBranches(s.branches, rest) },
    )
  }
  return steps.map((s) => {
    if (s.cid !== head.parentCid || !s.branches) return s
    const bucket = s.branches[head.branch]
    const next =
      rest.length === 0
        ? bucket.filter((_, i) => i !== head.index)
        : bucket.map((child, i) =>
            i !== head.index
              ? child
              : { ...child, branches: removeFromBranches(child.branches, rest) },
          )
    return { ...s, branches: { ...s.branches, [head.branch]: next } }
  })
}

function removeFromBranches(
  branches: BuilderStep["branches"],
  path: StepPath,
): BuilderStep["branches"] {
  if (!branches) return branches
  const head = path[0]
  if (head.kind !== "branch") return branches
  const rest = path.slice(1)
  const bucket = branches[head.branch]
  const next =
    rest.length === 0
      ? bucket.filter((_, i) => i !== head.index)
      : bucket.map((child, i) =>
          i !== head.index
            ? child
            : { ...child, branches: removeFromBranches(child.branches, rest) },
        )
  return { ...branches, [head.branch]: next }
}

function moveAt(
  steps: BuilderStep[],
  path: StepPath,
  direction: -1 | 1,
): BuilderStep[] {
  if (path.length === 0) return steps
  const head = path[0]
  const rest = path.slice(1)
  const swap = <T,>(arr: T[], i: number) => {
    const j = i + direction
    if (j < 0 || j >= arr.length) return arr
    const copy = [...arr]
    ;[copy[i], copy[j]] = [copy[j], copy[i]]
    return copy
  }
  if (head.kind === "root") {
    if (rest.length === 0) return swap(steps, head.index)
    return steps.map((s, i) =>
      i !== head.index ? s : { ...s, branches: moveInBranches(s.branches, rest, direction) },
    )
  }
  return steps.map((s) => {
    if (s.cid !== head.parentCid || !s.branches) return s
    const bucket = s.branches[head.branch]
    const next = rest.length === 0 ? swap(bucket, head.index) : bucket
    return { ...s, branches: { ...s.branches, [head.branch]: next } }
  })
}

function moveInBranches(
  branches: BuilderStep["branches"],
  path: StepPath,
  direction: -1 | 1,
): BuilderStep["branches"] {
  if (!branches) return branches
  const head = path[0]
  if (head.kind !== "branch") return branches
  const rest = path.slice(1)
  const bucket = branches[head.branch]
  const swap = <T,>(arr: T[], i: number) => {
    const j = i + direction
    if (j < 0 || j >= arr.length) return arr
    const copy = [...arr]
    ;[copy[i], copy[j]] = [copy[j], copy[i]]
    return copy
  }
  const next = rest.length === 0 ? swap(bucket, head.index) : bucket
  return { ...branches, [head.branch]: next }
}

// ------------------------------------------------------------
// Serialize builder tree → API payload (flattened shape)
// ------------------------------------------------------------

interface ApiStep {
  step_type: string
  step_config: Record<string, unknown>
  branches?: { yes?: ApiStep[]; no?: ApiStep[] }
}

export function toApiSteps(steps: BuilderStep[]): ApiStep[] {
  return steps.map((s) => ({
    step_type: s.step_type,
    step_config: s.step_config,
    branches: s.branches
      ? { yes: toApiSteps(s.branches.yes), no: toApiSteps(s.branches.no) }
      : undefined,
  }))
}

/**
 * Convert server-returned step tree (from loadStepsTree) into the
 * builder-local shape with client ids.
 */
export interface ServerStepNode {
  id: string
  step_type: string
  step_config: Record<string, unknown>
  branches: { yes: ServerStepNode[]; no: ServerStepNode[] }
}

export function fromServerSteps(nodes: ServerStepNode[]): BuilderStep[] {
  return nodes.map((n) => ({
    cid: cid(),
    step_type: n.step_type as AutomationStepType,
    step_config: n.step_config ?? {},
    branches:
      n.step_type === "condition"
        ? {
            yes: fromServerSteps(n.branches?.yes ?? []),
            no: fromServerSteps(n.branches?.no ?? []),
          }
        : undefined,
  }))
}
