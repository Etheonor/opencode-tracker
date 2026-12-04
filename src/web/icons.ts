import { Html } from "effect/ui/html"
import {
  AlertTriangle,
  ArrowUpDown,
  Clock,
  Flame,
  Gift,
  Heart,
  History,
  type IconNode,
  Layers,
  LockOpen,
  RotateCcw,
  Search,
  ShieldCheck,
  Sparkles,
  X
} from "lucide"

export {
  AlertTriangle as AlertTriangleIcon,
  ArrowUpDown as ArrowUpDownIcon,
  Clock as ClockIcon,
  Flame as FlameIcon,
  Gift as GiftIcon,
  Heart as HeartIcon,
  History as HistoryIcon,
  Layers as LayersIcon,
  LockOpen as LockOpenIcon,
  RotateCcw as RotateCcwIcon,
  Search as SearchIcon,
  ShieldCheck as ShieldCheckIcon,
  Sparkles as SparklesIcon,
  X as XIcon
}

export interface LucideIconOptions {
  readonly size?: number
  readonly className?: string
}

const toStringAttrs = (attrs: Record<string, string | number | undefined>): Record<string, string | undefined> => {
  const out: Record<string, string | undefined> = {}
  for (const [key, value] of Object.entries(attrs)) {
    if (value !== undefined) {
      out[key] = String(value)
    }
  }
  return out
}

const renderIconChild = <M>(
  h: Html.H<M>,
  [tag, rawAttrs]: IconNode[number],
  index: number
) => {
  const attrs = toStringAttrs(rawAttrs)
  const key = `${tag}-${index}`
  switch (tag) {
    case "path":
      return h.path.key(key).attrs(attrs)
    case "circle":
      return h.circle.key(key).attrs(attrs)
    case "rect":
      return h.rect.key(key).attrs(attrs)
    case "line":
      return h.line.key(key).attrs(attrs)
    case "polyline":
      return h.polyline.key(key).attrs(attrs)
    case "polygon":
      return h.polygon.key(key).attrs(attrs)
    case "ellipse":
      return h.ellipse.key(key).attrs(attrs)
    default:
      return null
  }
}

export const LucideIcon = <M>(
  h: Html.H<M>,
  icon: IconNode,
  options?: LucideIconOptions
) => {
  const size = String(options?.size ?? 14)
  const className = options?.className ? `icon ${options.className}` : "icon"
  return h.svg
    .class(className)
    .attrs({
      viewBox: "0 0 24 24",
      width: size,
      height: size,
      fill: "none",
      stroke: "currentColor",
      "stroke-width": "2",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "aria-hidden": "true"
    })
    .children(...icon.map((node, index) => renderIconChild(h, node, index)))
}
