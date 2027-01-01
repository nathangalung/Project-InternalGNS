import { timeline } from "@/components/shared/HistoryTimeline"
import { ui } from "@/lib/ui"

// Wizard page and step classes.
export const wizardClasses = {
  // Wraps below 640px
  headerSection: "flex w-full flex-wrap items-end justify-between gap-4",
  headerLeft: "flex min-w-0 flex-col gap-2",
  // Buttons split the row on phones
  headerActions: "flex items-center gap-3 max-sm:w-full max-sm:*:flex-1",

  stepContent: "flex w-full flex-col gap-5",
  sectionHeader: "flex flex-wrap items-center justify-between gap-3",
  // Section buttons stack on phones
  sectionActions: "flex flex-wrap items-center gap-2.5 max-sm:w-full max-sm:*:w-full",
  sectionTitle: ui.sectionTitle,
}

// Interim aliases until HistoryTimeline migration.
export {
  timelineAction,
  timelineDate,
  timelineDot,
} from "@/components/shared/HistoryTimeline"
export const historyClasses = {
  historyCard: timeline.card,
  timeline: timeline.list,
  timelineItem: timeline.item,
}
