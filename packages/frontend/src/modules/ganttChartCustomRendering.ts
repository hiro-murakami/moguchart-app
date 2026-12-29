import dayjs from 'dayjs'
import { getContrastColor, isEmailFormat, toDateString } from '@/modules/utils'
import * as moguchart from '@mogura/moguchart-core'
import { selectComments } from '@/modules/scripts'
import type { Comment, User } from '@functions/types/shared'
import { UNLABELED_VALUE } from '@/modules/constants'
import { getCachedImageUrl, setImageSrc } from '@/modules/imageCache'

const commentsCache = new Map<number, { data: Comment[]; fetchedAt: number }>()
const rowCommentsCache = new Map<number, { data: Comment[]; fetchedAt: number }>()

let userDisplayNameResolver: ((identifier: string) => string) | null = null

/** 担当者などのユーザー表示名を解決するリゾルバーを登録する */
export const setUserDisplayNameResolver = (resolver: ((identifier: string) => string) | null) => {
  userDisplayNameResolver = resolver
}

/** ガントバー・行ヘッダーのツールチップと同じ表示遅延時間 (ms) - moguchart-core のデフォルト値 */
const IMAGE_POPUP_DELAY = 500

/** ガントチャートのツールチップを公式 API で即座に閉じる */
const forceCloseGanttChartTooltips = () => {
  document.querySelectorAll('gantt-chart').forEach((chart) => {
    const ganttEl = chart as moguchart.GanttChartElement
    if (typeof ganttEl.hideTooltip === 'function') {
      ganttEl.hideTooltip()
    }
  })
}

/** ガントチャートのツールチップを一時的に非表示にする */
const hideGanttChartTooltips = () => {
  forceCloseGanttChartTooltips()
  document.querySelectorAll('gantt-chart').forEach((chart) => {
    const tip = chart.shadowRoot?.querySelector('.tooltip') as HTMLElement | null
    if (tip) {
      tip.style.opacity = '0'
      tip.style.pointerEvents = 'none'
    }
  })
}

/** ガントチャートのツールチップの表示設定を元に戻す */
const restoreGanttChartTooltips = () => {
  document.querySelectorAll('gantt-chart').forEach((chart) => {
    const tip = chart.shadowRoot?.querySelector('.tooltip') as HTMLElement | null
    if (tip) {
      tip.style.opacity = ''
      tip.style.pointerEvents = ''
    }
  })
}

/** ダークモード判定に基づくツールチップの配色を返す */
const getTooltipColors = () => {
  const isDark = !!document.querySelector('.v-theme--dark')
  // ライトモード→黒ベース、ダークモード→白ベース
  const bg = isDark ? '#fff' : '#212121'
  const text = isDark ? 'rgba(0,0,0,0.87)' : 'rgba(255,255,255,0.87)'
  const textMuted = isDark ? 'rgba(0,0,0,0.5)' : 'rgba(255,255,255,0.5)'
  const textStrong = isDark ? 'rgba(0,0,0,0.9)' : 'rgba(255,255,255,0.9)'
  const border = isDark ? 'rgba(0,0,0,0.12)' : 'rgba(255,255,255,0.15)'
  const divider = isDark ? 'rgba(0,0,0,0.1)' : 'rgba(255,255,255,0.12)'
  return { bg, text, textMuted, textStrong, border, divider }
}

/** ツールチップの表示位置を画面内に収まるよう調整する */
const adjustTooltipPosition = (tooltipEl: HTMLElement, anchorRect: DOMRect) => {
  const margin = 6
  // まず一旦デフォルト位置（アンカーの下側）で配置
  let left = anchorRect.left
  let top = anchorRect.bottom + 4

  // DOM追加後に実際のサイズを取得
  const elRect = tooltipEl.getBoundingClientRect()

  // 右端はみ出し
  if (left + elRect.width > window.innerWidth - margin) {
    left = window.innerWidth - elRect.width - margin
  }
  // 左端はみ出し
  if (left < margin) {
    left = margin
  }
  // 下端はみ出し: アンカーの上側に表示
  if (top + elRect.height > window.innerHeight - margin) {
    top = anchorRect.top - elRect.height - 4
  }
  // 上端はみ出し
  if (top < margin) {
    top = margin
  }

  tooltipEl.style.left = `${left}px`
  tooltipEl.style.top = `${top}px`
}

/**
 * スナップショットモードなどAPI不要の場面で、コメントデータをキャッシュに事前ロードする。
 * fetchedAt を Infinity にすることでキャッシュ有効期限が切れないようにする。
 */
export const preloadCommentsCache = (entries: { taskId: number; comments: Comment[] }[]) => {
  for (const entry of entries) {
    commentsCache.set(entry.taskId, { data: entry.comments, fetchedAt: Infinity })
  }
}

/**
 * スナップショットモードなどAPI不要の場面で、行コメントデータをキャッシュに事前ロードする。
 * fetchedAt を Infinity にすることでキャッシュ有効期限が切れないようにする。
 */
export const preloadRowCommentsCache = (entries: { rowId: number; comments: Comment[] }[]) => {
  for (const entry of entries) {
    rowCommentsCache.set(entry.rowId, { data: entry.comments, fetchedAt: Infinity })
  }
}

const renderComments = (container: HTMLElement, comments: Comment[], count: number) => {
  const colors = getTooltipColors()
  container.innerHTML = ''
  container.style.display = 'flex'
  container.style.flexDirection = 'column'
  container.style.gap = '6px'

  const titleSpan = document.createElement('div')
  titleSpan.style.fontWeight = 'bold'
  titleSpan.style.color = colors.textStrong
  titleSpan.style.fontSize = '12px'
  titleSpan.textContent = `💬 コメント (${count}件)`
  container.appendChild(titleSpan)

  // 最大5件表示
  const displayComments = [...comments]
    .sort((a, b) => new Date(a.createdAt || 0).getTime() - new Date(b.createdAt || 0).getTime())
    .slice(-5)

  displayComments.forEach((c, i) => {
    const cDiv = document.createElement('div')
    cDiv.style.display = 'flex'
    cDiv.style.flexDirection = 'column'
    cDiv.style.gap = '1px'
    if (i > 0) {
      cDiv.style.borderTop = `1px solid ${colors.divider}`
      cDiv.style.paddingTop = '5px'
    }

    const headerDiv = document.createElement('div')
    headerDiv.style.fontSize = '10px'
    headerDiv.style.color = colors.textMuted
    headerDiv.style.marginBottom = '1px'
    const name = c.createdByDisplayName || '名無し'
    const time = c.createdAt ? dayjs(c.createdAt).format('YYYY/MM/DD HH:mm') : ''
    headerDiv.textContent = `${name} ${time}`

    const contentDiv = document.createElement('div')
    contentDiv.style.wordBreak = 'break-word'
    contentDiv.style.whiteSpace = 'pre-wrap'
    contentDiv.style.color = colors.textStrong
    // 100文字で制限
    const content = c.content.length > 100 ? c.content.slice(0, 100) + '...' : c.content
    contentDiv.textContent = content

    cDiv.appendChild(headerDiv)
    cDiv.appendChild(contentDiv)
    container.appendChild(cDiv)
  })

  if (comments.length > 5) {
    const moreDiv = document.createElement('div')
    moreDiv.style.fontSize = '10px'
    moreDiv.style.color = colors.textMuted
    moreDiv.style.textAlign = 'center'
    moreDiv.style.marginTop = '2px'
    moreDiv.style.borderTop = `1px solid ${colors.divider}`
    moreDiv.style.paddingTop = '4px'
    moreDiv.textContent = `他 ${comments.length - 5} 件のコメント...`
    container.appendChild(moreDiv)
  }
}

/**
 * テキスト中の検索キーワードにマッチした部分をハイライト表示する。
 * マッチ部分を <mark> スタイルの span 要素でラップした DocumentFragment を返す。
 */
const highlightText = (text: string, keywords: string[], parent: HTMLElement) => {
  if (!keywords || keywords.length === 0) {
    parent.textContent = text
    return
  }

  // 正規表現の特殊文字をエスケープ
  const escaped = keywords.map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  const regex = new RegExp(`(${escaped.join('|')})`, 'gi')
  const parts = text.split(regex)

  parts.forEach((part) => {
    if (regex.test(part)) {
      const mark = document.createElement('span')
      mark.style.backgroundColor = 'rgba(255, 235, 59, 0.7)'
      mark.style.borderRadius = '2px'
      mark.style.padding = '0 1px'
      mark.textContent = part
      parent.appendChild(mark)
    } else {
      parent.appendChild(document.createTextNode(part))
    }
    // reset regex lastIndex since we reuse it
    regex.lastIndex = 0
  })
}

/** オリジナルサイズの画像をライトボックスで表示する（複数画像ナビゲーション対応） */
const openImageLightbox = (srcs: string[], initialIndex = 0) => {
  // 既存のライトボックスがあれば閉じる
  document.querySelectorAll('[data-moguchart-lightbox]').forEach((el) => el.remove())

  let currentIndex = initialIndex

  const overlay = document.createElement('div')
  overlay.setAttribute('data-moguchart-lightbox', 'true')
  overlay.style.position = 'fixed'
  overlay.style.top = '0'
  overlay.style.left = '0'
  overlay.style.width = '100vw'
  overlay.style.height = '100vh'
  overlay.style.zIndex = '10000'
  overlay.style.backgroundColor = 'rgba(0, 0, 0, 0.8)'
  overlay.style.display = 'flex'
  overlay.style.alignItems = 'center'
  overlay.style.justifyContent = 'center'
  overlay.style.overflow = 'auto'
  overlay.style.cursor = 'zoom-out'
  overlay.style.opacity = '0'
  overlay.style.transition = 'opacity 0.2s ease'

  const img = document.createElement('img')
  img.src = getCachedImageUrl(srcs[currentIndex]!)
  img.style.display = 'block'
  img.style.margin = 'auto'
  img.style.maxWidth = 'calc(100vw - 120px)'
  img.style.maxHeight = 'calc(100vh - 80px)'
  img.style.objectFit = 'contain'
  img.style.boxShadow = '0 8px 32px rgba(0, 0, 0, 0.5)'
  img.style.borderRadius = '4px'
  img.draggable = false
  img.style.cursor = 'default'
  img.addEventListener('click', (e) => e.stopPropagation())
  overlay.appendChild(img)

  // カウンター表示（複数画像時のみ）
  let counterEl: HTMLElement | null = null
  if (srcs.length > 1) {
    counterEl = document.createElement('div')
    counterEl.style.cssText =
      'position: fixed; bottom: 24px; left: 50%; transform: translateX(-50%); color: white; font-size: 14px; font-weight: bold; text-shadow: 0 1px 4px rgba(0,0,0,0.8); pointer-events: none;'
    counterEl.textContent = `${currentIndex + 1} / ${srcs.length}`
    overlay.appendChild(counterEl)
  }

  const updateImage = () => {
    img.src = getCachedImageUrl(srcs[currentIndex]!)
    if (counterEl) counterEl.textContent = `${currentIndex + 1} / ${srcs.length}`
  }

  // ナビゲーションボタン（複数画像時のみ）
  if (srcs.length > 1) {
    const btnStyle =
      'position: fixed; top: 50%; transform: translateY(-50%); background: rgba(255,255,255,0.15); border: none; color: white; font-size: 28px; width: 44px; height: 44px; border-radius: 50%; cursor: pointer; display: flex; align-items: center; justify-content: center; backdrop-filter: blur(4px); transition: background 0.15s;'

    const prevBtn = document.createElement('button')
    prevBtn.style.cssText = btnStyle + 'left: 16px;'
    prevBtn.textContent = '‹'
    prevBtn.addEventListener('mouseenter', () => (prevBtn.style.background = 'rgba(255,255,255,0.3)'))
    prevBtn.addEventListener('mouseleave', () => (prevBtn.style.background = 'rgba(255,255,255,0.15)'))
    prevBtn.addEventListener('click', (e) => {
      e.stopPropagation()
      currentIndex = (currentIndex - 1 + srcs.length) % srcs.length
      updateImage()
    })
    overlay.appendChild(prevBtn)

    const nextBtn = document.createElement('button')
    nextBtn.style.cssText = btnStyle + 'right: 16px;'
    nextBtn.textContent = '›'
    nextBtn.addEventListener('mouseenter', () => (nextBtn.style.background = 'rgba(255,255,255,0.3)'))
    nextBtn.addEventListener('mouseleave', () => (nextBtn.style.background = 'rgba(255,255,255,0.15)'))
    nextBtn.addEventListener('click', (e) => {
      e.stopPropagation()
      currentIndex = (currentIndex + 1) % srcs.length
      updateImage()
    })
    overlay.appendChild(nextBtn)
  }

  const closeLightbox = () => {
    overlay.style.opacity = '0'
    setTimeout(() => overlay.remove(), 200)
    document.removeEventListener('keydown', onKeyDown)
  }

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') closeLightbox()
    if (srcs.length > 1) {
      if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
        currentIndex = (currentIndex - 1 + srcs.length) % srcs.length
        updateImage()
      }
      if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
        currentIndex = (currentIndex + 1) % srcs.length
        updateImage()
      }
    }
  }

  overlay.addEventListener('click', closeLightbox)
  document.addEventListener('keydown', onKeyDown)

  document.body.appendChild(overlay)
  // フェードイン
  requestAnimationFrame(() => {
    overlay.style.opacity = '1'
  })
}

/**
 * コメントバッジにマウスホバーおよびタッチタップでのツールチップ表示イベントを登録する。
 * バー・行ヘッダーのドラッグやクリック選択への伝播を防ぎつつ、表示中のみグローバルリスナーを管理する。
 */
const bindCommentBadgeInteractions = (
  badge: HTMLElement,
  cache: Map<number, { data: Comment[]; fetchedAt: number }>,
  cacheKey: number,
  commentCount: number,
  fetchComments: () => Promise<Comment[]>,
) => {
  let tooltipEl: HTMLElement | null = null
  let hideTimeout: ReturnType<typeof setTimeout> | null = null
  let cleanupGlobalListeners: (() => void) | null = null
  let lastPointerType = 'mouse'

  const removeTooltip = () => {
    if (hideTimeout) {
      clearTimeout(hideTimeout)
      hideTimeout = null
    }
    if (cleanupGlobalListeners) {
      cleanupGlobalListeners()
      cleanupGlobalListeners = null
    }
    if (tooltipEl) {
      tooltipEl.remove()
      tooltipEl = null
    }
  }

  const showTooltip = () => {
    if (hideTimeout) {
      clearTimeout(hideTimeout)
      hideTimeout = null
    }
    if (tooltipEl) return

    document.querySelectorAll('[data-moguchart-comment-tooltip]').forEach((el) => el.remove())

    const colors = getTooltipColors()
    const el = document.createElement('div')
    el.setAttribute('data-moguchart-comment-tooltip', 'true')
    el.style.position = 'fixed'
    el.style.zIndex = '9999'
    el.style.backgroundColor = colors.bg
    el.style.color = colors.text
    el.style.border = `1px solid ${colors.border}`
    el.style.borderRadius = '8px'
    el.style.padding = '8px 12px'
    el.style.maxWidth = '320px'
    el.style.fontSize = '12px'
    el.style.boxShadow = '0 4px 12px rgba(0,0,0,0.15)'
    el.style.pointerEvents = 'none'

    const rect = badge.getBoundingClientRect()
    el.style.left = `${rect.left}px`
    el.style.top = `${rect.bottom + 4}px`
    tooltipEl = el

    const cached = cache.get(cacheKey)
    if (cached && Date.now() - cached.fetchedAt < 60000) {
      renderComments(el, cached.data, commentCount)
    } else {
      el.textContent = `コメント読み込み中... (${commentCount}件)`
      fetchComments()
        .then((comments) => {
          cache.set(cacheKey, { data: comments, fetchedAt: Date.now() })
          if (tooltipEl === el) {
            renderComments(el, comments, commentCount)
            adjustTooltipPosition(el, badge.getBoundingClientRect())
          }
        })
        .catch(() => {
          if (tooltipEl === el) el.textContent = 'コメントの読み込みに失敗しました'
        })
    }

    document.body.appendChild(el)
    adjustTooltipPosition(el, rect)

    const onOutsidePointerDown = (ev: PointerEvent) => {
      const path = typeof ev.composedPath === 'function' ? ev.composedPath() : []
      if (ev.target === badge || badge.contains(ev.target as Node) || path.includes(badge)) return
      removeTooltip()
    }
    const onScrollOrWheel = () => removeTooltip()
    document.addEventListener('pointerdown', onOutsidePointerDown, true)
    window.addEventListener('scroll', onScrollOrWheel, true)
    window.addEventListener('wheel', onScrollOrWheel, { passive: true })
    cleanupGlobalListeners = () => {
      document.removeEventListener('pointerdown', onOutsidePointerDown, true)
      window.removeEventListener('scroll', onScrollOrWheel, true)
      window.removeEventListener('wheel', onScrollOrWheel)
    }
  }

  const hideTooltip = () => {
    hideTimeout = setTimeout(removeTooltip, 100)
  }

  badge.style.userSelect = 'none'
  badge.style.setProperty('-webkit-user-select', 'none')

  badge.addEventListener('pointerdown', (e) => {
    lastPointerType = e.pointerType || 'mouse'
    e.stopPropagation()
    if (lastPointerType !== 'touch') {
      removeTooltip()
    }
  })
  badge.addEventListener('mousedown', (e) => {
    e.stopPropagation()
  })
  badge.addEventListener('dragstart', (e) => {
    e.preventDefault()
    e.stopPropagation()
  })
  badge.addEventListener('dblclick', (e) => {
    e.stopPropagation()
  })
  badge.addEventListener('mouseenter', () => {
    if (lastPointerType === 'touch') return
    showTooltip()
  })
  badge.addEventListener('mouseleave', () => {
    if (lastPointerType === 'touch') return
    hideTooltip()
  })
  badge.addEventListener('click', (e) => {
    e.stopPropagation()
    if (lastPointerType === 'touch') {
      if (tooltipEl) {
        removeTooltip()
      } else {
        showTooltip()
      }
    }
  })
}

interface ImageThumbnailInteractionOptions {
  popupAttr: string
  anchorAttr: string
  anchorId: string
  onBeforeSchedule?: () => void
  onCleanup?: () => void
  preventNativeDrag?: boolean
}

/**
 * 画像サムネイルにマウスホバー時のプレビューポップアップおよびクリック・タッチ時のライトボックス表示を登録する。
 */
const bindImageThumbnailInteractions = (
  thumbWrapper: HTMLElement,
  imageUrls: string[],
  options: ImageThumbnailInteractionOptions,
) => {
  thumbWrapper.style.cursor = 'zoom-in'
  thumbWrapper.style.userSelect = 'none'
  thumbWrapper.style.setProperty('-webkit-user-select', 'none')
  thumbWrapper.setAttribute(options.anchorAttr, options.anchorId)

  let popupEl: HTMLElement | null = null
  let popupShowTimeout: ReturnType<typeof setTimeout> | null = null
  let popupHideTimeout: ReturnType<typeof setTimeout> | null = null
  let cleanupGlobalListeners: (() => void) | null = null
  let lastPointerType = 'mouse'

  const clearShowTimeout = () => {
    if (popupShowTimeout) {
      clearTimeout(popupShowTimeout)
      popupShowTimeout = null
    }
  }

  const clearHideTimeout = () => {
    if (popupHideTimeout) {
      clearTimeout(popupHideTimeout)
      popupHideTimeout = null
    }
  }

  const removeImagePopup = () => {
    clearShowTimeout()
    clearHideTimeout()
    if (cleanupGlobalListeners) {
      cleanupGlobalListeners()
      cleanupGlobalListeners = null
    }
    options.onCleanup?.()
    if (popupEl) {
      popupEl.remove()
      popupEl = null
    }
  }

  const ensureGlobalListeners = () => {
    if (cleanupGlobalListeners) return
    const onOutsidePointerDown = (ev: PointerEvent) => {
      const path = typeof ev.composedPath === 'function' ? ev.composedPath() : []
      const isInsideThumb =
        ev.target === thumbWrapper || thumbWrapper.contains(ev.target as Node) || path.includes(thumbWrapper)
      const isInsidePopup =
        !!popupEl && (ev.target === popupEl || popupEl.contains(ev.target as Node) || path.includes(popupEl))
      if (!isInsideThumb && !isInsidePopup) {
        removeImagePopup()
      }
    }
    const onScroll = (ev: Event) => {
      if (popupEl && (ev.target === popupEl || popupEl.contains(ev.target as Node))) return
      removeImagePopup()
    }
    document.addEventListener('pointerdown', onOutsidePointerDown, true)
    window.addEventListener('scroll', onScroll, true)
    cleanupGlobalListeners = () => {
      document.removeEventListener('pointerdown', onOutsidePointerDown, true)
      window.removeEventListener('scroll', onScroll, true)
    }
  }

  const showImagePopup = () => {
    clearHideTimeout()
    clearShowTimeout()
    if (popupEl) return

    let anchorEl: HTMLElement = thumbWrapper
    if (!anchorEl.isConnected) {
      const latest = document.querySelector(`[${options.anchorAttr}="${options.anchorId}"]`) as HTMLElement | null
      if (latest && latest.isConnected) {
        anchorEl = latest
      } else {
        removeImagePopup()
        return
      }
    }

    document.querySelectorAll(`[${options.popupAttr}]`).forEach((el) => el.remove())
    options.onBeforeSchedule?.()

    const colors = getTooltipColors()
    const el = document.createElement('div')
    el.setAttribute(options.popupAttr, 'true')
    el.style.position = 'fixed'
    el.style.zIndex = '9999'
    el.style.backgroundColor = colors.bg
    el.style.border = `1px solid ${colors.border}`
    el.style.borderRadius = '8px'
    el.style.padding = '6px'
    el.style.boxShadow = '0 8px 24px rgba(0,0,0,0.25)'
    el.style.pointerEvents = 'auto'
    el.style.cursor = 'zoom-in'
    el.style.maxWidth = '400px'
    el.style.maxHeight = '320px'
    el.style.overflowY = imageUrls.length > 1 ? 'auto' : 'hidden'
    el.style.display = 'flex'
    el.style.flexDirection = 'column'
    el.style.gap = '4px'

    imageUrls.forEach((url, idx) => {
      const popupImg = document.createElement('img')
      setImageSrc(popupImg, url)
      popupImg.style.maxWidth = '388px'
      popupImg.style.maxHeight = imageUrls.length === 1 ? '296px' : '200px'
      popupImg.style.objectFit = 'contain'
      popupImg.style.display = 'block'
      popupImg.style.borderRadius = '4px'
      popupImg.style.cursor = 'zoom-in'
      popupImg.draggable = false

      popupImg.addEventListener('click', (e) => {
        e.stopPropagation()
        removeImagePopup()
        openImageLightbox(imageUrls, idx)
      })
      el.appendChild(popupImg)
    })

    el.addEventListener('mouseenter', () => {
      clearHideTimeout()
    })
    el.addEventListener('mouseleave', () => {
      popupHideTimeout = setTimeout(removeImagePopup, 100)
    })

    popupEl = el
    document.body.appendChild(el)
    ensureGlobalListeners()

    const rect = anchorEl.getBoundingClientRect()
    adjustTooltipPosition(el, rect)
  }

  const scheduleImagePopup = () => {
    clearHideTimeout()
    options.onBeforeSchedule?.()
    if (popupEl || popupShowTimeout) return
    ensureGlobalListeners()
    popupShowTimeout = setTimeout(showImagePopup, IMAGE_POPUP_DELAY)
  }

  const hideImagePopup = () => {
    clearShowTimeout()
    options.onCleanup?.()
    if (popupEl) {
      popupHideTimeout = setTimeout(removeImagePopup, 100)
    } else if (cleanupGlobalListeners) {
      cleanupGlobalListeners()
      cleanupGlobalListeners = null
    }
  }

  thumbWrapper.addEventListener('pointerdown', (e) => {
    lastPointerType = e.pointerType || 'mouse'
    e.stopPropagation()
  })
  thumbWrapper.addEventListener('mousedown', (e) => {
    e.stopPropagation()
  })
  thumbWrapper.addEventListener('dblclick', (e) => {
    e.stopPropagation()
  })
  if (options.preventNativeDrag) {
    thumbWrapper.addEventListener('dragstart', (e) => {
      e.preventDefault()
      e.stopPropagation()
    })
  }
  thumbWrapper.addEventListener('mouseenter', () => {
    if (lastPointerType === 'touch') return
    scheduleImagePopup()
  })
  thumbWrapper.addEventListener('mouseleave', () => {
    if (lastPointerType === 'touch') return
    hideImagePopup()
  })
  thumbWrapper.addEventListener('click', (e) => {
    e.stopPropagation()
    removeImagePopup()
    openImageLightbox(imageUrls, 0)
  })
}

export interface BarContentOptions {
  labelPosition?: 'inside' | 'auto' | 'right'
  barWidthPx?: number
  fontScale?: number
  barHeightPx?: number
  isDark?: boolean
  isExporting?: boolean
  showInsideProgressLabel?: boolean
}

const resolveIsDarkTheme = (explicitIsDark?: boolean): boolean => {
  if (typeof explicitIsDark === 'boolean') return explicitIsDark
  const chartEl = document.querySelector('gantt-chart')
  const chartTheme = chartEl?.getAttribute('theme')
  if (chartTheme === 'dark') return true
  if (chartTheme === 'light') return false
  return !!document.querySelector('.v-theme--dark')
}

const resolveIsExporting = (explicitIsExporting?: boolean): boolean => {
  if (explicitIsExporting === true) return true
  const chartEl = document.querySelector('gantt-chart') as { isExporting?: boolean } | null
  return chartEl?.isExporting === true
}

/**
 * 通常タスクバー内の右端に配置し、横スクロールでバー右端が画面外に見切れた際も
 * 可視範囲の右端に追従（position: sticky）する画像サムネイル要素を生成する。
 * エクスポート時（isExporting）は position: relative に切り替え、バー本来の右端位置に固定する。
 */
const createStickyBarThumbnail = (
  taskId: string,
  imageUrls: string[],
  isDark: boolean,
  isExporting: boolean,
): HTMLElement => {
  const thumbTrack = document.createElement('div')
  thumbTrack.setAttribute('data-task-thumb-track', taskId)
  thumbTrack.style.cssText =
    'position: absolute; inset: 0; padding: 0 4px; box-sizing: border-box; display: flex; justify-content: flex-end; align-items: stretch; pointer-events: none; overflow: clip; z-index: 3;'

  const thumbBg = isDark ? '#1e293b' : '#ffffff'
  const thumbBorder = isDark ? 'rgba(255, 255, 255, 0.45)' : 'rgba(15, 23, 42, 0.25)'
  const positionCss = isExporting ? 'position: relative;' : 'position: sticky; right: 4px;'
  const shadowCss = isExporting ? '' : ' box-shadow: -2px 0 6px rgba(0, 0, 0, 0.32), 0 1px 3px rgba(0, 0, 0, 0.28);'

  const thumbWrapper = document.createElement('span')
  thumbWrapper.style.cssText = `${positionCss} height: 100%; flex: 0 0 auto; box-sizing: border-box; aspect-ratio: 1; display: flex; align-items: center; justify-content: center; border-radius: 3px; overflow: hidden; background-color: ${thumbBg}; pointer-events: auto; cursor: zoom-in; border: 1px solid ${thumbBorder};${shadowCss}`

  const thumbImg = document.createElement('img')
  setImageSrc(thumbImg, imageUrls[0]!)
  thumbImg.style.cssText = 'width: 100%; height: 100%; object-fit: cover; display: block;'
  thumbImg.draggable = false
  thumbWrapper.appendChild(thumbImg)

  if (imageUrls.length > 1) {
    const countBadge = document.createElement('span')
    countBadge.style.cssText =
      'position: absolute; bottom: -1px; right: -1px; background: rgba(0,0,0,0.75); color: white; font-size: 8px; font-weight: bold; padding: 0 3px; border-radius: 3px 0 3px 0; line-height: 14px;'
    countBadge.textContent = `${imageUrls.length}`
    thumbWrapper.appendChild(countBadge)
  }

  bindImageThumbnailInteractions(thumbWrapper, imageUrls, {
    popupAttr: 'data-moguchart-image-popup',
    anchorAttr: 'data-task-thumb',
    anchorId: taskId,
    onBeforeSchedule: () => {
      hideGanttChartTooltips()
      forceCloseGanttChartTooltips()
      thumbWrapper.dispatchEvent(new CustomEvent('bar-mouseleave', { bubbles: true, composed: true }))
    },
    onCleanup: () => {
      restoreGanttChartTooltips()
    },
    preventNativeDrag: true,
  })

  thumbTrack.appendChild(thumbWrapper)
  return thumbTrack
}

export const barContent = (task: moguchart.GanttTask, options?: BarContentOptions) => {
  const preventNativeDrag = (el: HTMLElement) => {
    el.style.userSelect = 'none'
    el.style.setProperty('-webkit-user-select', 'none')
    el.addEventListener('dragstart', (e) => {
      e.preventDefault()
      e.stopPropagation()
    })
  }

  const isExporting = resolveIsExporting(options?.isExporting)

  // サマリータスクの場合（ブラケット形状に最適化した専用レイアウト）
  if (task.type === 'summary') {
    const reserveSummaryProgressRight =
      options?.showInsideProgressLabel === true &&
      (options?.barWidthPx === undefined || options.barWidthPx >= 110)
    const summaryContainer = document.createElement('div')
    summaryContainer.style.display = 'flex'
    summaryContainer.style.alignItems = 'center'
    summaryContainer.style.justifyContent = 'flex-start'
    summaryContainer.style.width = '100%'
    summaryContainer.style.height = '60%'
    summaryContainer.style.padding = reserveSummaryProgressRight
      ? '0 calc(46px * var(--moguchart-font-scale, 1)) 0 8px'
      : '0 8px'
    summaryContainer.style.boxSizing = 'border-box'
    summaryContainer.style.whiteSpace = 'nowrap'
    summaryContainer.style.overflow = 'clip'
    summaryContainer.style.pointerEvents = 'none'
    preventNativeDrag(summaryContainer)

    const stickySummaryInner = document.createElement('div')
    stickySummaryInner.style.cssText = isExporting
      ? 'display: inline-flex; align-items: center; gap: 6px; max-width: 100%; overflow: hidden;'
      : 'position: sticky; left: calc(var(--moguchart-row-header-width, 0px) + 8px); display: inline-flex; align-items: center; gap: 6px; max-width: 100%; overflow: hidden;'

    const iconSpan = document.createElement('span')
    iconSpan.style.fontSize = 'calc(10px * var(--moguchart-font-scale, 1))'
    iconSpan.style.opacity = '0.9'
    iconSpan.style.filter = 'drop-shadow(1px 1px 1px rgba(0,0,0,0.5))'
    iconSpan.textContent = '📁'
    stickySummaryInner.appendChild(iconSpan)

    const bgMatch = task.style ? task.style.match(/background-color:\s*([^;]+)/i) : null
    const bgColor = bgMatch?.[1]?.trim() || '#334155'
    const textColor = getContrastColor(bgColor)
    const isLightBg = textColor === '#000000'

    const nameSpan = document.createElement('span')
    nameSpan.style.cssText = `font-weight: 700; font-size: calc(11px * var(--moguchart-font-scale, 1)); text-shadow: ${
      isLightBg ? '0 1px 1px rgba(255,255,255,0.7)' : '1px 1px 2px rgba(0,0,0,0.6)'
    }; color: ${textColor}; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0;`
    const cleanName = (task.name || '').replace(/^[📁📂]\ufe0f?\s*/u, '')
    nameSpan.textContent = cleanName
    stickySummaryInner.appendChild(nameSpan)

    if (task.progress !== undefined && !Number.isNaN(task.progress)) {
      const progressBadge = document.createElement('span')
      progressBadge.style.cssText = `font-size: calc(10px * var(--moguchart-font-scale, 1)); font-weight: 700; background: ${
        isLightBg ? 'rgba(0,0,0,0.1)' : 'rgba(0,0,0,0.4)'
      }; color: ${textColor}; padding: 0px 5px; border-radius: 4px; text-shadow: ${
        isLightBg ? 'none' : '1px 1px 1px rgba(0,0,0,0.5)'
      }; flex-shrink: 0; border: 1px solid ${
        isLightBg ? 'rgba(0,0,0,0.2)' : 'rgba(255,255,255,0.2)'
      };`
      progressBadge.textContent = `${Math.round(task.progress)}%`
      stickySummaryInner.appendChild(progressBadge)
    }

    summaryContainer.appendChild(stickySummaryInner)
    return summaryContainer
  }

  const taskWithAttr = task as any
  const isMilestone = moguchart.isMilestoneTask(task) || taskWithAttr.attribute?.type === 'milestone'
  const labels = taskWithAttr.attribute?.labels as { name: string; color: string }[] | undefined
  const description = taskWithAttr.attribute?.description as string | undefined
  const commentCount = taskWithAttr.commentCount as number | undefined
  const isLocked = taskWithAttr.attribute?.lock === true

  // マイルストーンの場合: ダイヤ（◆）の右外側にタスク名・ロック・ラベル・コメント・画像サムネイルを横並び表示
  if (isMilestone) {
    const isDark = resolveIsDarkTheme(options?.isDark)
    const anchor = document.createElement('div')
    anchor.style.cssText =
      'position: absolute; left: 50%; top: 50%; width: 0; height: 0; transform: scale(calc(1 / 0.76)) rotate(-45deg); transform-origin: 0 0; pointer-events: none; user-select: none; -webkit-user-select: none; z-index: 2;'
    preventNativeDrag(anchor)

    const milestoneRow = document.createElement('div')
    milestoneRow.style.cssText =
      'position: absolute; left: 14px; top: 0; transform: translateY(-50%); display: flex; align-items: center; gap: 6px; white-space: nowrap; pointer-events: none; user-select: none; -webkit-user-select: none;'

    if (isLocked) {
      const lockIcon = document.createElement('span')
      lockIcon.style.fontSize = 'calc(11px * var(--moguchart-font-scale, 1))'
      lockIcon.style.flexShrink = '0'
      lockIcon.style.opacity = '0.85'
      lockIcon.textContent = '🔒'
      milestoneRow.appendChild(lockIcon)
    }

    const nameSpan = document.createElement('span')
    const textColor = isDark ? '#f8fafc' : '#0f172a'
    const textShadow = isDark
      ? '0 1px 2px rgba(0,0,0,0.9), 0 0 4px rgba(0,0,0,0.75)'
      : '0 1px 2px rgba(255,255,255,0.95), 0 0 4px rgba(255,255,255,0.85)'
    nameSpan.style.cssText = `font-weight: bold; font-size: calc(12px * var(--moguchart-font-scale, 1)); color: ${textColor}; text-shadow: ${textShadow}; white-space: nowrap;`

    const searchKeywords = (task as any)._searchKeywords as string[] | undefined
    if (searchKeywords && searchKeywords.length > 0) {
      highlightText(task.name || '', searchKeywords, nameSpan)
    } else {
      nameSpan.textContent = task.name || ''
    }
    milestoneRow.appendChild(nameSpan)

    if (labels && labels.length > 0) {
      const labelsContainer = document.createElement('div')
      labelsContainer.style.display = 'flex'
      labelsContainer.style.gap = '4px'
      labelsContainer.style.flexShrink = '0'

      labels.forEach((l) => {
        const labelSpan = document.createElement('span')
        labelSpan.style.backgroundColor = l.color
        labelSpan.style.color = getContrastColor(l.color)
        labelSpan.style.padding = '0px 6px'
        labelSpan.style.borderRadius = '3px'
        labelSpan.style.fontSize = 'calc(10px * var(--moguchart-font-scale, 1))'
        labelSpan.style.fontWeight = 'bold'
        labelSpan.textContent = l.name
        labelsContainer.appendChild(labelSpan)
      })
      milestoneRow.appendChild(labelsContainer)
    }

    if (commentCount && commentCount > 0) {
      const taskId = Number(task.id)
      const badge = document.createElement('span')
      badge.style.display = 'inline-flex'
      badge.style.alignItems = 'center'
      badge.style.gap = '2px'
      badge.style.backgroundColor = isDark ? 'rgba(255, 255, 255, 0.16)' : 'rgba(15, 23, 42, 0.1)'
      badge.style.color = textColor
      badge.style.padding = '0px 5px'
      badge.style.borderRadius = '8px'
      badge.style.fontSize = 'calc(10px * var(--moguchart-font-scale, 1))'
      badge.style.fontWeight = 'bold'
      badge.style.flexShrink = '0'
      badge.style.pointerEvents = 'auto'
      badge.style.cursor = 'default'
      badge.textContent = `💬 ${commentCount}`

      bindCommentBadgeInteractions(badge, commentsCache, taskId, commentCount, () => selectComments({ taskId }))

      milestoneRow.appendChild(badge)
    }

    const milestoneImageUrls = (taskWithAttr.attribute?.imageUrls as string[] | undefined)?.filter(Boolean)
    if (milestoneImageUrls && milestoneImageUrls.length > 0) {
      const thumbWrapper = document.createElement('span')
      thumbWrapper.style.cssText =
        'position: relative; width: 20px; height: 20px; flex-shrink: 0; display: inline-flex; align-items: center; justify-content: center; border-radius: 3px; overflow: hidden; background-color: rgba(128,128,128,0.2); pointer-events: auto; cursor: zoom-in; border: 1px solid rgba(128,128,128,0.35); user-select: none; -webkit-user-select: none;'
      const thumbImg = document.createElement('img')
      setImageSrc(thumbImg, milestoneImageUrls[0]!)
      thumbImg.style.cssText = 'width: 100%; height: 100%; object-fit: cover; display: block;'
      thumbImg.draggable = false
      thumbWrapper.appendChild(thumbImg)
      thumbWrapper.addEventListener('pointerdown', (e) => {
        e.stopPropagation()
      })
      thumbWrapper.addEventListener('mousedown', (e) => {
        e.stopPropagation()
      })
      thumbWrapper.addEventListener('dragstart', (e) => {
        e.preventDefault()
        e.stopPropagation()
      })
      thumbWrapper.addEventListener('dblclick', (e) => {
        e.stopPropagation()
      })
      thumbWrapper.addEventListener('click', (e) => {
        e.stopPropagation()
        openImageLightbox(milestoneImageUrls, 0)
      })
      milestoneRow.appendChild(thumbWrapper)
    }

    anchor.appendChild(milestoneRow)
    return anchor
  }

  const imageUrls = (taskWithAttr.attribute?.imageUrls as string[] | undefined)?.filter(Boolean)
  const hasImages = !!(imageUrls && imageUrls.length > 0)
  const scale = options?.fontScale ?? 1
  const barHeightPx = options?.barHeightPx ?? 32
  const barWidthPx = options?.barWidthPx
  const labelPosMode = options?.labelPosition ?? 'inside'

  const placeOutsideRight = (() => {
    if (labelPosMode === 'right') return true
    if (labelPosMode === 'auto' && typeof barWidthPx === 'number') {
      const nameWidth = moguchart.estimateTaskLabelWidth(task.name || '', scale)
      const lockWidth = isLocked ? Math.ceil(16 * scale) : 0
      const thumbReserve = hasImages ? Math.ceil(barHeightPx + 4) : 0
      return barWidthPx < nameWidth + lockWidth + thumbReserve
    }
    return false
  })()

  // タスク名ラベル等をバーの右外側に配置する場合（'right' または 'auto' でバー幅が狭い場合）
  if (placeOutsideRight) {
    const isDark = resolveIsDarkTheme(options?.isDark)
    const textColor = isDark ? '#f8fafc' : '#0f172a'
    const textShadow = isDark
      ? '0 1px 2px rgba(0,0,0,0.9), 0 0 4px rgba(0,0,0,0.75)'
      : '0 1px 2px rgba(255,255,255,0.95), 0 0 4px rgba(255,255,255,0.85)'

    const root = document.createElement('div')
    root.style.cssText =
      'position: relative; width: 100%; height: 100%; box-sizing: border-box; pointer-events: none; user-select: none; -webkit-user-select: none;'
    preventNativeDrag(root)

    const canFitThumbInside = hasImages && (barWidthPx === undefined || barWidthPx >= Math.ceil(barHeightPx * 0.85))

    if (hasImages && canFitThumbInside) {
      root.appendChild(createStickyBarThumbnail(String(task.id), imageUrls!, isDark, isExporting))
    }

    const outsideRow = document.createElement('div')
    outsideRow.style.cssText =
      'position: absolute; left: calc(100% + 8px); top: 50%; transform: translateY(-50%); display: flex; align-items: center; gap: 6px; white-space: nowrap; pointer-events: none; user-select: none; -webkit-user-select: none; z-index: 4;'

    if (isLocked) {
      const lockIcon = document.createElement('span')
      lockIcon.style.fontSize = 'calc(11px * var(--moguchart-font-scale, 1))'
      lockIcon.style.flexShrink = '0'
      lockIcon.style.opacity = '0.85'
      lockIcon.textContent = '🔒'
      outsideRow.appendChild(lockIcon)
    }

    const nameSpan = document.createElement('span')
    // バー外側ではタスクのカラーパレット文字色(task.labelStyle の color 等)を使わず、テーマに応じた高コントラスト文字色を優先適用する
    nameSpan.style.cssText = `${task.labelStyle || ''}; font-weight: bold; font-size: calc(12px * var(--moguchart-font-scale, 1)); color: ${textColor} !important; text-shadow: ${textShadow} !important; white-space: nowrap;`
    const searchKeywords = (task as any)._searchKeywords as string[] | undefined
    if (searchKeywords && searchKeywords.length > 0) {
      highlightText(task.name || '', searchKeywords, nameSpan)
    } else {
      nameSpan.textContent = task.name || ''
    }
    outsideRow.appendChild(nameSpan)

    if (labels && labels.length > 0) {
      const labelsContainer = document.createElement('div')
      labelsContainer.style.display = 'flex'
      labelsContainer.style.gap = '4px'
      labelsContainer.style.flexShrink = '0'

      labels.forEach((l) => {
        const labelSpan = document.createElement('span')
        labelSpan.style.backgroundColor = l.color
        labelSpan.style.color = getContrastColor(l.color)
        labelSpan.style.padding = '0px 6px'
        labelSpan.style.borderRadius = '3px'
        labelSpan.style.fontSize = 'calc(10px * var(--moguchart-font-scale, 1))'
        labelSpan.style.fontWeight = 'bold'
        labelSpan.textContent = l.name
        labelsContainer.appendChild(labelSpan)
      })
      outsideRow.appendChild(labelsContainer)
    }

    if (commentCount && commentCount > 0) {
      const taskId = Number(task.id)
      const badge = document.createElement('span')
      badge.style.display = 'inline-flex'
      badge.style.alignItems = 'center'
      badge.style.gap = '2px'
      badge.style.backgroundColor = isDark ? 'rgba(255, 255, 255, 0.16)' : 'rgba(15, 23, 42, 0.1)'
      badge.style.color = textColor
      badge.style.padding = '0px 5px'
      badge.style.borderRadius = '8px'
      badge.style.fontSize = 'calc(10px * var(--moguchart-font-scale, 1))'
      badge.style.fontWeight = 'bold'
      badge.style.flexShrink = '0'
      badge.style.pointerEvents = 'auto'
      badge.style.cursor = 'default'
      badge.textContent = `💬 ${commentCount}`

      bindCommentBadgeInteractions(badge, commentsCache, taskId, commentCount, () => selectComments({ taskId }))
      outsideRow.appendChild(badge)
    }

    if (hasImages && !canFitThumbInside) {
      const thumbWrapper = document.createElement('span')
      thumbWrapper.style.cssText =
        'position: relative; width: 20px; height: 20px; flex-shrink: 0; display: inline-flex; align-items: center; justify-content: center; border-radius: 3px; overflow: hidden; background-color: rgba(128,128,128,0.2); pointer-events: auto; cursor: zoom-in; border: 1px solid rgba(128,128,128,0.35);'
      const thumbImg = document.createElement('img')
      setImageSrc(thumbImg, imageUrls![0]!)
      thumbImg.style.cssText = 'width: 100%; height: 100%; object-fit: cover; display: block;'
      thumbImg.draggable = false
      thumbWrapper.appendChild(thumbImg)

      if (imageUrls!.length > 1) {
        const countBadge = document.createElement('span')
        countBadge.style.cssText =
          'position: absolute; bottom: -1px; right: -1px; background: rgba(0,0,0,0.7); color: white; font-size: 8px; font-weight: bold; padding: 0 3px; border-radius: 3px 0 3px 0; line-height: 14px;'
        countBadge.textContent = `${imageUrls!.length}`
        thumbWrapper.appendChild(countBadge)
      }

      bindImageThumbnailInteractions(thumbWrapper, imageUrls!, {
        popupAttr: 'data-moguchart-image-popup',
        anchorAttr: 'data-task-thumb',
        anchorId: String(task.id),
        onBeforeSchedule: () => {
          hideGanttChartTooltips()
          forceCloseGanttChartTooltips()
          thumbWrapper.dispatchEvent(new CustomEvent('bar-mouseleave', { bubbles: true, composed: true }))
        },
        onCleanup: () => {
          restoreGanttChartTooltips()
        },
        preventNativeDrag: true,
      })
      outsideRow.appendChild(thumbWrapper)
    }

    root.appendChild(outsideRow)
    return root
  }

  const isDark = resolveIsDarkTheme(options?.isDark)
  const reserveProgressRight =
    options?.showInsideProgressLabel === true &&
    (barWidthPx === undefined || barWidthPx >= 110)
  const container = document.createElement('div')
  container.style.display = 'flex'
  container.style.flexDirection = 'column'
  container.style.justifyContent = 'flex-start'
  container.style.alignItems = 'flex-start'
  container.style.width = '100%'
  container.style.height = '100%'
  container.style.boxSizing = 'border-box'
  container.style.whiteSpace = 'nowrap'
  // position: sticky を親の .scroll-container に対して機能させるため overflow: clip を使用する
  container.style.overflow = 'clip'
  container.style.padding = reserveProgressRight
    ? '2px calc(44px * var(--moguchart-font-scale, 1)) 2px 8px'
    : '2px 8px'
  container.style.pointerEvents = 'none'
  container.style.position = 'relative'
  preventNativeDrag(container)

  // 長いバーが横スクロールで見切れた際に行ヘッダー右端へ追従するスティッキーコンテナ（エクスポート時は通常フロー）
  const stickyContent = document.createElement('div')
  stickyContent.style.cssText = isExporting
    ? 'display: flex; flex-direction: column; align-items: flex-start; gap: 1px; max-width: 100%; overflow: hidden;'
    : 'position: sticky; left: calc(var(--moguchart-row-header-width, 0px) + 8px); display: flex; flex-direction: column; align-items: flex-start; gap: 1px; width: fit-content; max-width: 100%; overflow: hidden;'

  const headerContainer = document.createElement('div')
  headerContainer.style.display = 'flex'
  headerContainer.style.alignItems = 'center'
  headerContainer.style.gap = '6px'
  headerContainer.style.maxWidth = '100%'
  headerContainer.style.overflow = 'hidden'

  // ロックアイコン
  if (isLocked) {
    const lockIcon = document.createElement('span')
    lockIcon.style.fontSize = 'calc(11px * var(--moguchart-font-scale, 1))'
    lockIcon.style.flexShrink = '0'
    lockIcon.style.opacity = '0.85'
    lockIcon.style.filter = 'drop-shadow(1px 1px 1px rgba(0,0,0,0.4))'
    lockIcon.textContent = '🔒'
    headerContainer.appendChild(lockIcon)
  }

  const nameSpan = document.createElement('span')
  nameSpan.style.cssText = `font-weight: bold; font-size: calc(12px * var(--moguchart-font-scale, 1)); text-shadow: 1px 1px 2px rgba(0,0,0,0.5); color: white; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; ${task.labelStyle || ''}`

  const searchKeywords = (task as any)._searchKeywords as string[] | undefined
  if (searchKeywords && searchKeywords.length > 0) {
    highlightText(task.name || '', searchKeywords, nameSpan)
  } else {
    nameSpan.textContent = task.name || ''
  }
  headerContainer.appendChild(nameSpan)

  if (labels && labels.length > 0) {
    const labelsContainer = document.createElement('div')
    labelsContainer.style.display = 'flex'
    labelsContainer.style.gap = '4px'
    labelsContainer.style.flexShrink = '0'

    labels.forEach((l) => {
      const labelSpan = document.createElement('span')
      labelSpan.style.backgroundColor = l.color
      labelSpan.style.color = getContrastColor(l.color)
      labelSpan.style.padding = '0px 6px'
      labelSpan.style.borderRadius = '3px'
      labelSpan.style.fontSize = 'calc(10px * var(--moguchart-font-scale, 1))'
      labelSpan.style.fontWeight = 'bold'
      labelSpan.textContent = l.name
      labelsContainer.appendChild(labelSpan)
    })
    headerContainer.appendChild(labelsContainer)
  }

  // コメントバッジ
  if (commentCount && commentCount > 0) {
    const taskId = Number(task.id)
    const badge = document.createElement('span')
    badge.style.display = 'inline-flex'
    badge.style.alignItems = 'center'
    badge.style.gap = '2px'
    badge.style.backgroundColor = 'rgba(255, 255, 255, 0.25)'
    badge.style.color = 'white'
    badge.style.padding = '0px 5px'
    badge.style.borderRadius = '8px'
    badge.style.fontSize = 'calc(10px * var(--moguchart-font-scale, 1))'
    badge.style.fontWeight = 'bold'
    badge.style.flexShrink = '0'
    badge.style.textShadow = '1px 1px 2px rgba(0,0,0,0.5)'
    badge.style.pointerEvents = 'auto'
    badge.style.cursor = 'default'
    badge.textContent = `💬 ${commentCount}`

    bindCommentBadgeInteractions(badge, commentsCache, taskId, commentCount, () => selectComments({ taskId }))

    headerContainer.appendChild(badge)
  }

  // 画像サムネイル（バー右端に見切れ追従する Sticky レイアウト）
  if (imageUrls && imageUrls.length > 0) {
    container.appendChild(createStickyBarThumbnail(String(task.id), imageUrls, isDark, isExporting))
  }

  stickyContent.appendChild(headerContainer)

  if (description) {
    const descSpan = document.createElement('span')
    descSpan.style.cssText = `font-size: calc(10px * var(--moguchart-font-scale, 1)); opacity: 0.9; text-shadow: 1px 1px 2px rgba(0,0,0,0.5); color: white; overflow: hidden; text-overflow: ellipsis; max-width: 100%; display: block; ${task.labelStyle || ''}`
    if (searchKeywords && searchKeywords.length > 0) {
      highlightText(description, searchKeywords, descSpan)
    } else {
      descSpan.textContent = description
    }
    stickyContent.appendChild(descSpan)
  }

  container.appendChild(stickyContent)

  return container
}

export interface TooltipOptions {
  calendarMode?: moguchart.AutoScheduleCalendarMode
  isHoliday?: moguchart.GanttHolidayChecker
  nonWorkingDays?: number[]
  floatInfo?: moguchart.TaskFloatInfo | null
  isDark?: boolean
}

export const countWorkingDays = (
  start: dayjs.Dayjs,
  days: number,
  isNonWorkingDay: (dayStartMs: number) => boolean,
): number => {
  let workingDays = 0
  const baseDay = start.startOf('day')
  const limit = Math.min(days, 10000)
  for (let i = 0; i < limit; i++) {
    const dayStartMs = baseDay.add(i, 'day').valueOf()
    if (!isNonWorkingDay(dayStartMs)) {
      workingDays++
    }
  }
  return workingDays
}

export const tooltip = (task: moguchart.GanttTask, isHourly?: boolean, options?: TooltipOptions) => {
  const isSummary = task.type === 'summary'
  const taskWithAttr = task as any
  const isMilestone = moguchart.isMilestoneTask(task) || taskWithAttr.attribute?.type === 'milestone'
  const labels = taskWithAttr.attribute?.labels as { name: string; color: string }[] | undefined
  const description = taskWithAttr.attribute?.description as string | undefined
  const progress = isSummary ? task.progress : (taskWithAttr.attribute?.progress as number | undefined)
  const isNonWorkingDay = !isHourly
    ? moguchart.createNonWorkingDayChecker(
        options?.calendarMode,
        options?.isHoliday,
        options?.nonWorkingDays,
      )
    : null

  const container = document.createElement('div')
  container.style.display = 'flex'
  container.style.flexDirection = 'column'
  container.style.gap = '4px'
  container.style.padding = '8px'
  container.style.maxWidth = '320px'

  // 日付
  const dateSpan = document.createElement('div')
  dateSpan.style.fontSize = '11px'
  dateSpan.style.opacity = '0.9'
  const start = dayjs(task.start)
  const end = dayjs(task.end)

  if (isMilestone) {
    dateSpan.textContent = isHourly ? start.format('YYYY/MM/DD HH:mm') : start.format('YYYY/MM/DD')
  } else if (isHourly) {
    const diffMinutes = end.diff(start, 'minute')
    const diffHours = diffMinutes / 60
    const hoursStr = Number.isInteger(diffHours) ? diffHours.toString() : diffHours.toFixed(1)
    dateSpan.textContent = `${start.format('YYYY/MM/DD HH:mm')} - ${end.format('YYYY/MM/DD HH:mm')} (${hoursStr}時間)`
  } else {
    let displayEnd = end
    let days = Math.max(1, end.diff(start, 'day'))
    if (start.isBefore(end) && end.hour() === 0 && end.minute() === 0) {
      displayEnd = end.subtract(1, 'day')
    } else {
      days = Math.max(1, Math.round(end.diff(start, 'day', true)))
    }
    const workingDays = isNonWorkingDay ? countWorkingDays(start, days, isNonWorkingDay) : null
    const daysText = workingDays !== null ? `${days}日 / 稼働${workingDays}日` : `${days}日`
    dateSpan.textContent = `${start.format('YYYY/MM/DD')} - ${displayEnd.format('YYYY/MM/DD')} (${daysText})`
  }
  container.appendChild(dateSpan)

  // ベースライン（スナップショット計画）情報
  if (task.baseline && task.baseline.start && task.baseline.end) {
    const bStart = dayjs(task.baseline.start)
    const bEnd = dayjs(task.baseline.end)
    let bDisplayEnd = bEnd
    let bDays = Math.max(1, bEnd.diff(bStart, 'day'))
    if (!isHourly && bStart.isBefore(bEnd) && bEnd.hour() === 0 && bEnd.minute() === 0) {
      bDisplayEnd = bEnd.subtract(1, 'day')
    } else if (!isHourly) {
      bDays = Math.max(1, Math.round(bEnd.diff(bStart, 'day', true)))
    }

    const baselineDiv = document.createElement('div')
    baselineDiv.style.fontSize = '11px'
    baselineDiv.style.marginTop = '2px'
    baselineDiv.style.marginBottom = '2px'
    baselineDiv.style.padding = '3px 6px'
    baselineDiv.style.borderRadius = '4px'
    baselineDiv.style.backgroundColor = 'rgba(128, 128, 128, 0.15)'
    baselineDiv.style.display = 'flex'
    baselineDiv.style.alignItems = 'center'
    baselineDiv.style.justifyContent = 'space-between'
    baselineDiv.style.gap = '6px'

    const { isDelayed, delayDays, isAhead, aheadDays } = moguchart.calculateTaskDelay(task)

    let statusText = '計画通り'
    let statusColor = '#94a3b8'
    if (isDelayed) {
      statusText = `+${delayDays}日遅れ`
      statusColor = '#ef4444'
    } else if (isAhead) {
      statusText = `-${aheadDays}日前倒し`
      statusColor = '#10b981'
    }

    const bWorkingDays = isNonWorkingDay ? countWorkingDays(bStart, bDays, isNonWorkingDay) : null
    const bDaysText = bWorkingDays !== null ? `${bDays}日 / 稼働${bWorkingDays}日` : `${bDays}日`
    const bDateText = isMilestone
      ? isHourly
        ? bStart.format('MM/DD HH:mm')
        : bStart.format('YYYY/MM/DD')
      : isHourly
        ? `${bStart.format('MM/DD HH:mm')} - ${bEnd.format('MM/DD HH:mm')}`
        : `${bStart.format('YYYY/MM/DD')} - ${bDisplayEnd.format('YYYY/MM/DD')} (${bDaysText})`

    const planSpan = document.createElement('span')
    planSpan.style.opacity = '0.85'
    planSpan.textContent = `計画: ${bDateText}`
    const baselineStatusSpan = document.createElement('span')
    baselineStatusSpan.style.color = statusColor
    baselineStatusSpan.style.fontWeight = 'bold'
    baselineStatusSpan.style.whiteSpace = 'nowrap'
    baselineStatusSpan.textContent = statusText
    baselineDiv.appendChild(planSpan)
    baselineDiv.appendChild(baselineStatusSpan)
    container.appendChild(baselineDiv)
  }

  // デッドライン（期限）情報（サマリータスクは対象外）
  if (task.deadline && !isSummary) {
    const dDate = dayjs(task.deadline)
    let displayDeadline = dDate
    if (!isMilestone && !isHourly && dDate.hour() === 0 && dDate.minute() === 0) {
      displayDeadline = dDate.subtract(1, 'day')
    }
    const deadlineText = isHourly ? displayDeadline.format('YYYY/MM/DD HH:mm') : displayDeadline.format('YYYY/MM/DD')
    const { isOverdue, overdueDays, remainingDays } = moguchart.calculateTaskDeadline(task)

    const deadlineDiv = document.createElement('div')
    deadlineDiv.style.fontSize = '11px'
    deadlineDiv.style.marginTop = '2px'
    deadlineDiv.style.marginBottom = '2px'
    deadlineDiv.style.padding = '3px 6px'
    deadlineDiv.style.borderRadius = '4px'
    deadlineDiv.style.backgroundColor = isOverdue ? 'rgba(239, 68, 68, 0.15)' : 'rgba(128, 128, 128, 0.15)'
    deadlineDiv.style.display = 'flex'
    deadlineDiv.style.alignItems = 'center'
    deadlineDiv.style.justifyContent = 'space-between'
    deadlineDiv.style.gap = '6px'

    const statusText = isOverdue
      ? `+${overdueDays}日超過`
      : remainingDays > 0
        ? `残り${remainingDays}日`
        : '期限内'
    const statusColor = isOverdue ? '#ef4444' : '#10b981'

    const deadlineLabelSpan = document.createElement('span')
    deadlineLabelSpan.style.opacity = '0.85'
    deadlineLabelSpan.textContent = `期限: ${deadlineText}`
    const deadlineStatusSpan = document.createElement('span')
    deadlineStatusSpan.style.color = statusColor
    deadlineStatusSpan.style.fontWeight = 'bold'
    deadlineStatusSpan.style.whiteSpace = 'nowrap'
    deadlineStatusSpan.textContent = statusText
    deadlineDiv.appendChild(deadlineLabelSpan)
    deadlineDiv.appendChild(deadlineStatusSpan)
    container.appendChild(deadlineDiv)
  }

  // スケジュール制約情報（サマリータスクは対象外）
  const constraintType = task.constraintType || taskWithAttr.attribute?.constraintType
  const constraintDateRaw = task.constraintDate || taskWithAttr.attribute?.constraintDate
  if (!isSummary && constraintType && constraintDateRaw) {
    const cDate = dayjs(constraintDateRaw)
    let displayConstraint = cDate
    if (constraintType === 'FNLT' && !isMilestone && !isHourly && cDate.hour() === 0 && cDate.minute() === 0) {
      displayConstraint = cDate.subtract(1, 'day')
    }
    const cDateText = isHourly ? displayConstraint.format('YYYY/MM/DD HH:mm') : displayConstraint.format('YYYY/MM/DD')
    const cLabel = constraintType === 'SNET' ? '指定日以降に開始 (SNET)' : '指定日までに終了 (FNLT)'

    const constraintDiv = document.createElement('div')
    constraintDiv.style.fontSize = '11px'
    constraintDiv.style.marginTop = '1px'
    constraintDiv.style.marginBottom = '2px'
    constraintDiv.style.padding = '2px 6px'
    constraintDiv.style.borderRadius = '4px'
    constraintDiv.style.backgroundColor = 'rgba(59, 130, 246, 0.15)'
    constraintDiv.style.display = 'flex'
    constraintDiv.style.alignItems = 'center'
    constraintDiv.style.justifyContent = 'space-between'
    constraintDiv.style.gap = '6px'
    const cLabelSpan = document.createElement('span')
    cLabelSpan.style.opacity = '0.85'
    cLabelSpan.textContent = `制約: ${cLabel}`
    const cDateSpan = document.createElement('span')
    cDateSpan.style.color = '#60a5fa'
    cDateSpan.style.fontWeight = 'bold'
    cDateSpan.style.whiteSpace = 'nowrap'
    cDateSpan.textContent = cDateText
    constraintDiv.appendChild(cLabelSpan)
    constraintDiv.appendChild(cDateSpan)
    container.appendChild(constraintDiv)
  }

  // フロート／スラック（余裕日数）情報（サマリータスクは対象外）
  const floatInfo = options?.floatInfo
  if (!isSummary && floatInfo) {
    const tfDays = floatInfo.totalFloatWorkingDays ?? floatInfo.totalFloatDays
    const ffDays = floatInfo.freeFloatWorkingDays ?? floatInfo.freeFloatDays
    const isWorkingBasis = floatInfo.totalFloatWorkingDays !== undefined

    const floatDiv = document.createElement('div')
    floatDiv.style.fontSize = '11px'
    floatDiv.style.marginTop = '1px'
    floatDiv.style.marginBottom = '2px'
    floatDiv.style.padding = '2px 6px'
    floatDiv.style.borderRadius = '4px'
    floatDiv.style.backgroundColor = floatInfo.isNegative
      ? 'rgba(239, 68, 68, 0.16)'
      : floatInfo.isCritical
        ? 'rgba(245, 158, 11, 0.16)'
        : 'rgba(56, 189, 248, 0.15)'
    floatDiv.style.display = 'flex'
    floatDiv.style.alignItems = 'center'
    floatDiv.style.justifyContent = 'space-between'
    floatDiv.style.gap = '6px'

    const floatLabelSpan = document.createElement('span')
    floatLabelSpan.style.opacity = '0.85'
    floatLabelSpan.textContent = isWorkingBasis ? '稼働余裕:' : '余裕日数:'

    const floatValueSpan = document.createElement('span')
    floatValueSpan.style.color = floatInfo.isNegative
      ? '#ef4444'
      : floatInfo.isCritical
        ? '#f59e0b'
        : '#38bdf8'
    floatValueSpan.style.fontWeight = 'bold'
    floatValueSpan.style.whiteSpace = 'nowrap'
    floatValueSpan.textContent = `全 ${tfDays}日 / 自由 ${ffDays}日`

    floatDiv.appendChild(floatLabelSpan)
    floatDiv.appendChild(floatValueSpan)
    container.appendChild(floatDiv)
  }

  // タスク名
  const nameSpan = document.createElement('div')
  nameSpan.style.fontWeight = 'bold'
  nameSpan.style.fontSize = '14px'
  nameSpan.style.marginBottom = '4px'
  if (isSummary) {
    const badgeSpan = document.createElement('span')
    badgeSpan.style.cssText =
      'opacity: 0.85; font-size: 11px; display: flex; align-items: center; gap: 4px; margin-bottom: 2px;'
    badgeSpan.appendChild(document.createTextNode('📁 '))
    const badgeLabel = document.createElement('span')
    badgeLabel.textContent = 'サマリータスク（配下集計）'
    badgeSpan.appendChild(badgeLabel)
    nameSpan.appendChild(badgeSpan)
    const titleText = document.createElement('span')
    titleText.textContent = task.name || ''
    nameSpan.appendChild(titleText)
  } else if (isMilestone) {
    const badgeSpan = document.createElement('span')
    badgeSpan.style.cssText =
      'opacity: 0.85; font-size: 11px; display: flex; align-items: center; gap: 4px; margin-bottom: 2px;'
    const iconSpan = document.createElement('span')
    iconSpan.style.color = '#a78bfa'
    iconSpan.textContent = '◆'
    const badgeLabel = document.createElement('span')
    badgeLabel.textContent = 'マイルストーン'
    badgeSpan.appendChild(iconSpan)
    badgeSpan.appendChild(document.createTextNode(' '))
    badgeSpan.appendChild(badgeLabel)
    nameSpan.appendChild(badgeSpan)
    const titleText = document.createElement('span')
    titleText.textContent = task.name || ''
    nameSpan.appendChild(titleText)
  } else {
    nameSpan.textContent = task.name || ''
  }
  container.appendChild(nameSpan)

  // ラベル
  if (labels && labels.length > 0) {
    const labelsContainer = document.createElement('div')
    labelsContainer.style.display = 'flex'
    labelsContainer.style.flexWrap = 'wrap'
    labelsContainer.style.gap = '4px'
    labelsContainer.style.marginBottom = '4px'

    labels.forEach((l) => {
      const labelSpan = document.createElement('span')
      labelSpan.style.backgroundColor = l.color
      labelSpan.style.color = getContrastColor(l.color)
      labelSpan.style.padding = '2px 6px'
      labelSpan.style.borderRadius = '4px'
      labelSpan.style.fontSize = '10px'
      labelSpan.style.fontWeight = 'bold'
      labelSpan.textContent = l.name
      labelsContainer.appendChild(labelSpan)
    })
    container.appendChild(labelsContainer)
  }

  // 説明
  if (description) {
    const descDiv = document.createElement('div')
    descDiv.style.fontSize = '12px'
    descDiv.style.whiteSpace = 'pre-wrap' // 改行を保持
    descDiv.style.opacity = '0.7'
    descDiv.style.marginTop = '4px'
    descDiv.style.paddingTop = '4px'
    descDiv.style.borderTop = '1px solid rgba(128, 128, 128, 0.3)'
    descDiv.textContent = description
    container.appendChild(descDiv)
  }

  // 担当者
  const assignees = taskWithAttr.attribute?.assignees as string[] | undefined
  if (assignees && assignees.length > 0) {
    const assigneesDiv = document.createElement('div')
    assigneesDiv.style.fontSize = '12px'
    assigneesDiv.style.marginTop = '4px'
    assigneesDiv.style.paddingTop = '4px'
    assigneesDiv.style.borderTop = '1px solid rgba(128, 128, 128, 0.3)'
    assigneesDiv.style.display = 'flex'
    assigneesDiv.style.alignItems = 'center'
    assigneesDiv.style.gap = '4px'
    assigneesDiv.style.flexWrap = 'wrap'

    const titleSpan = document.createElement('span')
    titleSpan.style.opacity = '0.7'
    titleSpan.textContent = '担当:'
    assigneesDiv.appendChild(titleSpan)

    assignees.forEach((identifier) => {
      const chip = document.createElement('span')
      chip.style.cssText =
        'background-color: rgba(128, 128, 128, 0.2); padding: 1px 6px; border-radius: 10px; font-size: 11px;'
      const displayName = userDisplayNameResolver ? userDisplayNameResolver(identifier) : identifier
      chip.textContent = displayName
      if (displayName !== identifier) {
        chip.title = identifier
      }
      assigneesDiv.appendChild(chip)
    })
    container.appendChild(assigneesDiv)
  }

  // 進捗率（マイルストーン以外）
  if (!isMilestone && progress != null && progress >= 0) {
    const clampedProgress = Math.min(100, Math.max(0, progress))
    const progressDiv = document.createElement('div')
    progressDiv.style.fontSize = '12px'
    progressDiv.style.marginTop = '4px'
    progressDiv.style.paddingTop = '4px'
    progressDiv.style.borderTop = '1px solid rgba(128, 128, 128, 0.3)'

    const progressHeader = document.createElement('div')
    progressHeader.style.display = 'flex'
    progressHeader.style.justifyContent = 'space-between'
    progressHeader.style.alignItems = 'center'
    progressHeader.style.marginBottom = '4px'
    const progressTitle = document.createElement('span')
    progressTitle.textContent = '進捗'
    const progressValue = document.createElement('span')
    progressValue.style.fontWeight = 'bold'
    if (task.baseline && typeof task.baseline.progress === 'number') {
      progressValue.textContent = `${clampedProgress}% `
      const baselineProgressSpan = document.createElement('span')
      baselineProgressSpan.style.cssText = 'font-size: 11px; font-weight: normal; opacity: 0.75;'
      baselineProgressSpan.textContent = `(計画: ${task.baseline.progress}%)`
      progressValue.appendChild(baselineProgressSpan)
    } else {
      progressValue.textContent = `${clampedProgress}%`
    }
    progressHeader.appendChild(progressTitle)
    progressHeader.appendChild(progressValue)
    progressDiv.appendChild(progressHeader)

    const barBg = document.createElement('div')
    barBg.style.cssText =
      'width: 100%; height: 6px; background-color: rgba(128,128,128,0.3); border-radius: 3px; overflow: hidden;'
    const barFill = document.createElement('div')
    barFill.style.cssText = `width: ${clampedProgress}%; height: 100%; background-color: #4caf50; border-radius: 3px;`
    barBg.appendChild(barFill)
    progressDiv.appendChild(barBg)

    container.appendChild(progressDiv)
  }

  // 画像プレビュー（クリックでライトボックス拡大表示に対応）
  const tooltipImageUrls = ((task as any).attribute?.imageUrls as string[] | undefined)?.filter(Boolean)
  if (tooltipImageUrls && tooltipImageUrls.length > 0) {
    const isDark = resolveIsDarkTheme(options?.isDark)
    const accentColor = isDark ? '#2563eb' : '#60a5fa'
    const moreHoverBg = isDark ? 'rgba(15, 23, 42, 0.1)' : 'rgba(255, 255, 255, 0.15)'

    const imgDiv = document.createElement('div')
    imgDiv.style.marginTop = '4px'
    imgDiv.style.paddingTop = '4px'
    imgDiv.style.borderTop = '1px solid rgba(128, 128, 128, 0.3)'
    imgDiv.style.display = 'flex'
    imgDiv.style.flexDirection = 'column'
    imgDiv.style.gap = '4px'

    // 最初の1枚だけプレビュー表示（クリックで1枚目からライトボックスを開く）
    const imgWrapper = document.createElement('div')
    imgWrapper.setAttribute('data-moguchart-tooltip-image', '0')
    imgWrapper.setAttribute('role', 'button')
    imgWrapper.setAttribute('aria-label', '画像を拡大表示')
    imgWrapper.style.cssText =
      'position: relative; display: inline-flex; align-items: center; justify-content: center; align-self: center; border-radius: 6px; overflow: hidden; cursor: zoom-in; border: 1.5px solid transparent; transition: border-color 0.15s ease, box-shadow 0.15s ease;'

    const imgEl = document.createElement('img')
    setImageSrc(imgEl, tooltipImageUrls[0]!)
    imgEl.style.maxWidth = '280px'
    imgEl.style.maxHeight = '160px'
    imgEl.style.objectFit = 'contain'
    imgEl.style.borderRadius = '4px'
    imgEl.style.display = 'block'
    imgEl.style.transition = 'transform 0.15s ease'
    imgEl.draggable = false
    imgWrapper.appendChild(imgEl)

    // クリック拡大可能であることを示す虫眼鏡バッジ
    const zoomBadge = document.createElement('span')
    zoomBadge.style.cssText =
      'position: absolute; right: 6px; bottom: 6px; width: 22px; height: 22px; border-radius: 50%; background: rgba(15, 23, 42, 0.65); color: #ffffff; display: inline-flex; align-items: center; justify-content: center; pointer-events: none; box-shadow: 0 1px 4px rgba(0, 0, 0, 0.35); transition: background-color 0.15s ease, transform 0.15s ease;'
    const zoomSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    zoomSvg.setAttribute('width', '13')
    zoomSvg.setAttribute('height', '13')
    zoomSvg.setAttribute('viewBox', '0 0 24 24')
    zoomSvg.setAttribute('fill', 'none')
    zoomSvg.setAttribute('stroke', 'currentColor')
    zoomSvg.setAttribute('stroke-width', '2.4')
    zoomSvg.setAttribute('stroke-linecap', 'round')
    zoomSvg.setAttribute('stroke-linejoin', 'round')
    const zoomCircle = document.createElementNS('http://www.w3.org/2000/svg', 'circle')
    zoomCircle.setAttribute('cx', '11')
    zoomCircle.setAttribute('cy', '11')
    zoomCircle.setAttribute('r', '7')
    const zoomLine = document.createElementNS('http://www.w3.org/2000/svg', 'line')
    zoomLine.setAttribute('x1', '20')
    zoomLine.setAttribute('y1', '20')
    zoomLine.setAttribute('x2', '16.2')
    zoomLine.setAttribute('y2', '16.2')
    const zoomPlusV = document.createElementNS('http://www.w3.org/2000/svg', 'line')
    zoomPlusV.setAttribute('x1', '11')
    zoomPlusV.setAttribute('y1', '8')
    zoomPlusV.setAttribute('x2', '11')
    zoomPlusV.setAttribute('y2', '14')
    const zoomPlusH = document.createElementNS('http://www.w3.org/2000/svg', 'line')
    zoomPlusH.setAttribute('x1', '8')
    zoomPlusH.setAttribute('y1', '11')
    zoomPlusH.setAttribute('x2', '14')
    zoomPlusH.setAttribute('y2', '11')
    zoomSvg.append(zoomCircle, zoomLine, zoomPlusV, zoomPlusH)
    zoomBadge.appendChild(zoomSvg)
    imgWrapper.appendChild(zoomBadge)

    imgWrapper.addEventListener('mouseenter', () => {
      imgWrapper.style.borderColor = accentColor
      imgWrapper.style.boxShadow = `0 0 0 2px ${isDark ? 'rgba(37, 99, 235, 0.25)' : 'rgba(96, 165, 250, 0.3)'}`
      zoomBadge.style.background = 'rgba(15, 23, 42, 0.92)'
      zoomBadge.style.transform = 'scale(1.08)'
      imgEl.style.transform = 'scale(1.02)'
    })
    imgWrapper.addEventListener('mouseleave', () => {
      imgWrapper.style.borderColor = 'transparent'
      imgWrapper.style.boxShadow = 'none'
      zoomBadge.style.background = 'rgba(15, 23, 42, 0.65)'
      zoomBadge.style.transform = 'scale(1)'
      imgEl.style.transform = 'scale(1)'
    })
    imgWrapper.addEventListener('pointerdown', (e) => {
      e.stopPropagation()
    })
    imgWrapper.addEventListener('mousedown', (e) => {
      e.stopPropagation()
    })
    imgWrapper.addEventListener('click', (e) => {
      e.stopPropagation()
      forceCloseGanttChartTooltips()
      openImageLightbox(tooltipImageUrls, 0)
    })
    imgDiv.appendChild(imgWrapper)

    if (tooltipImageUrls.length > 1) {
      const moreDiv = document.createElement('div')
      moreDiv.setAttribute('data-moguchart-tooltip-image', '1')
      moreDiv.setAttribute('role', 'button')
      moreDiv.setAttribute('aria-label', `他 ${tooltipImageUrls.length - 1} 枚の画像を拡大表示`)
      moreDiv.style.cssText =
        'font-size: 11px; opacity: 0.8; text-align: center; cursor: zoom-in; padding: 3px 8px; border-radius: 4px; transition: background-color 0.15s ease, opacity 0.15s ease;'
      moreDiv.textContent = `🖼️ 他 ${tooltipImageUrls.length - 1} 枚の画像`
      moreDiv.addEventListener('mouseenter', () => {
        moreDiv.style.backgroundColor = moreHoverBg
        moreDiv.style.opacity = '1'
        moreDiv.style.textDecoration = 'underline'
      })
      moreDiv.addEventListener('mouseleave', () => {
        moreDiv.style.backgroundColor = 'transparent'
        moreDiv.style.opacity = '0.8'
        moreDiv.style.textDecoration = 'none'
      })
      moreDiv.addEventListener('pointerdown', (e) => {
        e.stopPropagation()
      })
      moreDiv.addEventListener('mousedown', (e) => {
        e.stopPropagation()
      })
      moreDiv.addEventListener('click', (e) => {
        e.stopPropagation()
        forceCloseGanttChartTooltips()
        openImageLightbox(tooltipImageUrls, 1)
      })
      imgDiv.appendChild(moreDiv)
    }
    container.appendChild(imgDiv)
  }

  return container
}

export const rowHeaderContent = (row: moguchart.GanttRow, barHeight: number = 38) => {
  const rowWithAttr = row as any
  const description = rowWithAttr.attribute?.description as string | undefined
  const commentCount = rowWithAttr.commentCount as number | undefined
  const labels = rowWithAttr.attribute?.labels as { name: string; color: string }[] | undefined
  const rowImageUrls = (rowWithAttr.attribute?.imageUrls as string[] | undefined)?.filter(Boolean)

  const container = document.createElement('div')
  container.style.display = 'flex'
  container.style.flexDirection = 'column'
  container.style.justifyContent = 'start'
  container.style.height = '100%'
  container.style.padding = '4px 8px'
  container.style.overflow = 'hidden'
  container.style.width = '100%'
  container.style.boxSizing = 'border-box'
  container.style.position = 'relative'
  container.style.zIndex = '1'
  container.style.pointerEvents = 'none'
  container.style.userSelect = 'none'

  const nameRow = document.createElement('div')
  nameRow.style.display = 'flex'
  nameRow.style.alignItems = 'center'
  nameRow.style.gap = '6px'
  nameRow.style.overflow = 'hidden'

  const nameDiv = document.createElement('div')
  nameDiv.style.fontWeight = 'bold'
  nameDiv.style.fontSize = 'calc(14px * var(--moguchart-font-scale, 1))'
  nameDiv.style.whiteSpace = 'nowrap'
  nameDiv.style.overflow = 'hidden'
  nameDiv.style.textOverflow = 'ellipsis'
  nameDiv.style.color = 'rgb(var(--v-theme-on-surface))'

  const searchKeywords = (row as any)._searchKeywords as string[] | undefined
  if (searchKeywords && searchKeywords.length > 0) {
    highlightText(row.name, searchKeywords, nameDiv)
  } else {
    nameDiv.textContent = row.name
  }
  nameRow.appendChild(nameDiv)

  if (labels && labels.length > 0) {
    const labelsContainer = document.createElement('div')
    labelsContainer.style.display = 'flex'
    labelsContainer.style.gap = '3px'
    labelsContainer.style.flexShrink = '0'

    labels.forEach((l) => {
      const labelSpan = document.createElement('span')
      labelSpan.style.backgroundColor = l.color
      labelSpan.style.color = getContrastColor(l.color)
      labelSpan.style.padding = '0px 5px'
      labelSpan.style.borderRadius = '3px'
      labelSpan.style.fontSize = 'calc(10px * var(--moguchart-font-scale, 1))'
      labelSpan.style.fontWeight = 'bold'
      labelSpan.style.lineHeight = 'calc(16px * var(--moguchart-font-scale, 1))'
      labelSpan.style.flexShrink = '0'
      labelSpan.textContent = l.name
      labelsContainer.appendChild(labelSpan)
    })
    nameRow.appendChild(labelsContainer)
  }

  if (commentCount && commentCount > 0) {
    const rowId = Number(row.id)
    const badge = document.createElement('span')
    badge.style.display = 'inline-flex'
    badge.style.alignItems = 'center'
    badge.style.gap = '2px'
    badge.style.backgroundColor = 'rgba(var(--v-theme-on-surface), 0.1)'
    badge.style.color = 'rgb(var(--v-theme-on-surface))'
    badge.style.padding = '0px 5px'
    badge.style.borderRadius = '8px'
    badge.style.fontSize = 'calc(10px * var(--moguchart-font-scale, 1))'
    badge.style.fontWeight = 'bold'
    badge.style.flexShrink = '0'
    badge.style.opacity = '0.7'
    badge.style.pointerEvents = 'auto'
    badge.style.cursor = 'default'
    badge.textContent = `💬 ${commentCount}`

    bindCommentBadgeInteractions(badge, rowCommentsCache, rowId, commentCount, () => selectComments({ rowId }))

    nameRow.appendChild(badge)
  }

  container.appendChild(nameRow)

  // 行画像サムネイル（タスクバーと同じスタイルで右端に配置）
  if (rowImageUrls && rowImageUrls.length > 0) {
    const thumbSize = `${barHeight}px`
    const thumbWrapper = document.createElement('span')
    thumbWrapper.style.position = 'absolute'
    thumbWrapper.style.right = '8px'
    thumbWrapper.style.top = '4px'
    thumbWrapper.style.width = thumbSize
    thumbWrapper.style.height = thumbSize
    thumbWrapper.style.boxSizing = 'border-box'
    thumbWrapper.style.display = 'flex'
    thumbWrapper.style.alignItems = 'center'
    thumbWrapper.style.justifyContent = 'center'
    thumbWrapper.style.borderRadius = '3px'
    thumbWrapper.style.overflow = 'hidden'
    thumbWrapper.style.backgroundColor = 'rgba(var(--v-theme-on-surface), 0.08)'
    thumbWrapper.style.pointerEvents = 'auto'
    thumbWrapper.style.cursor = 'zoom-in'
    thumbWrapper.style.border = '1px solid rgba(var(--v-theme-on-surface), 0.15)'

    const thumbImg = document.createElement('img')
    setImageSrc(thumbImg, rowImageUrls[0]!)
    thumbImg.style.width = '100%'
    thumbImg.style.height = '100%'
    thumbImg.style.objectFit = 'cover'
    thumbImg.style.display = 'block'
    thumbImg.draggable = false
    thumbWrapper.appendChild(thumbImg)

    // 複数画像の場合、枚数バッジを表示
    if (rowImageUrls.length > 1) {
      const countBadge = document.createElement('span')
      countBadge.style.cssText =
        'position: absolute; bottom: -1px; right: -1px; background: rgba(0,0,0,0.7); color: white; font-size: 8px; font-weight: bold; padding: 0 3px; border-radius: 3px 0 3px 0; line-height: 14px;'
      countBadge.textContent = `${rowImageUrls.length}`
      thumbWrapper.appendChild(countBadge)
    }

    bindImageThumbnailInteractions(thumbWrapper, rowImageUrls, {
      popupAttr: 'data-moguchart-row-image-popup',
      anchorAttr: 'data-row-thumb',
      anchorId: String(row.id),
      onBeforeSchedule: () => {
        thumbWrapper.dispatchEvent(new CustomEvent('row-header-mouseleave', { bubbles: true, composed: true }))
      },
      preventNativeDrag: true,
    })

    container.appendChild(thumbWrapper)
  }

  if (description) {
    const descDiv = document.createElement('div')
    descDiv.style.fontSize = 'calc(11px * var(--moguchart-font-scale, 1))'
    descDiv.style.color = 'rgba(var(--v-theme-on-surface), 0.6)'
    descDiv.style.marginTop = '2px'
    descDiv.style.whiteSpace = 'nowrap'
    descDiv.style.overflow = 'hidden'
    descDiv.style.textOverflow = 'ellipsis'
    if (searchKeywords && searchKeywords.length > 0) {
      highlightText(description, searchKeywords, descDiv)
    } else {
      descDiv.textContent = description
    }
    container.appendChild(descDiv)
  }

  return container
}

export const rowHeaderTooltip = (row: moguchart.GanttRow) => {
  const rowWithAttr = row as any
  const description = rowWithAttr.attribute?.description as string | undefined
  const labels = rowWithAttr.attribute?.labels as { name: string; color: string }[] | undefined
  const commentCount = rowWithAttr.commentCount as number | undefined
  const taskCount = row.tasks?.length ?? 0
  const rowImageUrls = (rowWithAttr.attribute?.imageUrls as string[] | undefined)?.filter(Boolean)
  const imageCount = rowImageUrls?.length ?? 0

  // 説明もラベルもコメントもタスクも画像もない場合はツールチップ不要
  if (!description && (!labels || labels.length === 0) && !commentCount && taskCount === 0 && imageCount === 0) {
    return null
  }

  const colors = getTooltipColors()

  const container = document.createElement('div')
  container.style.display = 'flex'
  container.style.flexDirection = 'column'
  container.style.gap = '6px'
  container.style.maxWidth = '320px'

  // 行名
  const nameDiv = document.createElement('div')
  nameDiv.style.fontWeight = 'bold'
  nameDiv.style.fontSize = '14px'
  nameDiv.style.color = colors.textStrong
  nameDiv.textContent = row.name || ''
  container.appendChild(nameDiv)

  // ラベル
  if (labels && labels.length > 0) {
    const labelsContainer = document.createElement('div')
    labelsContainer.style.display = 'flex'
    labelsContainer.style.flexWrap = 'wrap'
    labelsContainer.style.gap = '4px'

    labels.forEach((l) => {
      const labelSpan = document.createElement('span')
      labelSpan.style.backgroundColor = l.color
      labelSpan.style.color = getContrastColor(l.color)
      labelSpan.style.padding = '2px 6px'
      labelSpan.style.borderRadius = '4px'
      labelSpan.style.fontSize = '10px'
      labelSpan.style.fontWeight = 'bold'
      labelSpan.textContent = l.name
      labelsContainer.appendChild(labelSpan)
    })
    container.appendChild(labelsContainer)
  }

  // 説明
  if (description) {
    const descDiv = document.createElement('div')
    descDiv.style.fontSize = '12px'
    descDiv.style.whiteSpace = 'pre-wrap'
    descDiv.style.color = colors.text
    descDiv.style.borderTop = `1px solid ${colors.divider}`
    descDiv.style.paddingTop = '5px'
    // 150文字で制限
    descDiv.textContent = description.length > 150 ? description.slice(0, 150) + '...' : description
    container.appendChild(descDiv)
  }

  // 画像プレビュー
  if (rowImageUrls && rowImageUrls.length > 0) {
    const imgDiv = document.createElement('div')
    imgDiv.style.marginTop = '4px'
    imgDiv.style.paddingTop = '4px'
    imgDiv.style.borderTop = `1px solid ${colors.divider}`
    imgDiv.style.display = 'flex'
    imgDiv.style.flexDirection = 'column'
    imgDiv.style.gap = '4px'

    // 最初の1枚だけプレビュー表示
    const imgEl = document.createElement('img')
    setImageSrc(imgEl, rowImageUrls[0]!)
    imgEl.style.maxWidth = '280px'
    imgEl.style.maxHeight = '160px'
    imgEl.style.objectFit = 'contain'
    imgEl.style.borderRadius = '4px'
    imgEl.style.display = 'block'
    imgEl.draggable = false
    imgDiv.appendChild(imgEl)

    if (rowImageUrls.length > 1) {
      const moreDiv = document.createElement('div')
      moreDiv.style.fontSize = '10px'
      moreDiv.style.opacity = '0.6'
      moreDiv.style.textAlign = 'center'
      moreDiv.textContent = `🖼️ 他 ${rowImageUrls.length - 1} 枚の画像`
      imgDiv.appendChild(moreDiv)
    }
    container.appendChild(imgDiv)
  }

  // タスク数 & コメント数
  const metaItems: string[] = []
  if (taskCount > 0) {
    metaItems.push(`📋 タスク ${taskCount}件`)
  }
  if (commentCount && commentCount > 0) {
    metaItems.push(`💬 コメント ${commentCount}件`)
  }
  if (imageCount > 0) {
    metaItems.push(`🖼️ 画像 ${imageCount}枚`)
  }
  if (metaItems.length > 0) {
    const metaDiv = document.createElement('div')
    metaDiv.style.fontSize = '11px'
    metaDiv.style.color = colors.textMuted
    metaDiv.style.borderTop = `1px solid ${colors.divider}`
    metaDiv.style.paddingTop = '4px'
    metaDiv.textContent = metaItems.join('  ·  ')
    container.appendChild(metaDiv)
  }

  return container
}

/** ラベルフィルターのコーナーセルを生成するファクトリ関数のオプション */
export interface CornerContentOptions {
  /** 利用可能なラベルの一覧 */
  availableLabels: { name: string; color: string }[]
  /** 現在選択中のラベル名の配列 */
  selectedLabels: string[]
  /** 選択変更時のコールバック */
  onSelectionChange: (labels: string[]) => void
  /** マルチカラムグリッドが有効かどうか（2段表示の上段に収めるためのコンパクト化） */
  gridEnabled?: boolean
  /** マルチカラムグリッド表示切替時のコールバック */
  onToggleGrid?: (enabled: boolean) => void
  /** マルチカラムグリッドのインライン編集が有効かどうか */
  gridEditable?: boolean
  /** インライン編集が可能かどうか（閲覧専用モード時は非表示） */
  canEditGrid?: boolean
  /** マルチカラムグリッドのインライン編集切替時のコールバック */
  onToggleGridEditable?: (editable: boolean) => void
}

/**
 * ガントチャートの左上コーナーセルにマルチカラムグリッド切替ボタン・インライン編集スイッチ・ラベルフィルタアイコンを表示するコンテンツを生成する。
 * moguchart の customRendering.cornerContent に渡す関数を返す。
 */
export const createCornerContent = (getOptions: () => CornerContentOptions) => {
  return () => {
    const {
      selectedLabels: initSelectedLabels,
      gridEnabled,
      gridEditable = true,
      canEditGrid = true,
    } = getOptions()
    const isDark = !!document.querySelector('.v-theme--dark')

    const hasFilter = initSelectedLabels.length > 0
    const isCompact = Boolean(gridEnabled)

    const container = document.createElement('div')
    container.style.cssText = `
      display: flex;
      align-items: center;
      gap: ${isCompact ? '2px' : '4px'};
      max-height: 100%;
    `

    // --- インライン編集 ON/OFF アイコンボタン（マルチカラムグリッド表示中かつ編集可能時のみ表示） ---
    let editSwitchBtn: HTMLElement | null = null
    if (gridEnabled && canEditGrid) {
      const sw = document.createElement('button')
      sw.type = 'button'
      sw.style.cssText = `
        display: flex;
        align-items: center;
        justify-content: center;
        width: 26px;
        height: 20px;
        max-height: 100%;
        border: none;
        border-radius: 4px;
        cursor: pointer;
        background: ${gridEditable ? (isDark ? 'rgba(99,102,241,0.25)' : 'rgba(99,102,241,0.15)') : 'transparent'};
        color: ${gridEditable ? (isDark ? '#a5b4fc' : '#4f46e5') : isDark ? 'rgba(255,255,255,0.5)' : 'rgba(0,0,0,0.4)'};
        transition: background 0.15s, color 0.15s;
        position: relative;
      `
      sw.title = gridEditable
        ? 'セルのインライン編集: ON（クリックでOFF）'
        : 'セルのインライン編集: OFF（クリックでON）'

      // 鉛筆アイコン (mdi-pencil-outline)
      const editSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
      editSvg.setAttribute('width', '16')
      editSvg.setAttribute('height', '16')
      editSvg.setAttribute('viewBox', '0 0 24 24')
      editSvg.setAttribute('fill', 'currentColor')
      const editPath = document.createElementNS('http://www.w3.org/2000/svg', 'path')
      editPath.setAttribute(
        'd',
        'M14.06,9L15,9.94L5.92,19H5V18.08L14.06,9M17.66,3C17.41,3 17.15,3.1 16.96,3.29L15.13,5.12L18.88,8.87L20.71,7.04C21.1,6.65 21.1,6 20.71,5.63L18.37,3.29C18.17,3.09 17.92,3 17.66,3M14.06,6.19L3,17.25V21H6.75L17.81,9.94L14.06,6.19Z',
      )
      editSvg.appendChild(editPath)
      sw.appendChild(editSvg)

      sw.addEventListener('mouseenter', () => {
        const { gridEditable: currentEditable = true } = getOptions()
        if (!currentEditable) {
          sw.style.background = isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.06)'
        } else {
          sw.style.background = isDark ? 'rgba(99,102,241,0.35)' : 'rgba(99,102,241,0.22)'
        }
      })
      sw.addEventListener('mouseleave', () => {
        const { gridEditable: currentEditable = true } = getOptions()
        sw.style.background = currentEditable
          ? isDark
            ? 'rgba(99,102,241,0.25)'
            : 'rgba(99,102,241,0.15)'
          : 'transparent'
      })

      editSwitchBtn = sw
    }

    // --- マルチカラムグリッド表示切替ボタン ---
    const gridBtn = document.createElement('button')
    gridBtn.style.cssText = `
      display: flex;
      align-items: center;
      justify-content: center;
      width: ${isCompact ? '26px' : '38px'};
      height: ${isCompact ? '20px' : '38px'};
      max-height: 100%;
      border: none;
      border-radius: ${isCompact ? '4px' : '6px'};
      cursor: pointer;
      background: ${gridEnabled ? (isDark ? 'rgba(99,102,241,0.25)' : 'rgba(99,102,241,0.15)') : 'transparent'};
      color: ${gridEnabled ? (isDark ? '#a5b4fc' : '#4f46e5') : isDark ? 'rgba(255,255,255,0.5)' : 'rgba(0,0,0,0.4)'};
      transition: background 0.15s, color 0.15s;
      position: relative;
    `
    gridBtn.title = gridEnabled ? 'マルチカラムグリッドを非表示' : 'マルチカラムグリッドを表示'

    // マルチカラムグリッド開閉アイコン（SVG: 開いている時は "<" mdi-chevron-left、閉じている時は ">" mdi-chevron-right）
    const gridSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    gridSvg.setAttribute('width', isCompact ? '16' : '20')
    gridSvg.setAttribute('height', isCompact ? '16' : '20')
    gridSvg.setAttribute('viewBox', '0 0 24 24')
    gridSvg.setAttribute('fill', 'currentColor')
    const gridPath = document.createElementNS('http://www.w3.org/2000/svg', 'path')
    gridPath.setAttribute(
      'd',
      gridEnabled
        ? 'M15.41,16.58L10.83,12L15.41,7.41L14,6L8,12L14,18L15.41,16.58Z'
        : 'M8.59,16.58L13.17,12L8.59,7.41L10,6L16,12L10,18L8.59,16.58Z',
    )
    gridSvg.appendChild(gridPath)
    gridBtn.appendChild(gridSvg)

    gridBtn.addEventListener('mouseenter', () => {
      const { gridEnabled: currentGridEnabled } = getOptions()
      if (!currentGridEnabled) {
        gridBtn.style.background = isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.06)'
      } else {
        gridBtn.style.background = isDark ? 'rgba(99,102,241,0.35)' : 'rgba(99,102,241,0.22)'
      }
    })
    gridBtn.addEventListener('mouseleave', () => {
      const { gridEnabled: currentGridEnabled } = getOptions()
      gridBtn.style.background = currentGridEnabled
        ? isDark
          ? 'rgba(99,102,241,0.25)'
          : 'rgba(99,102,241,0.15)'
        : 'transparent'
    })

    // --- フィルタアイコンボタン ---
    const btn = document.createElement('button')
    btn.style.cssText = `
      display: flex;
      align-items: center;
      justify-content: center;
      width: ${isCompact ? '26px' : '38px'};
      height: ${isCompact ? '20px' : '38px'};
      max-height: 100%;
      border: none;
      border-radius: ${isCompact ? '4px' : '6px'};
      cursor: pointer;
      background: ${hasFilter ? (isDark ? 'rgba(99,102,241,0.25)' : 'rgba(99,102,241,0.15)') : 'transparent'};
      color: ${hasFilter ? (isDark ? '#a5b4fc' : '#4f46e5') : isDark ? 'rgba(255,255,255,0.5)' : 'rgba(0,0,0,0.4)'};
      transition: background 0.15s, color 0.15s;
      position: relative;
    `
    btn.title = 'ラベル絞り込み'

    // フィルタアイコン（SVG）
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    svg.setAttribute('width', isCompact ? '16' : '20')
    svg.setAttribute('height', isCompact ? '16' : '20')
    svg.setAttribute('viewBox', '0 0 24 24')
    svg.setAttribute('fill', 'currentColor')
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
    path.setAttribute('d', 'M10 18h4v-2h-4v2zM3 6v2h18V6H3zm3 7h12v-2H6v2z')
    svg.appendChild(path)
    btn.appendChild(svg)

    // アクティブバッジ（常時生成・フィルタ未使用時は非表示）
    const badge = document.createElement('span')
    badge.style.cssText = `
      position: absolute;
      top: ${isCompact ? '2px' : '4px'};
      right: ${isCompact ? '2px' : '4px'};
      width: ${isCompact ? '5px' : '7px'};
      height: ${isCompact ? '5px' : '7px'};
      border-radius: 50%;
      background: ${isDark ? '#818cf8' : '#4f46e5'};
      display: ${hasFilter ? 'block' : 'none'};
    `
    btn.appendChild(badge)

    // ボタンの外観をフィルタ状態に合わせて更新する関数
    const updateBtnAppearance = () => {
      const { selectedLabels } = getOptions()
      const active = selectedLabels.length > 0
      btn.style.background = active ? (isDark ? 'rgba(99,102,241,0.25)' : 'rgba(99,102,241,0.15)') : 'transparent'
      btn.style.color = active ? (isDark ? '#a5b4fc' : '#4f46e5') : isDark ? 'rgba(255,255,255,0.5)' : 'rgba(0,0,0,0.4)'
      badge.style.display = active ? 'block' : 'none'
    }

    btn.addEventListener('mouseenter', () => {
      const { selectedLabels } = getOptions()
      if (selectedLabels.length === 0) {
        btn.style.background = isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.06)'
      }
    })
    btn.addEventListener('mouseleave', () => {
      const { selectedLabels } = getOptions()
      if (selectedLabels.length === 0) {
        btn.style.background = 'transparent'
      }
    })

    // --- ポップアップパネル ---
    let panel: HTMLElement | null = null
    let cleanupOutsideListener: (() => void) | null = null

    const removePanel = () => {
      if (cleanupOutsideListener) {
        cleanupOutsideListener()
        cleanupOutsideListener = null
      }
      if (panel) {
        panel.remove()
        panel = null
      }
    }

    const createPanel = () => {
      const isDarkNow = !!document.querySelector('.v-theme--dark')
      const bg = isDarkNow ? '#1e1e2e' : '#ffffff'
      const text = isDarkNow ? 'rgba(255,255,255,0.87)' : 'rgba(0,0,0,0.87)'
      const border = isDarkNow ? 'rgba(255,255,255,0.12)' : 'rgba(0,0,0,0.12)'
      const hoverBg = isDarkNow ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.04)'

      const p = document.createElement('div')
      p.style.cssText = `
        position: fixed;
        z-index: 9999;
        background: ${bg};
        color: ${text};
        border: 1px solid ${border};
        border-radius: 10px;
        box-shadow: 0 8px 24px rgba(0,0,0,0.18);
        min-width: 220px;
        max-width: 280px;
        overflow: hidden;
        font-size: 13px;
        user-select: none;
      `

      // パネルの位置（ボタンの下）
      const rect = btn.getBoundingClientRect()
      p.style.left = `${rect.left}px`
      p.style.top = `${rect.bottom + 4}px`

      // --- ヘッダー ---
      const header = document.createElement('div')
      header.style.cssText = `
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 10px 12px 6px;
        font-weight: bold;
        font-size: 12px;
        color: ${isDarkNow ? 'rgba(255,255,255,0.5)' : 'rgba(0,0,0,0.4)'};
        letter-spacing: 0.5px;
        text-transform: uppercase;
      `
      const headerTitle = document.createElement('span')
      headerTitle.textContent = 'ラベル絞り込み'
      header.appendChild(headerTitle)

      const clearBtn = document.createElement('button')
      clearBtn.textContent = 'クリア'
      clearBtn.style.cssText = `
        border: none;
        background: none;
        cursor: pointer;
        color: ${isDarkNow ? '#a5b4fc' : '#4f46e5'};
        font-size: 11px;
        font-weight: bold;
        padding: 2px 4px;
        border-radius: 4px;
        transition: opacity 0.15s;
      `
      clearBtn.addEventListener('click', (e) => {
        e.stopPropagation()
        const { onSelectionChange: onChange } = getOptions()
        onChange([])
        removePanel()
      })
      header.appendChild(clearBtn)
      p.appendChild(header)

      const divider = document.createElement('div')
      divider.style.cssText = `height: 1px; background: ${border}; margin: 0 0 4px;`
      p.appendChild(divider)

      // --- アイテムコンテナ ---
      const itemsContainer = document.createElement('div')
      p.appendChild(itemsContainer)

      // アイテムを描画・再描画する関数
      const renderItems = () => {
        const { availableLabels: labels, selectedLabels: selected, onSelectionChange: onChange } = getOptions()

        const allItems = [
          { name: 'ラベルなし', color: '#9e9e9e', value: UNLABELED_VALUE },
          ...labels.map((l) => ({ name: l.name, color: l.color, value: l.name })),
        ]

        // 既存の行をクリアして再描画
        itemsContainer.innerHTML = ''

        allItems.forEach((item) => {
          const isChecked = selected.includes(item.value)
          const row = document.createElement('div')
          row.style.cssText = `
            display: flex;
            align-items: center;
            gap: 8px;
            padding: 7px 12px;
            cursor: pointer;
            border-radius: 6px;
            margin: 0 4px;
            transition: background 0.12s;
          `

          row.addEventListener('mouseenter', () => {
            row.style.background = hoverBg
          })
          row.addEventListener('mouseleave', () => {
            row.style.background = 'transparent'
          })

          // チェックボックス
          const check = document.createElement('div')
          check.style.cssText = `
            width: 16px;
            height: 16px;
            border-radius: 4px;
            border: 2px solid ${isChecked ? item.color : isDarkNow ? 'rgba(255,255,255,0.25)' : 'rgba(0,0,0,0.2)'};
            background: ${isChecked ? item.color : 'transparent'};
            display: flex;
            align-items: center;
            justify-content: center;
            flex-shrink: 0;
            transition: all 0.12s;
          `
          if (isChecked) {
            const checkSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
            checkSvg.setAttribute('width', '10')
            checkSvg.setAttribute('height', '10')
            checkSvg.setAttribute('viewBox', '0 0 24 24')
            checkSvg.setAttribute('fill', getContrastColor(item.color))
            const checkPath = document.createElementNS('http://www.w3.org/2000/svg', 'path')
            checkPath.setAttribute('d', 'M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z')
            checkSvg.appendChild(checkPath)
            check.appendChild(checkSvg)
          }

          // ラベルチップ
          const chip = document.createElement('span')
          chip.textContent = item.name
          chip.style.cssText = `
            background: ${item.color};
            color: ${getContrastColor(item.color)};
            padding: 2px 8px;
            border-radius: 4px;
            font-size: 11px;
            font-weight: bold;
            flex-shrink: 0;
          `

          row.appendChild(check)
          row.appendChild(chip)
          itemsContainer.appendChild(row)

          row.addEventListener('click', (e) => {
            e.stopPropagation()
            const { selectedLabels: currentSelected, onSelectionChange: currentOnChange } = getOptions()
            let next: string[]
            if (currentSelected.includes(item.value)) {
              next = currentSelected.filter((v) => v !== item.value)
            } else {
              next = [...currentSelected, item.value]
            }
            currentOnChange(next)
            // パネルは閉じず、チェック状態とボタン外観を更新する
            renderItems()
            updateBtnAppearance()
          })
        })
      }

      // 初回描画
      renderItems()

      // 全選択ボタン
      const footer = document.createElement('div')
      footer.style.cssText = `
        padding: 6px 8px 8px;
        border-top: 1px solid ${border};
        margin-top: 4px;
        display: flex;
        gap: 6px;
      `
      const selectAllBtn = document.createElement('button')
      selectAllBtn.textContent = 'すべて選択'
      selectAllBtn.style.cssText = `
        flex: 1;
        border: none;
        background: ${isDarkNow ? 'rgba(99,102,241,0.2)' : 'rgba(99,102,241,0.1)'};
        color: ${isDarkNow ? '#a5b4fc' : '#4f46e5'};
        border-radius: 6px;
        padding: 5px 8px;
        font-size: 11px;
        font-weight: bold;
        cursor: pointer;
        transition: background 0.12s;
      `
      selectAllBtn.addEventListener('click', (e) => {
        e.stopPropagation()
        const { availableLabels: latestLabels, onSelectionChange: latestOnChange } = getOptions()
        latestOnChange([...latestLabels.map((l) => l.name), UNLABELED_VALUE])
        removePanel()
      })
      footer.appendChild(selectAllBtn)
      p.appendChild(footer)

      return p
    }

    if (editSwitchBtn) {
      editSwitchBtn.addEventListener('click', (e) => {
        e.stopPropagation()
        removePanel()
        const { gridEditable: currentEditable, onToggleGridEditable } = getOptions()
        onToggleGridEditable?.(!(currentEditable ?? true))
      })
    }

    gridBtn.addEventListener('click', (e) => {
      e.stopPropagation()
      removePanel()
      const { gridEnabled: currentGridEnabled, onToggleGrid } = getOptions()
      onToggleGrid?.(!currentGridEnabled)
    })

    btn.addEventListener('click', (e) => {
      e.stopPropagation()
      if (panel) {
        removePanel()
        return
      }
      panel = createPanel()
      document.body.appendChild(panel)

      // 外クリック・外タップで閉じる
      const onOutside = (ev: PointerEvent) => {
        const path = typeof ev.composedPath === 'function' ? ev.composedPath() : []
        if (panel && !panel.contains(ev.target as Node) && ev.target !== btn && !path.includes(btn)) {
          removePanel()
        }
      }
      // 次のイベントループで登録（今回のクリックに反応しないよう）
      const timerId = setTimeout(() => {
        document.addEventListener('pointerdown', onOutside, true)
      }, 0)
      cleanupOutsideListener = () => {
        clearTimeout(timerId)
        document.removeEventListener('pointerdown', onOutside, true)
      }
    })

    if (editSwitchBtn) {
      container.appendChild(editSwitchBtn)
    }
    container.appendChild(btn)
    container.appendChild(gridBtn)

    return container
  }
}

/** ツールチップの表示位置をアンカーの中央下（画面内に収まるよう調整）に配置する */
const adjustCenteredTooltipPosition = (tooltipEl: HTMLElement, anchorRect: DOMRect) => {
  const margin = 6
  const elRect = tooltipEl.getBoundingClientRect()

  let left = anchorRect.left + anchorRect.width / 2 - elRect.width / 2
  let top = anchorRect.bottom + 4

  // 右端はみ出し
  if (left + elRect.width > window.innerWidth - margin) {
    left = window.innerWidth - elRect.width - margin
  }
  // 左端はみ出し
  if (left < margin) {
    left = margin
  }
  // 下端はみ出し: アンカーの上側に表示
  if (top + elRect.height > window.innerHeight - margin) {
    top = anchorRect.top - elRect.height - 4
  }
  // 上端はみ出し
  if (top < margin) {
    top = margin
  }

  tooltipEl.style.left = `${left}px`
  tooltipEl.style.top = `${top}px`
}

let activeHolidayTooltipEl: HTMLElement | null = null
let activeHolidayShowTimer: ReturnType<typeof setTimeout> | null = null
let activeHolidayCleanupListeners: (() => void) | null = null

const removeHolidayTooltip = () => {
  if (activeHolidayShowTimer) {
    clearTimeout(activeHolidayShowTimer)
    activeHolidayShowTimer = null
  }
  if (activeHolidayCleanupListeners) {
    activeHolidayCleanupListeners()
    activeHolidayCleanupListeners = null
  }
  if (activeHolidayTooltipEl) {
    activeHolidayTooltipEl.remove()
    activeHolidayTooltipEl = null
  }
  document.querySelectorAll('[data-moguchart-holiday-tooltip]').forEach((el) => el.remove())
}

/**
 * カレンダーの日付セルを描画し、休日名（祝日名・カスタム定休日名）がある場合は
 * マウスオーバーで休日名をポップアップ表示する。
 */
export const createCalendarDayContent = (isHoliday?: moguchart.GanttHolidayChecker) => {
  return (ctx: moguchart.CalendarDayCellContext): string | HTMLElement => {
    if (!ctx.isHoliday || !isHoliday) {
      return ctx.defaultLabel
    }

    const holidayMeta = moguchart.resolveHolidayMeta(isHoliday(ctx.date))
    const rawName = holidayMeta?.name?.trim()
    if (!rawName) {
      return ctx.defaultLabel
    }

    const names = rawName
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean)
    if (names.length === 0) {
      return ctx.defaultLabel
    }

    const cellEl = document.createElement('div')
    cellEl.style.cssText =
      'width: 100%; margin: -6px 0; padding: 6px 0; display: flex; align-items: center; justify-content: center; box-sizing: border-box;'
    cellEl.textContent = ctx.defaultLabel

    let lastPointerType = 'mouse'

    const openHolidayTooltipNow = (delayMs: number) => {
      removeHolidayTooltip()
      const show = () => {
        activeHolidayShowTimer = null
        if (!cellEl.isConnected) return

        const colors = getTooltipColors()
        const tooltipEl = document.createElement('div')
        tooltipEl.setAttribute('data-moguchart-holiday-tooltip', 'true')
        tooltipEl.style.position = 'fixed'
        tooltipEl.style.zIndex = '9999'
        tooltipEl.style.backgroundColor = colors.bg
        tooltipEl.style.color = colors.textStrong
        tooltipEl.style.border = `1px solid ${colors.border}`
        tooltipEl.style.borderRadius = '6px'
        tooltipEl.style.padding = '4px 10px'
        tooltipEl.style.maxWidth = '280px'
        tooltipEl.style.fontSize = '12px'
        tooltipEl.style.fontWeight = '500'
        tooltipEl.style.lineHeight = '1.4'
        tooltipEl.style.wordBreak = 'break-word'
        tooltipEl.style.whiteSpace = 'normal'
        tooltipEl.style.boxShadow = '0 4px 12px rgba(0,0,0,0.18)'
        tooltipEl.style.pointerEvents = 'none'
        tooltipEl.style.display = 'flex'
        tooltipEl.style.flexDirection = 'column'
        tooltipEl.style.gap = '2px'

        names.forEach((n) => {
          const itemDiv = document.createElement('div')
          itemDiv.textContent = n
          tooltipEl.appendChild(itemDiv)
        })

        document.body.appendChild(tooltipEl)
        activeHolidayTooltipEl = tooltipEl

        const rect = cellEl.getBoundingClientRect()
        adjustCenteredTooltipPosition(tooltipEl, rect)

        const onOutsidePointerDown = (ev: PointerEvent) => {
          const path = typeof ev.composedPath === 'function' ? ev.composedPath() : []
          if (ev.target === cellEl || cellEl.contains(ev.target as Node) || path.includes(cellEl)) return
          removeHolidayTooltip()
        }
        const onDismiss = () => removeHolidayTooltip()
        const onMouseMove = (ev: MouseEvent) => {
          if (lastPointerType === 'touch') return
          if (!cellEl.isConnected) {
            removeHolidayTooltip()
            return
          }
          const r = cellEl.getBoundingClientRect()
          if (ev.clientX < r.left || ev.clientX > r.right || ev.clientY < r.top || ev.clientY > r.bottom) {
            removeHolidayTooltip()
          }
        }
        window.addEventListener('scroll', onDismiss, true)
        window.addEventListener('wheel', onDismiss, { passive: true })
        document.addEventListener('pointerdown', onOutsidePointerDown, true)
        document.addEventListener('mousemove', onMouseMove, { passive: true })

        activeHolidayCleanupListeners = () => {
          window.removeEventListener('scroll', onDismiss, true)
          window.removeEventListener('wheel', onDismiss)
          document.removeEventListener('pointerdown', onOutsidePointerDown, true)
          document.removeEventListener('mousemove', onMouseMove)
        }
      }

      if (delayMs <= 0) {
        show()
      } else {
        activeHolidayShowTimer = setTimeout(show, delayMs)
      }
    }

    cellEl.addEventListener('pointerdown', (e) => {
      lastPointerType = e.pointerType || 'mouse'
      if (lastPointerType !== 'touch') {
        removeHolidayTooltip()
      }
    })
    cellEl.addEventListener('mouseenter', () => {
      if (lastPointerType === 'touch') return
      openHolidayTooltipNow(150)
    })
    cellEl.addEventListener('mouseleave', () => {
      if (lastPointerType === 'touch') return
      removeHolidayTooltip()
    })
    cellEl.addEventListener('click', () => {
      if (lastPointerType === 'touch') {
        if (activeHolidayTooltipEl) {
          removeHolidayTooltip()
        } else {
          openHolidayTooltipNow(0)
        }
      }
    })

    return cellEl
  }
}

/**
 * マルチカラムグリッドの担当者セルを描画し、テキストがセル幅を超えて省略表示されている場合のみ
 * マウスオーバーまたはタッチタップで全文ツールチップを表示する。
 */
export const renderAssigneesGridCell = (text: string): HTMLElement => {
  const cellEl = document.createElement('div')
  cellEl.style.width = '100%'
  cellEl.style.height = '100%'
  cellEl.style.display = 'flex'
  cellEl.style.alignItems = 'center'
  cellEl.style.overflow = 'hidden'

  const textSpan = document.createElement('span')
  textSpan.style.overflow = 'hidden'
  textSpan.style.textOverflow = 'ellipsis'
  textSpan.style.whiteSpace = 'nowrap'
  textSpan.style.width = '100%'
  textSpan.textContent = text
  cellEl.appendChild(textSpan)

  if (!text) return cellEl

  let tooltipEl: HTMLElement | null = null
  let showTimer: ReturnType<typeof setTimeout> | null = null
  let cleanupGlobalListeners: (() => void) | null = null
  let lastPointerType = 'mouse'

  const removeTooltip = () => {
    if (showTimer) {
      clearTimeout(showTimer)
      showTimer = null
    }
    if (cleanupGlobalListeners) {
      cleanupGlobalListeners()
      cleanupGlobalListeners = null
    }
    if (tooltipEl) {
      tooltipEl.remove()
      tooltipEl = null
    }
  }

  const showAssigneesTooltip = (delayMs: number) => {
    if (textSpan.scrollWidth <= textSpan.clientWidth) return
    removeTooltip()

    const renderNow = () => {
      showTimer = null
      if (!cellEl.isConnected || textSpan.scrollWidth <= textSpan.clientWidth) return

      document.querySelectorAll('[data-moguchart-assignees-tooltip]').forEach((el) => el.remove())

      const colors = getTooltipColors()
      const el = document.createElement('div')
      el.setAttribute('data-moguchart-assignees-tooltip', 'true')
      el.style.position = 'fixed'
      el.style.zIndex = '9999'
      el.style.backgroundColor = colors.bg
      el.style.color = colors.text
      el.style.border = `1px solid ${colors.border}`
      el.style.borderRadius = '8px'
      el.style.padding = '6px 10px'
      el.style.maxWidth = '320px'
      el.style.fontSize = '12px'
      el.style.lineHeight = '1.5'
      el.style.wordBreak = 'break-word'
      el.style.whiteSpace = 'normal'
      el.style.boxShadow = '0 4px 12px rgba(0,0,0,0.15)'
      el.style.pointerEvents = 'none'
      el.textContent = text

      tooltipEl = el
      document.body.appendChild(el)
      const rect = cellEl.getBoundingClientRect()
      adjustTooltipPosition(el, rect)

      const onOutsidePointerDown = (ev: PointerEvent) => {
        const path = typeof ev.composedPath === 'function' ? ev.composedPath() : []
        if (ev.target === cellEl || cellEl.contains(ev.target as Node) || path.includes(cellEl)) return
        removeTooltip()
      }
      const onScrollOrWheel = () => removeTooltip()
      document.addEventListener('pointerdown', onOutsidePointerDown, true)
      window.addEventListener('scroll', onScrollOrWheel, true)
      window.addEventListener('wheel', onScrollOrWheel, { passive: true })
      cleanupGlobalListeners = () => {
        document.removeEventListener('pointerdown', onOutsidePointerDown, true)
        window.removeEventListener('scroll', onScrollOrWheel, true)
        window.removeEventListener('wheel', onScrollOrWheel)
      }
    }

    if (delayMs <= 0) {
      renderNow()
    } else {
      showTimer = setTimeout(renderNow, delayMs)
    }
  }

  cellEl.addEventListener('pointerdown', (e) => {
    lastPointerType = e.pointerType || 'mouse'
    if (lastPointerType !== 'touch') {
      removeTooltip()
    }
  })
  cellEl.addEventListener('dblclick', () => {
    removeTooltip()
  })
  cellEl.addEventListener('mouseenter', () => {
    if (lastPointerType === 'touch') return
    showAssigneesTooltip(200)
  })
  cellEl.addEventListener('mouseleave', () => {
    if (lastPointerType === 'touch') return
    removeTooltip()
  })
  cellEl.addEventListener('click', () => {
    if (lastPointerType === 'touch') {
      if (tooltipEl) {
        removeTooltip()
      } else {
        showAssigneesTooltip(0)
      }
    }
  })

  return cellEl
}

export interface AssigneesCellEditorOptions {
  getUsers: () => User[]
  getCurrentUser: () => User | null | undefined
  resolveDisplayName: (identifier: string) => string
}

/**
 * マルチカラムグリッドの「担当者」セル用インラインカスタムエディタを生成する。
 * セル直下にフローティング・マルチセレクトポップオーバーを表示し、
 * 候補ユーザーの複数選択およびメールアドレスの直接追加を行えるようにする。
 */
export const createAssigneesCellEditor = (getOptions: () => AssigneesCellEditorOptions) => {
  return (context: moguchart.GanttCellEditorContext): HTMLElement => {
    document.querySelectorAll('[data-moguchart-assignees-tooltip]').forEach((el) => el.remove())
    document.querySelectorAll('[data-moguchart-assignees-editor-popover]').forEach((el) => el.remove())
    hideGanttChartTooltips()

    const { getUsers, getCurrentUser, resolveDisplayName } = getOptions()
    const users = getUsers() ?? []
    const currentUser = getCurrentUser()

    /** 識別子（UIDまたはメール）から同一ユーザー判定用のキー配列を返す */
    const getUserKeys = (rawVal: string): string[] => {
      const val = rawVal.trim().toLowerCase()
      if (!val) return []
      const keys = new Set<string>([val])
      if (
        currentUser &&
        ((currentUser.id && currentUser.id.toLowerCase() === val) ||
          (currentUser.email && currentUser.email.toLowerCase() === val))
      ) {
        if (currentUser.id) keys.add(currentUser.id.toLowerCase())
        if (currentUser.email) keys.add(currentUser.email.toLowerCase())
      }
      const matched = users.find(
        (u) => (u.id && u.id.toLowerCase() === val) || (u.email && u.email.toLowerCase() === val),
      )
      if (matched) {
        if (matched.id) keys.add(matched.id.toLowerCase())
        if (matched.email) keys.add(matched.email.toLowerCase())
      }
      return Array.from(keys)
    }

    /** 同一ユーザー（UIDとメールアドレスの混在）を重複排除する */
    const deduplicateIdentifiers = (values: string[]): string[] => {
      const result: string[] = []
      const seenKeys = new Set<string>()
      for (const raw of values) {
        const trimmed = raw.trim()
        if (!trimmed) continue
        const keys = getUserKeys(trimmed)
        if (keys.some((k) => seenKeys.has(k))) continue
        for (const k of keys) seenKeys.add(k)
        result.push(trimmed)
      }
      return result
    }

    const normalTasks = (context.tasks ?? []).filter(
      (t) => t.type !== 'summary' && !(t as any).isSummary,
    )
    const singleTask = normalTasks.length === 1 ? normalTasks[0] : undefined
    const rawAssignees = (singleTask as any)?.attribute?.assignees
    const initialList: string[] = Array.isArray(rawAssignees)
      ? rawAssignees.filter((v): v is string => typeof v === 'string' && v.trim() !== '')
      : typeof rawAssignees === 'string' && rawAssignees.trim() !== ''
        ? [rawAssignees.trim()]
        : []

    let selectedAssignees = deduplicateIdentifiers(initialList)
    let searchQuery = ''
    let errorMessage = ''
    let isFinished = false

    const isSelectedUser = (identifier: string, altIdentifier?: string): boolean => {
      const targetKeys = new Set<string>([
        ...getUserKeys(identifier),
        ...(altIdentifier ? getUserKeys(altIdentifier) : []),
      ])
      return selectedAssignees.some((sel) => getUserKeys(sel).some((k) => targetKeys.has(k)))
    }

    const toggleUserSelection = (preferredValue: string, altIdentifier?: string) => {
      const targetKeys = new Set<string>([
        ...getUserKeys(preferredValue),
        ...(altIdentifier ? getUserKeys(altIdentifier) : []),
      ])
      const exists = selectedAssignees.some((sel) => getUserKeys(sel).some((k) => targetKeys.has(k)))
      if (exists) {
        selectedAssignees = selectedAssignees.filter(
          (sel) => !getUserKeys(sel).some((k) => targetKeys.has(k)),
        )
      } else {
        selectedAssignees = deduplicateIdentifiers([...selectedAssignees, preferredValue])
      }
    }

    // --- セル内プレースホルダ要素 ---
    const isDark = context.theme ? context.theme === 'dark' : !!document.querySelector('.v-theme--dark')
    const hostEl = document.createElement('div')
    hostEl.tabIndex = 0
    hostEl.style.cssText = `
      width: 100%;
      height: calc(100% - 4px);
      max-height: 26px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 4px;
      padding: 0 6px;
      box-sizing: border-box;
      border-radius: 4px;
      border: 1.5px solid ${isDark ? '#60a5fa' : '#3b82f6'};
      background: ${isDark ? '#1e293b' : '#ffffff'};
      color: ${isDark ? '#f8fafc' : '#0f172a'};
      font-size: calc(12px * var(--moguchart-font-scale, 1));
      overflow: hidden;
      cursor: pointer;
      outline: none;
    `

    const hostTextSpan = document.createElement('span')
    hostTextSpan.style.cssText = `
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      flex: 1;
      min-width: 0;
    `
    const hostChevron = document.createElement('span')
    hostChevron.textContent = '▾'
    hostChevron.style.cssText = `
      font-size: 10px;
      opacity: 0.65;
      flex-shrink: 0;
    `
    hostEl.appendChild(hostTextSpan)
    hostEl.appendChild(hostChevron)

    const updateHostPreview = (notifyChange = true) => {
      if (selectedAssignees.length === 0) {
        hostTextSpan.textContent = '未割当'
        hostTextSpan.style.opacity = '0.45'
      } else {
        const names = selectedAssignees.map((id) => resolveDisplayName(id)).filter(Boolean)
        hostTextSpan.textContent = names.join(', ')
        hostTextSpan.style.opacity = '1'
      }
      if (notifyChange) {
        context.onChange?.([...selectedAssignees])
      }
    }
    updateHostPreview(false)

    // --- フローティングポップオーバー ---
    const bg = isDark ? '#1e1e2e' : '#ffffff'
    const text = isDark ? 'rgba(255,255,255,0.87)' : 'rgba(0,0,0,0.87)'
    const subText = isDark ? 'rgba(255,255,255,0.55)' : 'rgba(0,0,0,0.55)'
    const border = isDark ? 'rgba(255,255,255,0.14)' : 'rgba(0,0,0,0.12)'
    const hoverBg = isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.04)'
    const inputBg = isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.03)'
    const accent = isDark ? '#818cf8' : '#4f46e5'

    const panel = document.createElement('div')
    panel.setAttribute('data-moguchart-assignees-editor-popover', 'true')
    panel.style.cssText = `
      position: fixed;
      z-index: 10000;
      background: ${bg};
      color: ${text};
      border: 1px solid ${border};
      border-radius: 10px;
      box-shadow: 0 8px 24px rgba(0,0,0,0.22);
      width: 280px;
      max-width: calc(100vw - 16px);
      overflow: hidden;
      font-size: 13px;
      user-select: none;
      display: flex;
      flex-direction: column;
    `

    // イベントがガントチャート本体に伝播して誤動作しないようガード
    for (const evtName of ['mousedown', 'pointerdown', 'click', 'dblclick', 'wheel'] as const) {
      panel.addEventListener(evtName, (e) => e.stopPropagation())
    }

    // ヘッダー
    const header = document.createElement('div')
    header.style.cssText = `
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 8px 12px 6px;
      font-weight: bold;
      font-size: 12px;
      color: ${subText};
    `
    const headerTitle = document.createElement('span')
    headerTitle.textContent = '担当者を選択'
    header.appendChild(headerTitle)

    const clearBtn = document.createElement('button')
    clearBtn.type = 'button'
    clearBtn.textContent = 'クリア'
    clearBtn.style.cssText = `
      border: none;
      background: none;
      cursor: pointer;
      color: ${accent};
      font-size: 11px;
      font-weight: bold;
      padding: 2px 6px;
      border-radius: 4px;
    `
    clearBtn.addEventListener('click', (e) => {
      e.stopPropagation()
      selectedAssignees = []
      errorMessage = ''
      updateHostPreview()
      renderItems()
      searchInput.focus()
    })
    header.appendChild(clearBtn)
    panel.appendChild(header)

    // 検索・メール追加入力欄
    const searchWrap = document.createElement('div')
    searchWrap.style.cssText = `padding: 0 10px 6px; display: flex; flex-direction: column; gap: 4px;`

    const searchInput = document.createElement('input')
    searchInput.type = 'text'
    searchInput.placeholder = '名前で検索 / メールを入力してEnter...'
    searchInput.autocomplete = 'off'
    searchInput.style.cssText = `
      width: 100%;
      box-sizing: border-box;
      padding: 6px 8px;
      border-radius: 6px;
      border: 1px solid ${border};
      background: ${inputBg};
      color: ${text};
      font-size: 12px;
      outline: none;
    `
    searchInput.addEventListener('focus', () => {
      searchInput.style.borderColor = accent
    })
    searchInput.addEventListener('blur', () => {
      searchInput.style.borderColor = border
    })

    const errorEl = document.createElement('div')
    errorEl.style.cssText = `
      color: #ef4444;
      font-size: 11px;
      padding: 0 2px;
      display: none;
    `

    searchWrap.appendChild(searchInput)
    searchWrap.appendChild(errorEl)
    panel.appendChild(searchWrap)

    const dividerTop = document.createElement('div')
    dividerTop.style.cssText = `height: 1px; background: ${border};`
    panel.appendChild(dividerTop)

    // 候補リストコンテナ
    const itemsContainer = document.createElement('div')
    itemsContainer.style.cssText = `
      max-height: 220px;
      overflow-y: auto;
      padding: 4px 0;
    `
    panel.appendChild(itemsContainer)

    interface CandidateItem {
      value: string
      altId?: string
      displayName: string
      email?: string
      photoURL?: string | null
      isSelf?: boolean
    }

    const buildCandidates = (): CandidateItem[] => {
      const list: CandidateItem[] = []
      const seenKeys = new Set<string>()

      const addCandidate = (item: CandidateItem) => {
        const keys = [
          ...getUserKeys(item.value),
          ...(item.altId ? getUserKeys(item.altId) : []),
        ]
        if (keys.some((k) => seenKeys.has(k))) return
        for (const k of keys) seenKeys.add(k)
        list.push(item)
      }

      // 1. 自分自身
      if (currentUser && (currentUser.email || currentUser.id)) {
        const selfEmail = currentUser.email || (currentUser.id?.includes('@') ? currentUser.id : undefined)
        const existingVal = selectedAssignees.find((sel) =>
          getUserKeys(sel).some((k) =>
            getUserKeys(selfEmail || currentUser.id).includes(k),
          ),
        )
        addCandidate({
          value: existingVal || selfEmail || currentUser.id,
          altId: currentUser.id,
          displayName: currentUser.displayName || selfEmail || currentUser.id,
          email: selfEmail,
          photoURL: currentUser.attribute?.photoURL,
          isSelf: true,
        })
      }

      // 2. プロジェクトメンバー・コラボレーター・履歴
      for (const u of users) {
        if (!u.email && !u.displayName) continue
        const email = u.email || (u.id?.includes('@') ? u.id : undefined)
        const primary = email || u.id
        if (!primary) continue
        const existingVal = selectedAssignees.find((sel) =>
          getUserKeys(sel).some((k) => getUserKeys(primary).includes(k) || (u.id ? getUserKeys(u.id).includes(k) : false)),
        )
        const isSelf =
          !!currentUser &&
          ((!!currentUser.id && u.id === currentUser.id) ||
            (!!currentUser.email && email === currentUser.email))
        addCandidate({
          value: existingVal || primary,
          altId: u.id,
          displayName: u.displayName || email || primary,
          email,
          photoURL: u.attribute?.photoURL,
          isSelf,
        })
      }

      // 3. 既に選択されているが候補リストに未含有の識別子
      for (const sel of selectedAssignees) {
        const resolved = resolveDisplayName(sel)
        addCandidate({
          value: sel,
          displayName: resolved || sel,
          email: sel.includes('@') ? sel : undefined,
        })
      }

      return list
    }

    const renderItems = () => {
      if (errorMessage) {
        errorEl.textContent = errorMessage
        errorEl.style.display = 'block'
      } else {
        errorEl.style.display = 'none'
      }

      itemsContainer.innerHTML = ''
      const allCandidates = buildCandidates()
      const q = searchQuery.trim().toLowerCase()

      const filtered = q
        ? allCandidates.filter(
            (c) =>
              c.displayName.toLowerCase().includes(q) ||
              (c.email && c.email.toLowerCase().includes(q)) ||
              c.value.toLowerCase().includes(q),
          )
        : allCandidates

      // 検索文字列が有効なメールアドレス形式で、まだ選択されていない場合は直接追加ボタンを表示
      const trimmedRaw = searchQuery.trim()
      const canAddDirectEmail =
        trimmedRaw !== '' &&
        isEmailFormat(trimmedRaw) &&
        !allCandidates.some(
          (c) =>
            c.value.toLowerCase() === trimmedRaw.toLowerCase() ||
            (c.email && c.email.toLowerCase() === trimmedRaw.toLowerCase()),
        )

      if (canAddDirectEmail) {
        const addRow = document.createElement('div')
        addRow.style.cssText = `
          display: flex;
          align-items: center;
          gap: 8px;
          padding: 7px 12px;
          margin: 0 4px 2px;
          border-radius: 6px;
          cursor: pointer;
          color: ${accent};
          font-weight: 600;
          font-size: 12px;
        `
        addRow.textContent = `＋ メールアドレスを追加: ${trimmedRaw}`
        addRow.addEventListener('mouseenter', () => {
          addRow.style.background = hoverBg
        })
        addRow.addEventListener('mouseleave', () => {
          addRow.style.background = 'transparent'
        })
        addRow.addEventListener('click', (e) => {
          e.stopPropagation()
          selectedAssignees = deduplicateIdentifiers([...selectedAssignees, trimmedRaw])
          searchQuery = ''
          searchInput.value = ''
          errorMessage = ''
          updateHostPreview()
          renderItems()
          searchInput.focus()
        })
        itemsContainer.appendChild(addRow)
      }

      if (filtered.length === 0 && !canAddDirectEmail) {
        const emptyDiv = document.createElement('div')
        emptyDiv.style.cssText = `
          padding: 14px 12px;
          text-align: center;
          color: ${subText};
          font-size: 12px;
        `
        emptyDiv.textContent = q
          ? '一致するユーザーがいません（メールアドレス入力でEnter追加可）'
          : '候補ユーザーがいません'
        itemsContainer.appendChild(emptyDiv)
        return
      }

      for (const item of filtered) {
        const checked = isSelectedUser(item.value, item.altId)
        const row = document.createElement('div')
        row.style.cssText = `
          display: flex;
          align-items: center;
          gap: 8px;
          padding: 6px 12px;
          margin: 0 4px;
          border-radius: 6px;
          cursor: pointer;
          transition: background 0.12s;
        `
        row.addEventListener('mouseenter', () => {
          row.style.background = hoverBg
        })
        row.addEventListener('mouseleave', () => {
          row.style.background = 'transparent'
        })

        // チェックボックス
        const check = document.createElement('div')
        check.style.cssText = `
          width: 16px;
          height: 16px;
          border-radius: 4px;
          border: 2px solid ${checked ? accent : isDark ? 'rgba(255,255,255,0.28)' : 'rgba(0,0,0,0.22)'};
          background: ${checked ? accent : 'transparent'};
          display: flex;
          align-items: center;
          justify-content: center;
          flex-shrink: 0;
          transition: all 0.12s;
        `
        if (checked) {
          const checkSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
          checkSvg.setAttribute('width', '10')
          checkSvg.setAttribute('height', '10')
          checkSvg.setAttribute('viewBox', '0 0 24 24')
          checkSvg.setAttribute('fill', '#ffffff')
          const checkPath = document.createElementNS('http://www.w3.org/2000/svg', 'path')
          checkPath.setAttribute('d', 'M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z')
          checkSvg.appendChild(checkPath)
          check.appendChild(checkSvg)
        }

        // アバターアイコン（画像またはイニシャル）
        const avatar = document.createElement('div')
        avatar.style.cssText = `
          width: 24px;
          height: 24px;
          border-radius: 50%;
          background: ${isDark ? 'rgba(99,102,241,0.3)' : 'rgba(99,102,241,0.15)'};
          color: ${accent};
          display: flex;
          align-items: center;
          justify-content: center;
          font-size: 11px;
          font-weight: bold;
          flex-shrink: 0;
          overflow: hidden;
        `
        if (item.photoURL) {
          const img = document.createElement('img')
          img.style.cssText = 'width: 100%; height: 100%; object-fit: cover;'
          setImageSrc(img, item.photoURL)
          avatar.appendChild(img)
        } else {
          avatar.textContent = (item.displayName || item.email || '?').charAt(0).toUpperCase()
        }

        // テキスト情報
        const infoCol = document.createElement('div')
        infoCol.style.cssText = `
          display: flex;
          flex-direction: column;
          min-width: 0;
          flex: 1;
        `
        const nameRow = document.createElement('div')
        nameRow.style.cssText = `
          display: flex;
          align-items: center;
          gap: 4px;
          min-width: 0;
        `
        const nameSpan = document.createElement('span')
        nameSpan.textContent = item.displayName
        nameSpan.style.cssText = `
          font-size: 12px;
          font-weight: 500;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        `
        nameRow.appendChild(nameSpan)

        if (item.isSelf) {
          const selfBadge = document.createElement('span')
          selfBadge.textContent = 'あなた'
          selfBadge.style.cssText = `
            font-size: 10px;
            padding: 1px 5px;
            border-radius: 4px;
            background: ${isDark ? 'rgba(99,102,241,0.25)' : 'rgba(99,102,241,0.12)'};
            color: ${accent};
            font-weight: 600;
            flex-shrink: 0;
          `
          nameRow.appendChild(selfBadge)
        }
        infoCol.appendChild(nameRow)

        if (item.email && item.email !== item.displayName) {
          const emailSpan = document.createElement('span')
          emailSpan.textContent = item.email
          emailSpan.style.cssText = `
            font-size: 11px;
            color: ${subText};
            overflow: hidden;
            text-overflow: ellipsis;
            white-space: nowrap;
          `
          infoCol.appendChild(emailSpan)
        }

        row.appendChild(check)
        row.appendChild(avatar)
        row.appendChild(infoCol)

        row.addEventListener('click', (e) => {
          e.stopPropagation()
          toggleUserSelection(item.value, item.altId)
          errorMessage = ''
          updateHostPreview()
          renderItems()
          searchInput.focus()
        })

        itemsContainer.appendChild(row)
      }
    }

    // フッター（キャンセル・確定）
    const footer = document.createElement('div')
    footer.style.cssText = `
      padding: 6px 10px 8px;
      border-top: 1px solid ${border};
      display: flex;
      justify-content: flex-end;
      gap: 6px;
    `
    const cancelBtn = document.createElement('button')
    cancelBtn.type = 'button'
    cancelBtn.textContent = 'キャンセル'
    cancelBtn.style.cssText = `
      border: 1px solid ${border};
      background: transparent;
      color: ${text};
      border-radius: 6px;
      padding: 4px 10px;
      font-size: 12px;
      cursor: pointer;
    `
    const applyBtn = document.createElement('button')
    applyBtn.type = 'button'
    applyBtn.textContent = '確定'
    applyBtn.style.cssText = `
      border: none;
      background: ${accent};
      color: #ffffff;
      border-radius: 6px;
      padding: 4px 12px;
      font-size: 12px;
      font-weight: bold;
      cursor: pointer;
    `
    footer.appendChild(cancelBtn)
    footer.appendChild(applyBtn)
    panel.appendChild(footer)

    // --- クリーンアップ・確定・キャンセル制御 ---
    let cleanupListeners: (() => void) | null = null

    const cleanup = () => {
      if (cleanupListeners) {
        cleanupListeners()
        cleanupListeners = null
      }
      if (panel.isConnected) {
        panel.remove()
      }
      restoreGanttChartTooltips()
    }

    const finishCommit = (navigationDirection?: moguchart.GridCellNavigationDirection) => {
      if (isFinished) return
      isFinished = true
      // もし検索欄に有効なメールアドレスが入力されたまま確定された場合は自動追加する
      const pending = searchQuery.trim()
      if (pending && isEmailFormat(pending)) {
        selectedAssignees = deduplicateIdentifiers([...selectedAssignees, pending])
      }
      cleanup()
      context.commit([...selectedAssignees], navigationDirection)
    }

    const finishCancel = () => {
      if (isFinished) return
      isFinished = true
      cleanup()
      context.cancel()
    }

    cancelBtn.addEventListener('click', (e) => {
      e.stopPropagation()
      finishCancel()
    })

    applyBtn.addEventListener('click', (e) => {
      e.stopPropagation()
      finishCommit()
    })

    searchInput.addEventListener('input', () => {
      searchQuery = searchInput.value
      errorMessage = ''
      renderItems()
    })

    searchInput.addEventListener('keydown', (e: KeyboardEvent) => {
      e.stopPropagation()
      if (e.isComposing || e.keyCode === 229) return

      if (e.key === 'Escape') {
        e.preventDefault()
        finishCancel()
        return
      }

      if (e.key === 'Tab') {
        e.preventDefault()
        finishCommit(e.shiftKey ? 'prev' : 'next')
        return
      }

      if (e.key === 'Enter') {
        e.preventDefault()
        const raw = searchInput.value.trim()
        if (!raw) {
          finishCommit(e.shiftKey ? 'up' : 'down')
          return
        }
        if (isEmailFormat(raw)) {
          selectedAssignees = deduplicateIdentifiers([...selectedAssignees, raw])
          searchQuery = ''
          searchInput.value = ''
          errorMessage = ''
          updateHostPreview()
          renderItems()
          return
        }
        // 絞り込み結果が1件のみの場合はそれをトグル選択する
        const q = raw.toLowerCase()
        const matches = buildCandidates().filter(
          (c) =>
            c.displayName.toLowerCase().includes(q) ||
            (c.email && c.email.toLowerCase().includes(q)) ||
            c.value.toLowerCase().includes(q),
        )
        if (matches.length === 1) {
          toggleUserSelection(matches[0]!.value, matches[0]!.altId)
          searchQuery = ''
          searchInput.value = ''
          errorMessage = ''
          updateHostPreview()
          renderItems()
          return
        }
        errorMessage = '有効なメールアドレスを入力してください'
        renderItems()
      }
    })

    const handleFallbackKeydown = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        finishCancel()
      } else if (e.key === 'Tab') {
        e.preventDefault()
        e.stopPropagation()
        finishCommit(e.shiftKey ? 'prev' : 'next')
      } else if (e.key === 'Enter') {
        e.preventDefault()
        e.stopPropagation()
        finishCommit(e.shiftKey ? 'up' : 'down')
      }
    }

    hostEl.addEventListener('keydown', handleFallbackKeydown)
    panel.addEventListener('keydown', handleFallbackKeydown)

    renderItems()
    document.body.appendChild(panel)

    // DOM配置後に位置計算・フォーカス・外部クリック監視を開始
    const initTimer = setTimeout(() => {
      if (isFinished || !hostEl.isConnected) {
        cleanup()
        return
      }
      const rect = hostEl.getBoundingClientRect()
      adjustTooltipPosition(panel, rect)
      searchInput.focus()

      const onOutsidePointerDown = (ev: PointerEvent) => {
        const path = typeof ev.composedPath === 'function' ? ev.composedPath() : []
        if (
          panel.contains(ev.target as Node) ||
          path.includes(panel) ||
          ev.target === hostEl ||
          hostEl.contains(ev.target as Node) ||
          path.includes(hostEl)
        ) {
          return
        }
        finishCommit()
      }

      // セル要素が外部要因（スクロールや行再描画）でDOMから切り離された場合にパネルを閉じる
      const disconnectCheckInterval = setInterval(() => {
        if (!hostEl.isConnected) {
          cleanup()
        }
      }, 150)

      document.addEventListener('pointerdown', onOutsidePointerDown, true)
      cleanupListeners = () => {
        clearTimeout(initTimer)
        clearInterval(disconnectCheckInterval)
        document.removeEventListener('pointerdown', onOutsidePointerDown, true)
      }
    }, 0)

    cleanupListeners = () => {
      clearTimeout(initTimer)
    }

    return hostEl
  }
}

/**
 * マルチカラムグリッドの「タスク名（行名）」セル用インラインカスタムエディタを生成する。
 * rowHeaderContent のタスク名表示位置（上寄せ・左パディング・フォントサイズ）に合わせてテキストボックスを配置する。
 */
export const createNameCellEditor = () => {
  return (context: moguchart.GanttCellEditorContext): HTMLElement => {
    hideGanttChartTooltips()

    let isFinished = false
    const isDark = context.theme ? context.theme === 'dark' : !!document.querySelector('.v-theme--dark')

    const wrapper = document.createElement('div')
    wrapper.style.cssText = `
      width: 100%;
      height: 100%;
      min-width: 0;
      display: flex;
      align-items: flex-start;
      padding: 2px 2px 0 0;
      box-sizing: border-box;
    `

    const input = document.createElement('input')
    input.type = 'text'
    input.className = 'grid-cell-editor grid-cell-input'
    input.value = String(context.value ?? context.row.name ?? '')
    input.autocomplete = 'off'
    input.style.cssText = `
      width: 100%;
      min-width: 0;
      height: calc(24px * var(--moguchart-font-scale, 1));
      max-height: calc(100% - 4px);
      box-sizing: border-box;
      font-family: inherit;
      font-size: calc(14px * var(--moguchart-font-scale, 1));
      font-weight: bold;
      padding: 0 4.5px;
      border-radius: 4px;
      border: 1.5px solid var(--moguchart-editor-border, ${isDark ? '#60a5fa' : '#3b82f6'});
      background-color: var(--moguchart-editor-bg, ${isDark ? '#1e293b' : '#ffffff'});
      color: var(--moguchart-editor-text, ${isDark ? '#f8fafc' : '#0f172a'});
      outline: none;
      margin: 0;
    `

    const finishCommit = (navigationDirection?: moguchart.GridCellNavigationDirection) => {
      if (isFinished) return
      isFinished = true
      restoreGanttChartTooltips()
      context.commit(input.value, navigationDirection)
    }

    const finishCancel = () => {
      if (isFinished) return
      isFinished = true
      restoreGanttChartTooltips()
      context.cancel()
    }

    input.addEventListener('input', () => {
      context.onChange?.(input.value)
    })

    input.addEventListener('keydown', (e: KeyboardEvent) => {
      e.stopPropagation()
      if (e.isComposing || e.keyCode === 229) return
      if (e.key === 'Tab') {
        e.preventDefault()
        finishCommit(e.shiftKey ? 'prev' : 'next')
      } else if (e.key === 'Enter') {
        e.preventDefault()
        finishCommit(e.shiftKey ? 'up' : 'down')
      } else if (e.key === 'Escape') {
        e.preventDefault()
        finishCancel()
      }
    })

    input.addEventListener('blur', () => {
      finishCommit()
    })

    for (const evtName of ['click', 'dblclick', 'mousedown', 'pointerdown'] as const) {
      input.addEventListener(evtName, (e) => e.stopPropagation())
    }

    wrapper.appendChild(input)
    wrapper.focus = () => {
      input.focus()
      try {
        input.select()
      } catch {}
    }

    return wrapper
  }
}



