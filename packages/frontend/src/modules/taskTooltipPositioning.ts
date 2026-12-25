export interface BarTooltipDetail {
  task: unknown
  x: number
  y: number
  barBottom: number
  isBaseline?: boolean
  visible?: boolean
  below?: boolean
}

type GanttChartTooltipElement = HTMLElement & {
  tooltip?: BarTooltipDetail | null
}

const TOOLTIP_VIEWPORT_MARGIN = 6

/**
 * ツールチップの中心 X 座標（transform: translate(-50%, ...) 前提）を
 * ビューポート幅内に収まるようクランプする。
 */
export const clampTooltipCenterX = (
  desiredX: number,
  tooltipWidth: number,
  viewportWidth: number,
  margin = TOOLTIP_VIEWPORT_MARGIN,
): number => {
  if (!Number.isFinite(desiredX)) return desiredX
  if (!Number.isFinite(tooltipWidth) || tooltipWidth <= 0) return desiredX
  const minCenterX = margin + tooltipWidth / 2
  const maxCenterX = viewportWidth - margin - tooltipWidth / 2
  if (minCenterX > maxCenterX) {
    return viewportWidth / 2
  }
  return Math.min(Math.max(desiredX, minCenterX), maxCenterX)
}

/**
 * moguchart-core のタスクツールチップ（.tooltip）の表示 X 座標を
 * タスクバー中央ではなくマウスカーソルの X 座標基準に補正する。
 *
 * - bar-mouseenter の capture フェーズで detail.x を最新カーソル X 座標へ置換
 * - 表示遅延（tooltipDelay）中にバー上でカーソルが移動した場合も detail.x を追従更新
 * - ツールチップ表示中のカーソル移動時は DOM の style.left と tooltip.x を直接更新し、
 *   不要な再レンダリングやちらつきを起こさずにカーソルへ追従させる
 */
export const attachCursorBasedTaskTooltip = (
  chartEl: HTMLElement,
  getInitialCursorX?: () => number | null,
): (() => void) => {
  const ganttEl = chartEl as GanttChartTooltipElement
  let lastCursorX: number | null = getInitialCursorX?.() ?? null
  let activeHoverDetail: BarTooltipDetail | null = null

  const syncVisibleTooltipX = (cursorX: number) => {
    const currentTooltip = ganttEl.tooltip
    if (!currentTooltip?.visible) return

    const tipEl = ganttEl.shadowRoot?.querySelector('.tooltip') as HTMLElement | null
    if (!tipEl) return

    // 同一オブジェクト参照のまま x を更新し、moguchart-core の不要な DOM 再生成を防ぐ
    currentTooltip.x = cursorX
    const clampedX = clampTooltipCenterX(
      cursorX,
      tipEl.getBoundingClientRect().width,
      window.innerWidth,
    )
    tipEl.style.left = `${clampedX}px`
  }

  const updateCursorX = (clientX: number) => {
    if (!Number.isFinite(clientX)) return
    lastCursorX = clientX
    if (activeHoverDetail) {
      activeHoverDetail.x = clientX
    }
    syncVisibleTooltipX(clientX)
  }

  const handlePointerMove = (e: PointerEvent) => {
    if (e.pointerType === 'touch') return
    updateCursorX(e.clientX)
  }

  const handleMouseMove = (e: MouseEvent) => {
    updateCursorX(e.clientX)
  }

  const handleBarMouseEnter = (e: Event) => {
    const detail = (e as CustomEvent<BarTooltipDetail | undefined>).detail
    if (!detail || typeof detail !== 'object') return

    activeHoverDetail = detail
    const cursorX = lastCursorX ?? getInitialCursorX?.() ?? null
    if (cursorX !== null && Number.isFinite(cursorX)) {
      detail.x = cursorX
    }
  }

  const handleBarMouseLeave = () => {
    activeHoverDetail = null
  }

  const usePointerEvents = typeof window !== 'undefined' && 'PointerEvent' in window

  // capture フェーズで購読することで、shadowRoot 内の @bar-mouseenter ハンドラより先に detail.x を更新する
  chartEl.addEventListener('bar-mouseenter', handleBarMouseEnter, { capture: true })
  chartEl.addEventListener('bar-mouseleave', handleBarMouseLeave, { capture: true })
  if (usePointerEvents) {
    window.addEventListener('pointermove', handlePointerMove, { passive: true })
  } else {
    window.addEventListener('mousemove', handleMouseMove, { passive: true })
  }

  return () => {
    activeHoverDetail = null
    chartEl.removeEventListener('bar-mouseenter', handleBarMouseEnter, { capture: true })
    chartEl.removeEventListener('bar-mouseleave', handleBarMouseLeave, { capture: true })
    if (usePointerEvents) {
      window.removeEventListener('pointermove', handlePointerMove)
    } else {
      window.removeEventListener('mousemove', handleMouseMove)
    }
  }
}
