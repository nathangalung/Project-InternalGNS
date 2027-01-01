// Shared tailwind class recipes.
import { tv } from "./class-names"

const solidPrimary =
  "bg-primary-900 text-white hover:bg-primary-800 disabled:bg-dark-200 disabled:text-dark-600"

// Contrast-checked focus ring, never animated.
export const focusRing = tv({
  base: "focus-visible:outline-none focus-visible:transition-none focus-visible:ring-2",
  variants: {
    tone: {
      light:
        "focus-visible:ring-primary-600 focus-visible:ring-offset-2 focus-visible:ring-offset-white",
      inset: "focus-visible:ring-inset focus-visible:ring-primary-600",
      dark: "focus-visible:ring-primary-400 focus-visible:ring-offset-2 focus-visible:ring-offset-dark-900",
    },
  },
  defaultVariants: { tone: "light" },
})

const ring = focusRing()
const ringInset = focusRing({ tone: "inset" })

// The border carries the 3:1 contrast.
const fieldFocus = "focus:border-primary-600 focus:ring-3 focus:ring-primary-100"

// Disabled form control treatment.
const disabledField = "disabled:cursor-not-allowed disabled:bg-dark-50 disabled:opacity-60"

// Shared height for every single-line control.
export const controlHeight = "min-h-10 max-sm:min-h-11"

// Page scaffold, a 24px gap.
const page = tv({
  slots: {
    content: "flex flex-1 flex-col gap-5 p-[clamp(1rem,3vw,2rem)]",
    header: "flex items-center justify-between max-sm:flex-col max-sm:items-start max-sm:gap-3",
    actions: "flex items-center max-sm:w-full max-sm:flex-wrap",
    title: "text-2xl font-semibold text-dark-900",
    panel: "rounded-lg border border-dark-200 bg-white p-5",
    sectionTitle: "text-base font-semibold text-dark-900",
  },
  variants: {
    tight: { true: { actions: "gap-2.5" }, false: { actions: "gap-3" } },
  },
  defaultVariants: { tight: false },
})

// Border on all variants keeps heights equal.
export const button = tv({
  base: [
    "inline-flex min-h-10 items-center justify-center gap-2 rounded-md border py-2 text-sm transition disabled:cursor-not-allowed",
    ring,
  ],
  variants: {
    variant: {
      primary: ["border-transparent px-4 font-semibold", solidPrimary],
      outline:
        "border-dark-300 bg-white px-4 font-semibold text-dark-900 hover:border-dark-400 hover:bg-dark-50 disabled:opacity-50",
    },
  },
  defaultVariants: { variant: "primary" },
})

// Modal footer button, 44px.
const modalButton = tv({
  base: [
    "inline-flex items-center justify-center gap-2 min-h-10 rounded-md px-5 py-2 text-sm font-semibold transition",
    ring,
  ],
  variants: {
    variant: {
      cancel: "text-dark-600 hover:bg-dark-100",
      submit: [solidPrimary, "disabled:cursor-not-allowed"],
    },
  },
  defaultVariants: { variant: "submit" },
})

// Table row icon button.
const iconAction = tv({
  base: [
    "inline-flex items-center rounded-sm p-1 text-dark-600 transition hover:bg-dark-100 hover:text-primary-700",
    ring,
  ],
})

// Entity detail link.
export const entityLink = tv({
  base: ["rounded-sm underline-offset-2", ring],
  variants: {
    tone: {
      default:
        "text-primary-700 underline decoration-primary-700/30 transition-colors hover:text-primary-800 hover:decoration-primary-800",
      muted: "text-inherit no-underline transition-colors hover:text-primary-700 hover:underline",
    },
  },
  defaultVariants: { tone: "default" },
})

// Form field parts, from legacy ca-*.
export const field = tv({
  slots: {
    root: "flex flex-col gap-2",
    label: "text-sm font-semibold leading-5 text-dark-900",
    input: [
      `${controlHeight} w-full rounded-md border border-control bg-white px-3 py-2 text-sm text-dark-900 outline-none transition placeholder:text-dark-500`,
      fieldFocus,
    ],
    selectTrigger: [
      `${controlHeight} flex w-full items-center justify-between rounded-md border border-control bg-white px-3 py-2 font-sans text-sm font-normal text-dark-900 outline-none transition-[border-color] duration-200`,
      fieldFocus,
      disabledField,
    ],
    row2: "grid grid-cols-1 gap-6 sm:grid-cols-2",
    // The code column fits 6 digits.
    codeName: "grid grid-cols-1 gap-4 sm:grid-cols-[9rem_minmax(0,1fr)]",
    error: "m-0 text-[13px] text-error",
  },
})

// Prefixed input group, from ca-phone-*.
const prefixField = tv({
  slots: {
    wrap: [
      `${controlHeight} flex overflow-hidden rounded-md border border-control bg-white transition focus-within:border-primary-600 focus-within:ring-3 focus-within:ring-primary-100`,
      // The wrap shows the inner disabled state.
      "has-disabled:cursor-not-allowed has-disabled:bg-dark-50 has-disabled:opacity-60",
    ],
    label:
      "flex items-center whitespace-nowrap border-r border-dark-300 px-3 text-sm font-medium text-dark-600",
    input: [
      "min-w-0 flex-1 border-0 bg-transparent px-3 font-sans text-sm text-dark-900 outline-none placeholder:text-dark-500",
      "disabled:cursor-not-allowed",
    ],
  },
})

// List table parts, from legacy .tbl-*.
const table = tv({
  slots: {
    wrap: "overflow-x-auto rounded-lg border border-dark-200 bg-white [container-type:inline-size]",
    headRow: "bg-dark-50",
    th: "px-4 py-3 text-center align-middle text-[13px] font-semibold whitespace-nowrap text-dark-600",
    tr: "border-t border-dark-200 hover:bg-dark-50",
    td: "px-4 py-3 align-middle text-sm text-dark-700",
  },
  variants: {
    align: {
      start: {},
      // Figures line up by digit.
      number: { td: "text-right tabular-nums whitespace-nowrap" },
    },
    // Wide tables that must fit
    tight: { true: { th: "px-2 whitespace-normal", td: "px-2" } },
  },
  defaultVariants: { align: "start" },
})

// List search input.
const searchInput = tv({
  base: `${controlHeight} w-full rounded-md border border-control bg-white py-2 pl-10 pr-4 text-sm text-dark-900 outline-none transition placeholder:text-dark-500 ${fieldFocus}`,
})

// Modal form section.
const modalForm = tv({
  slots: {
    section: "flex flex-col gap-6",
    heading: "border-b border-dark-200 pb-2 text-sm font-semibold text-dark-900",
  },
})

// Breadcrumb parts, wrapping on a phone.
const breadcrumb = tv({
  slots: {
    root: "min-w-0 max-w-full",
    list: "m-0 flex min-w-0 list-none flex-wrap items-center gap-x-2 gap-y-1 p-0",
    item: "flex min-w-0 max-w-full items-center gap-2",
    link: [
      "inline-block min-w-0 max-w-[16rem] cursor-pointer truncate rounded-sm text-[13px] font-semibold text-dark-600 no-underline transition hover:text-primary-700 max-sm:max-w-[10rem]",
      ring,
    ],
    sep: "shrink-0 text-[13px] font-semibold text-dark-300",
    current: "inline-block min-w-0 max-w-full truncate text-[13px] font-semibold text-primary-700",
  },
})

// Detail header, stacks below 640px.
const detailHeader = tv({
  slots: {
    // Actions drop below a squeezed title.
    root: "flex flex-wrap items-start justify-between gap-x-4 max-sm:gap-y-3",
    left: "flex min-w-0 flex-[1_1_24rem] items-start gap-3 max-sm:basis-full",
    actions: "flex max-w-full flex-shrink-0 flex-wrap items-center gap-3 pt-8 max-sm:pt-0",
    title: "text-2xl font-semibold leading-8 text-dark-900 [overflow-wrap:anywhere]",
    metaRow:
      "mt-2 -ml-1 flex flex-wrap items-center gap-3 overflow-x-clip pl-1 *:relative *:before:absolute *:before:top-1/2 *:before:-left-1.5 *:before:h-4 *:before:w-px *:before:-translate-y-1/2 *:before:bg-dark-300",
    metaText: "text-sm font-medium text-dark-600",
  },
})

// Status bar parts, from qd-status-*.
export const statusMenu = tv({
  slots: {
    bar: "flex items-center justify-between rounded-lg border border-dark-200 bg-white px-5 py-4 max-sm:flex-col max-sm:items-start max-sm:gap-4 max-sm:*:flex-wrap",
    trigger: [
      "inline-flex min-w-[162px] items-center justify-between gap-2 rounded-md px-3 py-2 text-sm font-semibold",
      ring,
    ],
    panel: "w-[162px] rounded-md border border-dark-200 bg-white py-2",
    option: [
      "flex h-8 w-full items-center justify-between px-5 py-1 text-left transition hover:bg-dark-100",
      ringInset,
    ],
  },
  variants: {
    // Inline uses relative parent, floating uses positioner.
    placement: { inline: { panel: "absolute left-0 top-[calc(100%+8px)]" }, floating: {} },
  },
  defaultVariants: { placement: "inline" },
})

// Dropdown panel and rows.
export const dropdown = tv({
  slots: {
    panel: "flex flex-col rounded-md border bg-white [box-shadow:0_4px_12px_rgba(0,0,0,0.08)]",
    item: [
      "flex w-full cursor-pointer items-center justify-between gap-3 border-none bg-transparent px-5 py-2.5 text-left",
      ringInset,
    ],
    label: "text-sm leading-5",
  },
  variants: {
    // Inline uses relative parent, floating uses positioner.
    placement: {
      inline: { panel: "absolute top-[calc(100%+4px)] right-0 left-0 z-50" },
      floating: {},
    },
    density: {
      default: { panel: "border-dark-200 py-2" },
      compact: { panel: "border-dark-200 py-1" },
    },
    active: {
      true: { label: "font-semibold text-primary-700" },
      false: { label: "font-medium text-dark-600" },
    },
  },
  defaultVariants: { placement: "inline", density: "default", active: false },
})

// Small pill toggle, such as chart tabs.
const pillRecipe = tv({
  base: [
    "whitespace-nowrap rounded-md border px-3 py-1.5 text-[13px] font-medium transition-colors",
    ring,
  ],
  variants: {
    active: {
      true: "border-primary-900 bg-primary-900 text-white hover:bg-primary-800",
      false: "border-dark-200 bg-white text-dark-700 hover:bg-dark-50",
    },
  },
  defaultVariants: { active: false },
})

// Filter chip, 2 shapes.
export const chipRecipe = tv({
  base: ["cursor-pointer text-[13px] transition-all duration-150 ease-[ease]", ring],
  variants: {
    shape: {
      // Rounded status filter
      pill: "rounded-full px-3.5 py-1.5",
      // Date preset option
      preset: "flex items-center justify-between rounded-md px-3.5 py-2.5",
    },
    active: {
      true: "border border-primary-700 bg-primary-50 font-semibold text-primary-700",
      false: "border border-dark-200 bg-white font-medium text-dark-600",
    },
  },
  defaultVariants: { shape: "pill", active: false },
})

const pageClasses = page()
const fieldClasses = field()
const prefixFieldClasses = prefixField()
const tableClasses = table()
const modalFormClasses = modalForm()
const breadcrumbClasses = breadcrumb()
const detailHeaderClasses = detailHeader()
const statusMenuClasses = statusMenu()
const dropdownClasses = dropdown()

// Recipe output as class strings.
export const ui = {
  // Focus primitives
  focusRing: ring,
  focusRingInset: ringInset,
  focusRingDark: focusRing({ tone: "dark" }),
  fieldFocus,

  // Disabled form control treatment
  disabledField,

  // Layout, shared page gap
  pageContent: pageClasses.content(),
  pageHeader: pageClasses.header(),
  pageActions: pageClasses.actions(),
  pageActionsTight: pageClasses.actions({ tight: true }),
  pageTitle: pageClasses.title(),
  panel: pageClasses.panel(),
  sectionTitle: pageClasses.sectionTitle(),
  // Failed load inside a page
  alert: "m-0 rounded-lg border border-error/30 bg-error/10 px-4 py-3 text-sm text-red-800",

  // Buttons
  btnPrimary: button({ variant: "primary" }),
  btnOutline: button({ variant: "outline" }),
  iconAction: iconAction(),

  // Entity links
  entityLink: entityLink(),
  entityLinkMuted: entityLink({ tone: "muted" }),

  // Form controls
  selectBtn: fieldClasses.selectTrigger(),
  prefixWrap: prefixFieldClasses.wrap(),
  prefixLabel: prefixFieldClasses.label(),
  prefixInput: prefixFieldClasses.input(),

  // Table
  tableWrap: tableClasses.wrap(),
  theadRow: tableClasses.headRow(),
  th: tableClasses.th(),
  tr: tableClasses.tr(),
  td: tableClasses.td(),
  tdNumber: tableClasses.td({ align: "number" }),
  thTight: tableClasses.th({ tight: true }),
  tdTight: tableClasses.td({ tight: true }),
  tdTightNumber: tableClasses.td({ align: "number", tight: true }),
  searchInput: searchInput(),

  // Modal and form
  modalSection: modalFormClasses.section(),
  modalSectionHeading: modalFormClasses.heading(),
  field: fieldClasses.root(),
  fieldLabel: fieldClasses.label(),
  fieldInput: fieldClasses.input(),
  row2: fieldClasses.row2(),
  codeNameRow: fieldClasses.codeName(),
  fieldError: fieldClasses.error(),
  modalCancel: modalButton({ variant: "cancel" }),
  modalSubmit: modalButton({ variant: "submit" }),

  // Detail header and breadcrumb
  breadcrumb: breadcrumbClasses.root(),
  breadcrumbList: breadcrumbClasses.list(),
  breadcrumbItem: breadcrumbClasses.item(),
  breadcrumbLink: breadcrumbClasses.link(),
  breadcrumbSep: breadcrumbClasses.sep(),
  breadcrumbCurrent: breadcrumbClasses.current(),
  detailHeader: detailHeaderClasses.root(),
  detailHeaderLeft: detailHeaderClasses.left(),
  detailActions: detailHeaderClasses.actions(),
  detailTitle: detailHeaderClasses.title(),
  metaRow: detailHeaderClasses.metaRow(),
  metaText: detailHeaderClasses.metaText(),

  // Status bar
  statusBar: statusMenuClasses.bar(),
  statusTrigger: statusMenuClasses.trigger(),
  statusOption: statusMenuClasses.option(),

  // Dropdown panel and rows
  dropdownPanel: dropdownClasses.panel(),
  dropdownItem: dropdownClasses.item(),
}

// Red remove button, the dialog confirms.
export const btnRemove = `inline-flex items-center justify-center gap-2 rounded-md border border-transparent px-3 py-2 text-sm font-medium text-error transition hover:bg-red-100 disabled:cursor-not-allowed disabled:opacity-50 ${ui.focusRing}`

// Small text action beside a link.
export const linkAction = entityLink({ class: "text-[13px] font-semibold" })

// Pill toggle classes.
export function pill(active: boolean): string {
  return pillRecipe({ active })
}

// Dropdown row label text.
export function dropdownLabel(active: boolean): string {
  return dropdownClasses.label({ active })
}

// Link to a sibling page.
export function pageTab(active: boolean): string {
  return `-mb-px border-b-2 pb-2.5 text-sm no-underline ${ring} ${
    active
      ? "border-primary-900 font-semibold text-dark-900"
      : "border-transparent font-medium text-dark-600 hover:border-dark-300 hover:text-dark-900"
  }`
}

// Rounded status filter chip.
export function chip(active: boolean): string {
  return chipRecipe({ shape: "pill", active })
}

// Date preset option chip.
export function presetChip(active: boolean): string {
  return chipRecipe({ shape: "preset", active })
}
