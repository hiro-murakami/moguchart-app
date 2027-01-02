import type { Directive, DirectiveBinding } from 'vue'

const INTERACTIVE_SELECTOR = 'input, textarea, select, button, .v-btn, a, [contenteditable]'
const DRAG_HINT_TEXT = 'ドラッグして移動（ダブルクリックで位置をリセット）'
const RESET_DURATION_MS = 200

const CARD_CLASS = 'draggable-dialog-card'
const CARD_HOVERED_CLASS = 'draggable-dialog-card--hovered'
const CARD_DRAGGING_CLASS = 'draggable-dialog-card--dragging'
const CARD_TOOLBAR_CLASS = 'draggable-dialog-card--toolbar'
const HANDLE_CLASS = 'draggable-dialog-handle'
const HANDLE_TOOLBAR_CLASS = 'draggable-dialog-handle--toolbar'
const TOP_GRIP_CLASS = 'draggable-dialog-top-grip'
const PILL_CLASS = 'draggable-dialog-pill'
const DOTS_CLASS = 'draggable-dialog-dots'
const OVERLAY_RESETTING_CLASS = 'draggable-dialog-overlay--resetting'

const DOTS_SVG_MARKUP =
  '<svg viewBox="0 0 8 14" aria-hidden="true" focusable="false">' +
  '<circle cx="2" cy="2.5" r="1.1" />' +
  '<circle cx="6" cy="2.5" r="1.1" />' +
  '<circle cx="2" cy="7" r="1.1" />' +
  '<circle cx="6" cy="7" r="1.1" />' +
  '<circle cx="2" cy="11.5" r="1.1" />' +
  '<circle cx="6" cy="11.5" r="1.1" />' +
  '</svg>'

interface DraggableState {
  handleEl: HTMLElement | null
  topGripEl: HTMLElement | null
  dotsEl: HTMLElement | null
  overlayContentEl: HTMLElement | null
  isToolbar: boolean
  baseTitle: string | null
  hoveredTargets: Set<HTMLElement>
  offsetX: number
  offsetY: number
  translateX: number
  translateY: number
  isDragging: boolean
  resetTimerId: number | null
  resetTransitionEndHandler: ((e: TransitionEvent) => void) | null
  onMouseDown: (e: MouseEvent | TouchEvent) => void
  onMouseMove: (e: MouseEvent | TouchEvent) => void
  onMouseUp: (e: MouseEvent | TouchEvent) => void
  onDblClick: (e: MouseEvent) => void
  onHandleMouseEnter: () => void
  onHandleMouseLeave: () => void
  onTopGripMouseEnter: () => void
  onTopGripMouseLeave: () => void
  setupObserver: MutationObserver | null
  /** overlay の active 状態を監視して開閉時に位置リセットする Observer */
  overlayObserver: MutationObserver | null
}

const stateMap = new WeakMap<HTMLElement, DraggableState>()

function findHandleElement(el: HTMLElement): { handleEl: HTMLElement; isToolbar: boolean } | null {
  const cardTitleEl = el.querySelector<HTMLElement>('.v-card-title')
  if (cardTitleEl) {
    return { handleEl: cardTitleEl, isToolbar: false }
  }
  const toolbarEl = el.querySelector<HTMLElement>(':scope > .v-toolbar')
  if (toolbarEl) {
    return { handleEl: toolbarEl, isToolbar: true }
  }
  return null
}

function syncHandleTitle(state: DraggableState): void {
  const { handleEl } = state
  if (!handleEl) return

  const current = handleEl.getAttribute('title')
  const suffix = `\n${DRAG_HINT_TEXT}`

  if (!current) {
    state.baseTitle = null
    handleEl.setAttribute('title', DRAG_HINT_TEXT)
    return
  }

  if (current === DRAG_HINT_TEXT) {
    state.baseTitle = null
    return
  }

  if (current.endsWith(suffix)) {
    state.baseTitle = current.slice(0, -suffix.length)
    return
  }

  state.baseTitle = current
  handleEl.setAttribute('title', `${current}${suffix}`)
}

function updateDotsPosition(state: DraggableState): void {
  const { handleEl, isToolbar } = state
  if (!handleEl) return

  if (isToolbar) {
    handleEl.style.setProperty('--drag-dots-top', '50%')
    handleEl.style.setProperty('--drag-dots-left', '4px')
    return
  }

  const computed = window.getComputedStyle(handleEl)
  const pt = parseFloat(computed.paddingTop) || 0
  const pb = parseFloat(computed.paddingBottom) || 0
  const pl = parseFloat(computed.paddingLeft) || 0
  const verticalOffset = (pt - pb) / 2
  const leftPos = pl >= 16 ? Math.max(4, Math.round((pl - 8) / 2)) : 3

  handleEl.style.setProperty('--drag-dots-top', `calc(50% + ${verticalOffset}px)`)
  handleEl.style.setProperty('--drag-dots-left', `${leftPos}px`)
}

function cancelResetAnimation(state: DraggableState): void {
  if (state.resetTimerId !== null) {
    window.clearTimeout(state.resetTimerId)
    state.resetTimerId = null
  }
  if (state.overlayContentEl && state.resetTransitionEndHandler) {
    state.overlayContentEl.removeEventListener('transitionend', state.resetTransitionEndHandler)
    state.resetTransitionEndHandler = null
  }
  state.overlayContentEl?.classList.remove(OVERLAY_RESETTING_CLASS)
}

function createTopGripElement(): HTMLElement {
  const gripEl = document.createElement('div')
  gripEl.className = TOP_GRIP_CLASS
  gripEl.setAttribute('aria-hidden', 'true')
  gripEl.setAttribute('title', DRAG_HINT_TEXT)

  const pillEl = document.createElement('span')
  pillEl.className = PILL_CLASS
  gripEl.appendChild(pillEl)

  return gripEl
}

function createDotsElement(): HTMLElement {
  const dotsEl = document.createElement('span')
  dotsEl.className = DOTS_CLASS
  dotsEl.setAttribute('aria-hidden', 'true')
  dotsEl.innerHTML = DOTS_SVG_MARKUP
  return dotsEl
}

/**
 * v-card-title（または直下の v-toolbar）をドラッグハンドルとして検出し、
 * 親の .v-overlay__content を移動させるディレクティブ
 */
function setupDraggable(el: HTMLElement): void {
  const existing = stateMap.get(el)
  if (existing?.handleEl) return

  const found = findHandleElement(el)
  if (!found) return

  // .v-overlay__content を探す
  const overlayContentEl = el.closest<HTMLElement>('.v-overlay__content')
  if (!overlayContentEl) return

  const { handleEl, isToolbar } = found
  const topGripEl = createTopGripElement()
  const dotsEl = createDotsElement()

  const state: DraggableState = {
    handleEl,
    topGripEl,
    dotsEl,
    overlayContentEl,
    isToolbar,
    baseTitle: null,
    hoveredTargets: new Set<HTMLElement>(),
    offsetX: 0,
    offsetY: 0,
    translateX: 0,
    translateY: 0,
    isDragging: false,
    resetTimerId: null,
    resetTransitionEndHandler: null,
    setupObserver: existing?.setupObserver ?? null,
    overlayObserver: null,
    onMouseDown: () => {},
    onMouseMove: () => {},
    onMouseUp: () => {},
    onDblClick: () => {},
    onHandleMouseEnter: () => {},
    onHandleMouseLeave: () => {},
    onTopGripMouseEnter: () => {},
    onTopGripMouseLeave: () => {},
  }

  // クラスと装飾要素を適用
  el.classList.add(CARD_CLASS)
  if (isToolbar) {
    el.classList.add(CARD_TOOLBAR_CLASS)
  }

  handleEl.classList.add(HANDLE_CLASS)
  if (isToolbar) {
    handleEl.classList.add(HANDLE_TOOLBAR_CLASS)
  }

  el.appendChild(topGripEl)
  handleEl.appendChild(dotsEl)

  syncHandleTitle(state)
  updateDotsPosition(state)
  window.requestAnimationFrame(() => updateDotsPosition(state))

  function getClientPos(e: MouseEvent | TouchEvent): { clientX: number; clientY: number } {
    if ('touches' in e) {
      const touch = e.touches[0] ?? e.changedTouches[0]
      return { clientX: touch?.clientX ?? 0, clientY: touch?.clientY ?? 0 }
    }
    return { clientX: e.clientX, clientY: e.clientY }
  }

  const updateHoveredState = () => {
    if (state.hoveredTargets.size > 0) {
      el.classList.add(CARD_HOVERED_CLASS)
    } else {
      el.classList.remove(CARD_HOVERED_CLASS)
    }
  }

  state.onHandleMouseEnter = () => {
    state.hoveredTargets.add(handleEl)
    updateHoveredState()
  }
  state.onHandleMouseLeave = () => {
    state.hoveredTargets.delete(handleEl)
    updateHoveredState()
  }
  state.onTopGripMouseEnter = () => {
    state.hoveredTargets.add(topGripEl)
    updateHoveredState()
  }
  state.onTopGripMouseLeave = () => {
    state.hoveredTargets.delete(topGripEl)
    updateHoveredState()
  }

  state.onMouseDown = (e: MouseEvent | TouchEvent) => {
    // マウス操作は左クリックのみ対象
    if (!('touches' in e) && e.button !== 0) {
      return
    }

    // テキスト入力やボタンなど操作可能な要素からのドラッグは無視
    const target = e.target as HTMLElement
    if (target.closest(INTERACTIVE_SELECTOR)) {
      return
    }

    e.preventDefault()
    cancelResetAnimation(state)
    state.isDragging = true

    const pos = getClientPos(e)
    state.offsetX = pos.clientX - state.translateX
    state.offsetY = pos.clientY - state.translateY

    el.classList.add(CARD_DRAGGING_CLASS)
    document.body.style.userSelect = 'none'

    document.addEventListener('mousemove', state.onMouseMove)
    document.addEventListener('mouseup', state.onMouseUp)
    document.addEventListener('touchmove', state.onMouseMove, { passive: false })
    document.addEventListener('touchend', state.onMouseUp)
    document.addEventListener('touchcancel', state.onMouseUp)
  }

  state.onMouseMove = (e: MouseEvent | TouchEvent) => {
    if (!state.isDragging || !overlayContentEl) return
    e.preventDefault()

    const pos = getClientPos(e)
    let newX = pos.clientX - state.offsetX
    let newY = pos.clientY - state.offsetY

    // 画面境界でクランプ
    const rect = overlayContentEl.getBoundingClientRect()
    const dialogWidth = rect.width
    const dialogHeight = rect.height
    const viewportWidth = window.innerWidth
    const viewportHeight = window.innerHeight

    // 現在の中央位置（translate前）
    const baseCenterX = (viewportWidth - dialogWidth) / 2
    const baseCenterY = (viewportHeight - dialogHeight) / 2

    // ダイアログの左上座標が画面外に出ないようにクランプ
    const minX = -baseCenterX
    const maxX = viewportWidth - dialogWidth - baseCenterX
    const minY = -baseCenterY
    const maxY = viewportHeight - dialogHeight - baseCenterY

    newX = Math.max(minX, Math.min(maxX, newX))
    newY = Math.max(minY, Math.min(maxY, newY))

    state.translateX = newX
    state.translateY = newY

    overlayContentEl.style.transform = `translate(${newX}px, ${newY}px)`
  }

  state.onMouseUp = (_e: MouseEvent | TouchEvent) => {
    state.isDragging = false
    el.classList.remove(CARD_DRAGGING_CLASS)
    document.body.style.userSelect = ''

    document.removeEventListener('mousemove', state.onMouseMove)
    document.removeEventListener('mouseup', state.onMouseUp)
    document.removeEventListener('touchmove', state.onMouseMove)
    document.removeEventListener('touchend', state.onMouseUp)
    document.removeEventListener('touchcancel', state.onMouseUp)
  }

  state.onDblClick = (e: MouseEvent) => {
    const target = e.target as HTMLElement
    if (target.closest(INTERACTIVE_SELECTOR)) {
      return
    }
    if (state.translateX === 0 && state.translateY === 0) {
      return
    }

    cancelResetAnimation(state)
    state.translateX = 0
    state.translateY = 0

    const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (prefersReducedMotion) {
      overlayContentEl.style.transform = ''
      return
    }

    const finalizeReset = () => {
      cancelResetAnimation(state)
      if (!state.isDragging && state.translateX === 0 && state.translateY === 0) {
        overlayContentEl.style.transform = ''
      }
    }

    state.resetTransitionEndHandler = (ev: TransitionEvent) => {
      if (ev.target === overlayContentEl && ev.propertyName === 'transform') {
        finalizeReset()
      }
    }

    overlayContentEl.classList.add(OVERLAY_RESETTING_CLASS)
    overlayContentEl.addEventListener('transitionend', state.resetTransitionEndHandler)
    overlayContentEl.style.transform = 'translate(0px, 0px)'
    state.resetTimerId = window.setTimeout(finalizeReset, RESET_DURATION_MS + 40)
  }

  handleEl.addEventListener('mousedown', state.onMouseDown)
  handleEl.addEventListener('touchstart', state.onMouseDown, { passive: false })
  handleEl.addEventListener('dblclick', state.onDblClick)
  handleEl.addEventListener('mouseenter', state.onHandleMouseEnter)
  handleEl.addEventListener('mouseleave', state.onHandleMouseLeave)

  topGripEl.addEventListener('mousedown', state.onMouseDown)
  topGripEl.addEventListener('touchstart', state.onMouseDown, { passive: false })
  topGripEl.addEventListener('dblclick', state.onDblClick)
  topGripEl.addEventListener('mouseenter', state.onTopGripMouseEnter)
  topGripEl.addEventListener('mouseleave', state.onTopGripMouseLeave)

  // overlay の active 状態を監視し、開閉時に位置・ホバー状態をリセット
  const overlayEl = overlayContentEl.closest<HTMLElement>('.v-overlay')
  if (overlayEl) {
    state.overlayObserver = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        if (mutation.type === 'attributes' && mutation.attributeName === 'class') {
          const isActive = overlayEl.classList.contains('v-overlay--active')
          cancelResetAnimation(state)
          state.hoveredTargets.clear()
          el.classList.remove(CARD_HOVERED_CLASS, CARD_DRAGGING_CLASS)

          if (isActive) {
            // ダイアログが表示されたとき → 位置リセット＆ドット位置再計測
            state.translateX = 0
            state.translateY = 0
            overlayContentEl.style.transform = ''
            syncHandleTitle(state)
            window.requestAnimationFrame(() => updateDotsPosition(state))
          }
        }
      }
    })
    state.overlayObserver.observe(overlayEl, { attributes: true, attributeFilter: ['class'] })
  }

  stateMap.set(el, state)
}

function cleanupDraggable(el: HTMLElement): void {
  const state = stateMap.get(el)
  if (!state) return

  cancelResetAnimation(state)

  if (state.handleEl) {
    state.handleEl.removeEventListener('mousedown', state.onMouseDown)
    state.handleEl.removeEventListener('touchstart', state.onMouseDown)
    state.handleEl.removeEventListener('dblclick', state.onDblClick)
    state.handleEl.removeEventListener('mouseenter', state.onHandleMouseEnter)
    state.handleEl.removeEventListener('mouseleave', state.onHandleMouseLeave)
    state.handleEl.classList.remove(HANDLE_CLASS, HANDLE_TOOLBAR_CLASS)
    state.handleEl.style.removeProperty('--drag-dots-top')
    state.handleEl.style.removeProperty('--drag-dots-left')

    if (state.baseTitle !== null) {
      state.handleEl.setAttribute('title', state.baseTitle)
    } else {
      state.handleEl.removeAttribute('title')
    }
  }

  if (state.topGripEl) {
    state.topGripEl.removeEventListener('mousedown', state.onMouseDown)
    state.topGripEl.removeEventListener('touchstart', state.onMouseDown)
    state.topGripEl.removeEventListener('dblclick', state.onDblClick)
    state.topGripEl.removeEventListener('mouseenter', state.onTopGripMouseEnter)
    state.topGripEl.removeEventListener('mouseleave', state.onTopGripMouseLeave)
    state.topGripEl.remove()
  }

  state.dotsEl?.remove()

  el.classList.remove(CARD_CLASS, CARD_HOVERED_CLASS, CARD_DRAGGING_CLASS, CARD_TOOLBAR_CLASS)

  document.removeEventListener('mousemove', state.onMouseMove)
  document.removeEventListener('mouseup', state.onMouseUp)
  document.removeEventListener('touchmove', state.onMouseMove)
  document.removeEventListener('touchend', state.onMouseUp)
  document.removeEventListener('touchcancel', state.onMouseUp)
  document.body.style.userSelect = ''

  if (state.setupObserver) {
    state.setupObserver.disconnect()
  }
  if (state.overlayObserver) {
    state.overlayObserver.disconnect()
  }

  stateMap.delete(el)
}

export const draggableDialog: Directive = {
  mounted(el: HTMLElement, _binding: DirectiveBinding) {
    // Vuetify のダイアログは非同期でDOMを生成するため、
    // MutationObserver で v-card-title / v-toolbar の出現を待つ
    const trySetup = () => {
      setupDraggable(el)
    }

    // 即座に試行
    trySetup()

    // まだ設定されていなければ Observer で監視
    if (!stateMap.get(el)?.handleEl) {
      const observer = new MutationObserver(() => {
        trySetup()
        const state = stateMap.get(el)
        if (state?.handleEl) {
          observer.disconnect()
          state.setupObserver = null
        }
      })
      observer.observe(el, { childList: true, subtree: true })

      // observer を保存（cleanup用）
      const state = stateMap.get(el) || ({} as DraggableState)
      state.setupObserver = observer
      stateMap.set(el, state)
    }
  },

  updated(el: HTMLElement) {
    const state = stateMap.get(el)

    // v-if 等でハンドル要素が差し替わった場合は再構築
    if (state?.handleEl && !el.contains(state.handleEl)) {
      cleanupDraggable(el)
    }

    const currentState = stateMap.get(el)
    if (!currentState?.handleEl) {
      setupDraggable(el)
      return
    }

    // 動的に変化した title 属性（TaskProgressDialog 等）やパディングを再同期
    syncHandleTitle(currentState)
    updateDotsPosition(currentState)
  },

  unmounted(el: HTMLElement) {
    cleanupDraggable(el)
  },
}
