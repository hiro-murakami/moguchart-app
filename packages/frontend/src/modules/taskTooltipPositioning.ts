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

/** インタラクティブ（クリック可能）なツールチップを識別するデータ属性名 */
export const INTERACTIVE_TOOLTIP_ATTR = 'data-moguchart-interactive-tooltip'

/** ツールチップを猶予時間なしで即時クローズするためのカスタムイベント名 */
export const TOOLTIP_FORCE_CLOSE_EVENT = 'moguchart-tooltip-force-close'

/** 画像付きタスクのツールチップ離脱後の猶予時間 (ms) */
export const TOOLTIP_INTERACTIVE_HIDE_DELAY = 200

const INTERACTIVE_TOOLTIP_STYLE_ATTR = 'data-moguchart-interactive-tooltip-style'

/** 表示中・猶予中のガントチャートツールチップを即時クローズする */
export const forceCloseGanttChartTooltips = () => {
  document.querySelectorAll('gantt-chart').forEach((chart) => {
    chart.dispatchEvent(new CustomEvent(TOOLTIP_FORCE_CLOSE_EVENT))
  })
}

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

const getTaskId = (task: unknown): string | null => {
  if (!task || typeof task !== 'object') return null
  const id = (task as { id?: unknown }).id
  if (id === undefined || id === null) return null
  return String(id)
}

const taskHasImages = (task: unknown): boolean => {
  if (!task || typeof task !== 'object') return false
  const urls = (task as { attribute?: { imageUrls?: unknown } }).attribute?.imageUrls
  return Array.isArray(urls) && urls.some((u) => typeof u === 'string' && u.length > 0)
}

const ensureInteractiveTooltipStyle = (shadowRoot: ShadowRoot | null): HTMLStyleElement | null => {
  if (!shadowRoot) return null
  const existing = shadowRoot.querySelector(`style[${INTERACTIVE_TOOLTIP_STYLE_ATTR}]`) as HTMLStyleElement | null
  if (existing) return existing

  const styleEl = document.createElement('style')
  styleEl.setAttribute(INTERACTIVE_TOOLTIP_STYLE_ATTR, 'true')
  styleEl.textContent = `
    .tooltip[data-interactive="true"] {
      pointer-events: auto;
    }
    .tooltip[data-interactive="true"]::before {
      content: '';
      position: absolute;
      left: 0;
      right: 0;
      top: 100%;
      height: 12px;
      background: transparent;
    }
    .tooltip[data-interactive="true"].below::before {
      top: auto;
      bottom: 100%;
    }
  `
  shadowRoot.appendChild(styleEl)
  return styleEl
}

/**
 * moguchart-core のタスクツールチップ（.tooltip）の表示 X 座標を
 * タスクバー中央ではなくマウスカーソルの X 座標基準に補正する。
 *
 * - bar-mouseenter の capture フェーズで detail.x を最新カーソル X 座標へ置換
 * - 表示遅延（tooltipDelay）中にバー上でカーソルが移動した場合も detail.x を追従更新
 * - 画像なしタスク: ツールチップ表示中のカーソル移動時は DOM の style.left と tooltip.x を
 *   直接更新し、不要な再レンダリングやちらつきを起こさずにカーソルへ追従させる
 * - 画像付きタスク: 表示後に位置をクランプして固定し、バー離脱後も約 200ms の猶予＋
 *   透明ホバーブリッジ＋ツールチップ上ホバー維持によりプレビュー画像をクリック可能にする
 */
export const attachCursorBasedTaskTooltip = (
  chartEl: HTMLElement,
  getInitialCursorX?: () => number | null,
): (() => void) => {
  const ganttEl = chartEl as GanttChartTooltipElement
  let lastCursorX: number | null = getInitialCursorX?.() ?? null
  let activeHoverDetail: BarTooltipDetail | null = null
  let isPointerOverBar = false
  let isPointerOverTooltip = false
  let hideTimer: ReturnType<typeof setTimeout> | null = null
  let bypassLeaveIntercept = false
  let lockedTooltipRef: BarTooltipDetail | null = null
  let lockedCenterX: number | null = null
  let observedTipEl: HTMLElement | null = null
  let tipResizeObserver: ResizeObserver | null = null
  let injectedStyleEl: HTMLStyleElement | null = ensureInteractiveTooltipStyle(ganttEl.shadowRoot)

  const getTipEl = (): HTMLElement | null => {
    return ganttEl.shadowRoot?.querySelector('.tooltip') as HTMLElement | null
  }

  const isTipDomInteractive = (tipEl: HTMLElement | null): boolean => {
    return Boolean(tipEl?.querySelector(`[${INTERACTIVE_TOOLTIP_ATTR}="true"]`))
  }

  const isCurrentTooltipInteractive = (): boolean => {
    const current = ganttEl.tooltip
    if (!current?.visible) return false
    const tipEl = getTipEl()
    return isTipDomInteractive(tipEl) || taskHasImages(current.task)
  }

  const clearHideTimer = () => {
    if (hideTimer !== null) {
      clearTimeout(hideTimer)
      hideTimer = null
    }
  }

  const applyLockedTooltipClamp = (tipEl: HTMLElement) => {
    if (lockedCenterX === null || !Number.isFinite(lockedCenterX)) return
    const width = tipEl.getBoundingClientRect().width
    if (width <= 0) return
    const clampedX = clampTooltipCenterX(lockedCenterX, width, window.innerWidth)
    tipEl.style.left = `${clampedX}px`
  }

  const closeTooltipNow = () => {
    clearHideTimer()
    isPointerOverTooltip = false
    isPointerOverBar = false
    activeHoverDetail = null
    lockedTooltipRef = null
    lockedCenterX = null

    const tipEl = getTipEl()
    tipEl?.removeAttribute('data-interactive')

    const scrollContainer = ganttEl.shadowRoot?.querySelector('.scroll-container') as HTMLElement | null
    if (scrollContainer) {
      bypassLeaveIntercept = true
      try {
        scrollContainer.dispatchEvent(new CustomEvent('bar-mouseleave', { bubbles: true, composed: true }))
      } finally {
        bypassLeaveIntercept = false
      }
    }
  }

  const scheduleInteractiveClose = () => {
    clearHideTimer()
    hideTimer = setTimeout(() => {
      hideTimer = null
      if (!isPointerOverTooltip && !isPointerOverBar) {
        closeTooltipNow()
      }
    }, TOOLTIP_INTERACTIVE_HIDE_DELAY)
  }

  const handleTipMouseEnter = () => {
    isPointerOverTooltip = true
    clearHideTimer()
  }

  const handleTipMouseLeave = () => {
    isPointerOverTooltip = false
    if (!isPointerOverBar && isCurrentTooltipInteractive()) {
      scheduleInteractiveClose()
    }
  }

  const unbindTipListeners = () => {
    if (observedTipEl) {
      observedTipEl.removeEventListener('mouseenter', handleTipMouseEnter)
      observedTipEl.removeEventListener('mouseleave', handleTipMouseLeave)
      observedTipEl = null
    }
    if (tipResizeObserver) {
      tipResizeObserver.disconnect()
      tipResizeObserver = null
    }
  }

  const bindTipListeners = (tipEl: HTMLElement) => {
    if (observedTipEl === tipEl) return
    unbindTipListeners()
    observedTipEl = tipEl
    tipEl.addEventListener('mouseenter', handleTipMouseEnter)
    tipEl.addEventListener('mouseleave', handleTipMouseLeave)
    if (typeof ResizeObserver !== 'undefined') {
      tipResizeObserver = new ResizeObserver(() => {
        if (
          ganttEl.tooltip?.visible &&
          lockedTooltipRef === ganttEl.tooltip &&
          tipEl.getAttribute('data-interactive') === 'true'
        ) {
          applyLockedTooltipClamp(tipEl)
        }
      })
      tipResizeObserver.observe(tipEl)
    }
  }

  const syncInteractiveState = () => {
    if (!injectedStyleEl || !injectedStyleEl.isConnected) {
      injectedStyleEl = ensureInteractiveTooltipStyle(ganttEl.shadowRoot)
    }
    const tipEl = getTipEl()
    if (!tipEl) {
      unbindTipListeners()
      isPointerOverTooltip = false
      lockedTooltipRef = null
      lockedCenterX = null
      return
    }

    bindTipListeners(tipEl)

    const current = ganttEl.tooltip
    const isVisible = Boolean(current?.visible && tipEl.classList.contains('visible'))
    const interactive = isVisible && (isTipDomInteractive(tipEl) || taskHasImages(current?.task))

    if (interactive && current) {
      tipEl.setAttribute('data-interactive', 'true')
      if (lockedTooltipRef !== current) {
        lockedTooltipRef = current
        lockedCenterX = Number.isFinite(current.x) ? current.x : lastCursorX
        applyLockedTooltipClamp(tipEl)
        requestAnimationFrame(() => {
          if (lockedTooltipRef === current && tipEl.isConnected) {
            applyLockedTooltipClamp(tipEl)
          }
        })
      }
    } else {
      tipEl.removeAttribute('data-interactive')
      if (!isVisible) {
        isPointerOverTooltip = false
        lockedTooltipRef = null
        lockedCenterX = null
        clearHideTimer()
      }
    }
  }

  let shadowObserver: MutationObserver | null = null
  if (ganttEl.shadowRoot && typeof MutationObserver !== 'undefined') {
    shadowObserver = new MutationObserver(() => {
      syncInteractiveState()
    })
    shadowObserver.observe(ganttEl.shadowRoot, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['class'],
    })
  }
  syncInteractiveState()

  const syncVisibleTooltipX = (cursorX: number) => {
    const currentTooltip = ganttEl.tooltip
    if (!currentTooltip?.visible) return
    // 画像付きタスクのツールチップは表示後に位置を固定する
    if (isCurrentTooltipInteractive()) return

    const tipEl = getTipEl()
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

    const incomingTaskId = getTaskId(detail.task)
    const currentVisible = ganttEl.tooltip?.visible ? ganttEl.tooltip : null
    const currentVisibleTaskId = currentVisible ? getTaskId(currentVisible.task) : null

    // 同一タスクのインタラクティブツールチップが表示中なら位置を保ったまま維持する
    if (
      currentVisible &&
      isCurrentTooltipInteractive() &&
      incomingTaskId !== null &&
      incomingTaskId === currentVisibleTaskId
    ) {
      isPointerOverBar = true
      clearHideTimer()
      e.stopPropagation()
      return
    }

    // 猶予中または別タスクのインタラクティブツールチップが残っていれば即座に閉じてから新タスクへ遷移
    if (hideTimer !== null || (currentVisible && isCurrentTooltipInteractive())) {
      closeTooltipNow()
    }

    isPointerOverBar = true
    activeHoverDetail = detail
    const cursorX = lastCursorX ?? getInitialCursorX?.() ?? null
    if (cursorX !== null && Number.isFinite(cursorX)) {
      detail.x = cursorX
    }
  }

  const handleBarMouseLeave = (e: Event) => {
    if (bypassLeaveIntercept) return
    isPointerOverBar = false
    activeHoverDetail = null

    if (isCurrentTooltipInteractive()) {
      e.stopPropagation()
      if (!isPointerOverTooltip) {
        scheduleInteractiveClose()
      }
    }
  }

  const handleForceClose = () => {
    closeTooltipNow()
  }

  const isEventInsideTip = (e: Event): boolean => {
    const tipEl = getTipEl()
    if (!tipEl) return false
    const path = typeof e.composedPath === 'function' ? e.composedPath() : []
    return e.target === tipEl || tipEl.contains(e.target as Node) || path.includes(tipEl)
  }

  const handleGlobalPointerDown = (e: PointerEvent) => {
    if (!ganttEl.tooltip?.visible && hideTimer === null) return
    if (isEventInsideTip(e)) return
    closeTooltipNow()
  }

  const handleGlobalScrollOrWheel = (e: Event) => {
    if (!ganttEl.tooltip?.visible && hideTimer === null) return
    if (isEventInsideTip(e)) return
    closeTooltipNow()
  }

  const handleGlobalContextMenu = () => {
    if (ganttEl.tooltip?.visible || hideTimer !== null) {
      closeTooltipNow()
    }
  }

  const handleGlobalKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && (ganttEl.tooltip?.visible || hideTimer !== null)) {
      closeTooltipNow()
    }
  }

  const usePointerEvents = typeof window !== 'undefined' && 'PointerEvent' in window

  // capture フェーズで購読することで、shadowRoot 内の @bar-mouseenter / @bar-mouseleave ハンドラより先に制御する
  chartEl.addEventListener('bar-mouseenter', handleBarMouseEnter, { capture: true })
  chartEl.addEventListener('bar-mouseleave', handleBarMouseLeave, { capture: true })
  chartEl.addEventListener(TOOLTIP_FORCE_CLOSE_EVENT, handleForceClose)
  document.addEventListener('pointerdown', handleGlobalPointerDown, true)
  document.addEventListener('contextmenu', handleGlobalContextMenu, true)
  document.addEventListener('keydown', handleGlobalKeyDown)
  window.addEventListener('scroll', handleGlobalScrollOrWheel, true)
  window.addEventListener('wheel', handleGlobalScrollOrWheel, { passive: true })
  if (usePointerEvents) {
    window.addEventListener('pointermove', handlePointerMove, { passive: true })
  } else {
    window.addEventListener('mousemove', handleMouseMove, { passive: true })
  }

  return () => {
    clearHideTimer()
    unbindTipListeners()
    if (shadowObserver) {
      shadowObserver.disconnect()
      shadowObserver = null
    }
    getTipEl()?.removeAttribute('data-interactive')
    if (injectedStyleEl) {
      injectedStyleEl.remove()
      injectedStyleEl = null
    }
    activeHoverDetail = null
    isPointerOverBar = false
    isPointerOverTooltip = false
    lockedTooltipRef = null
    lockedCenterX = null
    chartEl.removeEventListener('bar-mouseenter', handleBarMouseEnter, { capture: true })
    chartEl.removeEventListener('bar-mouseleave', handleBarMouseLeave, { capture: true })
    chartEl.removeEventListener(TOOLTIP_FORCE_CLOSE_EVENT, handleForceClose)
    document.removeEventListener('pointerdown', handleGlobalPointerDown, true)
    document.removeEventListener('contextmenu', handleGlobalContextMenu, true)
    document.removeEventListener('keydown', handleGlobalKeyDown)
    window.removeEventListener('scroll', handleGlobalScrollOrWheel, true)
    window.removeEventListener('wheel', handleGlobalScrollOrWheel)
    if (usePointerEvents) {
      window.removeEventListener('pointermove', handlePointerMove)
    } else {
      window.removeEventListener('mousemove', handleMouseMove)
    }
  }
}
