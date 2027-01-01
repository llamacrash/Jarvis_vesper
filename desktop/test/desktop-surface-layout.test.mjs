import assert from 'node:assert/strict'
import test from 'node:test'
import {
  DESKTOP_ORB_HEIGHT,
  DESKTOP_ORB_WIDTH,
  DESKTOP_PANEL_HEIGHT,
  DESKTOP_PANEL_WIDTH,
  DESKTOP_TASK_CARD_GAP,
  DESKTOP_TASK_CARD_HEIGHT,
  DESKTOP_TASK_STACK_LIFT,
  DESKTOP_TASK_STACK_PADDING,
  DESKTOP_TASK_SURFACE_WIDTH,
  desktopConversationPanelBounds,
  desktopOrbAnchorFromPanel,
  desktopOrbBounds,
  desktopSurfaceLayout,
  desktopSurfaceSize,
  desktopTaskPlacement,
} from '../src/desktop-surface-layout.mjs'

const workArea = { x: 0, y: 0, width: 1200, height: 800 }
const twoCardsHeight = 2 * DESKTOP_TASK_CARD_HEIGHT + DESKTOP_TASK_CARD_GAP + DESKTOP_TASK_STACK_PADDING * 2 - DESKTOP_TASK_STACK_LIFT

test('expands a panel from the orb anchor and restores that anchor', () => {
  const orbBounds = { x: 1000, y: 40, width: DESKTOP_ORB_WIDTH, height: DESKTOP_ORB_HEIGHT }
  const panel = desktopConversationPanelBounds({ orbBounds, workArea })
  assert.deepEqual(panel, {
    x: orbBounds.x + DESKTOP_ORB_WIDTH - DESKTOP_PANEL_WIDTH,
    y: 40,
    width: DESKTOP_PANEL_WIDTH,
    height: DESKTOP_PANEL_HEIGHT,
  })
  assert.deepEqual(desktopOrbAnchorFromPanel({
    bounds: panel,
    workArea,
  }), orbBounds)
})

test('keeps the conversation panel and restored orb inside a small display', () => {
  const smallArea = { x: -800, y: 20, width: 360, height: 540 }
  const panel = desktopConversationPanelBounds({
    orbBounds: { x: -500, y: 500, width: DESKTOP_ORB_WIDTH, height: DESKTOP_ORB_HEIGHT },
    workArea: smallArea,
  })
  assert.deepEqual(panel, {
    x: -800,
    y: 20,
    width: 360,
    height: 540,
  })
  assert.deepEqual(desktopOrbAnchorFromPanel({
    bounds: panel,
    workArea: smallArea,
  }), {
    x: smallArea.x + smallArea.width - DESKTOP_ORB_WIDTH,
    y: 20,
    width: DESKTOP_ORB_WIDTH,
    height: DESKTOP_ORB_HEIGHT,
  })
})

test('keeps the compact orb surface without task cards', () => {
  assert.deepEqual(desktopSurfaceSize(0), {
    width: DESKTOP_ORB_WIDTH,
    height: DESKTOP_ORB_HEIGHT,
  })
})

test('docks the preview below the orb and reserves room before task cards', () => {
  const bounds = { x: 1040, y: 24, width: DESKTOP_ORB_WIDTH, height: DESKTOP_ORB_HEIGHT }
  const layout = desktopSurfaceLayout({ bounds, taskCount: 2, previewOpen: true, workArea })
  const orb = desktopOrbBounds(layout.bounds, {
    taskCount: 2, placement: layout.placement, orbOffsetX: layout.orbOffsetX,
    previewInset: layout.previewInset,
  })
  assert.equal(layout.placement, 'below')
  assert.equal(layout.preview.width, 228)
  assert.equal(layout.preview.height, 152)
  assert.equal(layout.preview.y, orb.y + orb.height + 6)
  assert.equal(layout.preview.x + layout.preview.width / 2, orb.x + orb.width / 2)
  assert.equal(layout.preview.x + layout.preview.width, workArea.width)
  assert.ok(layout.bounds.y + layout.bounds.height >= layout.preview.y + layout.preview.height + twoCardsHeight)
})

test('keeps the dock below a bottom-edge orb and task cards above without losing its anchor', () => {
  const layout = desktopSurfaceLayout({
    bounds: { x: 540, y: 670, width: DESKTOP_ORB_WIDTH, height: DESKTOP_ORB_HEIGHT },
    taskCount: 2, previewOpen: true, workArea,
  })
  assert.equal(layout.placement, 'above')
  const orb = desktopOrbBounds(layout.bounds, {
    taskCount: 2, placement: layout.placement, orbOffsetX: layout.orbOffsetX,
    previewInset: layout.previewInset,
  })
  assert.equal(layout.preview.y, orb.y + orb.height + 6)
  assert.equal(layout.preview.y + layout.preview.height, workArea.height)
  const closed = desktopSurfaceLayout({
    bounds: layout.bounds, currentTaskCount: 2, taskCount: 0, placement: layout.placement,
    orbOffsetX: layout.orbOffsetX, workArea, currentPreviewInset: layout.previewInset,
  })
  assert.deepEqual(closed.bounds, orb)
})

test('sizes task cards to the available side of the orb', () => {
  assert.deepEqual(desktopSurfaceSize(2, { taskAreaHeight: 696 }), {
    width: DESKTOP_TASK_SURFACE_WIDTH,
    height: DESKTOP_ORB_HEIGHT + twoCardsHeight,
  })
  assert.deepEqual(desktopSurfaceSize(20, { taskAreaHeight: 496 }), {
    width: DESKTOP_TASK_SURFACE_WIDTH,
    height: DESKTOP_ORB_HEIGHT + 496,
  })
})

test('places cards above an orb near the bottom of the display', () => {
  const orbY = 660
  const result = desktopSurfaceLayout({
    bounds: { x: 900, y: orbY, width: DESKTOP_ORB_WIDTH, height: DESKTOP_ORB_HEIGHT },
    taskCount: 2,
    workArea,
  })
  assert.equal(result.placement, 'above')
  const expectedX = 900 - Math.round((DESKTOP_TASK_SURFACE_WIDTH - DESKTOP_ORB_WIDTH) / 2)
  assert.deepEqual(result.bounds, {
    x: expectedX,
    y: orbY - twoCardsHeight,
    width: DESKTOP_TASK_SURFACE_WIDTH,
    height: DESKTOP_ORB_HEIGHT + twoCardsHeight,
  })
  assert.deepEqual(desktopOrbBounds(result.bounds, {
    taskCount: 2,
    placement: result.placement,
    orbOffsetX: result.orbOffsetX,
  }), { x: 900, y: orbY, width: DESKTOP_ORB_WIDTH, height: DESKTOP_ORB_HEIGHT })
})

test('places cards below an orb near the top of the display', () => {
  const result = desktopSurfaceLayout({
    bounds: { x: 900, y: 24, width: DESKTOP_ORB_WIDTH, height: DESKTOP_ORB_HEIGHT },
    taskCount: 2,
    placement: 'above',
    workArea,
  })
  assert.equal(result.placement, 'below')
  const expectedX = 900 - Math.round((DESKTOP_TASK_SURFACE_WIDTH - DESKTOP_ORB_WIDTH) / 2)
  assert.deepEqual(result.bounds, {
    x: expectedX,
    y: 24,
    width: DESKTOP_TASK_SURFACE_WIDTH,
    height: DESKTOP_ORB_HEIGHT + twoCardsHeight,
  })
})

test('keeps the current side when both sides have enough room', () => {
  const orbBounds = {
    x: 500,
    y: Math.round((workArea.height - DESKTOP_ORB_HEIGHT) / 2),
    width: DESKTOP_ORB_WIDTH,
    height: DESKTOP_ORB_HEIGHT,
  }
  assert.equal(desktopTaskPlacement({
    orbBounds,
    workArea,
    taskCount: 2,
    placement: 'above',
  }), 'above')
  assert.equal(desktopTaskPlacement({
    orbBounds,
    workArea,
    taskCount: 2,
    placement: 'below',
  }), 'below')
})

test('uses the screen half when cards fit on either side', () => {
  const tallWorkArea = { x: 0, y: 0, width: 1200, height: 1200 }
  assert.equal(desktopTaskPlacement({
    orbBounds: { x: 500, y: 650, width: DESKTOP_ORB_WIDTH, height: DESKTOP_ORB_HEIGHT },
    workArea: tallWorkArea,
    taskCount: 2,
    placement: 'below',
  }), 'above')
  assert.equal(desktopTaskPlacement({
    orbBounds: { x: 500, y: 150, width: DESKTOP_ORB_WIDTH, height: DESKTOP_ORB_HEIGHT },
    workArea: tallWorkArea,
    taskCount: 2,
    placement: 'above',
  }), 'below')
})

test('keeps the orb anchored when task cards collapse', () => {
  const orbY = 660
  const expectedX = 900 - Math.round((DESKTOP_TASK_SURFACE_WIDTH - DESKTOP_ORB_WIDTH) / 2)
  const result = desktopSurfaceLayout({
    bounds: { x: expectedX, y: orbY - twoCardsHeight, width: DESKTOP_TASK_SURFACE_WIDTH, height: DESKTOP_ORB_HEIGHT + twoCardsHeight },
    currentTaskCount: 2,
    taskCount: 0,
    placement: 'above',
    orbOffsetX: 900 - expectedX,
    workArea,
  })
  assert.deepEqual(result.bounds, {
    x: 900,
    y: orbY,
    width: DESKTOP_ORB_WIDTH,
    height: DESKTOP_ORB_HEIGHT,
  })
})

test('offsets cards instead of moving an orb near either screen edge', () => {
  const left = desktopSurfaceLayout({
    bounds: { x: 12, y: 24, width: DESKTOP_ORB_WIDTH, height: DESKTOP_ORB_HEIGHT },
    taskCount: 2,
    workArea,
  })
  assert.equal(left.bounds.x, 0)
  assert.equal(left.orbOffsetX, 12)
  assert.equal(desktopOrbBounds(left.bounds, {
    taskCount: 2,
    placement: left.placement,
    orbOffsetX: left.orbOffsetX,
  }).x, 12)

  const rightX = workArea.width - DESKTOP_ORB_WIDTH - 12
  const right = desktopSurfaceLayout({
    bounds: { x: rightX, y: 24, width: DESKTOP_ORB_WIDTH, height: DESKTOP_ORB_HEIGHT },
    taskCount: 2,
    workArea,
  })
  assert.equal(right.bounds.x, workArea.width - DESKTOP_TASK_SURFACE_WIDTH)
  assert.equal(right.orbOffsetX, rightX - (workArea.width - DESKTOP_TASK_SURFACE_WIDTH))
  assert.equal(desktopOrbBounds(right.bounds, {
    taskCount: 2,
    placement: right.placement,
    orbOffsetX: right.orbOffsetX,
  }).x, rightX)
})

test('uses the larger side and caps the stack when neither side fits', () => {
  const result = desktopSurfaceLayout({
    bounds: { x: 500, y: 390, width: DESKTOP_ORB_WIDTH, height: DESKTOP_ORB_HEIGHT },
    taskCount: 20,
    placement: 'below',
    workArea,
  })
  assert.equal(result.placement, 'above')
  assert.equal(result.bounds.y, 0)
  assert.equal(result.bounds.height, 390 + DESKTOP_ORB_HEIGHT)
})

test('re-deriving the orb from a clamped panel is lossy near the left edge', () => {
  const orbBounds = { x: 40, y: 120, width: DESKTOP_ORB_WIDTH, height: DESKTOP_ORB_HEIGHT }
  const panel = desktopConversationPanelBounds({ orbBounds, workArea })
  assert.equal(panel.x, workArea.x, 'panel is clamped to the left work-area edge')
  const recovered = desktopOrbAnchorFromPanel({ bounds: panel, workArea })
  assert.notEqual(recovered.x, orbBounds.x, 'orb position is not recoverable from the panel')
  assert.equal(recovered.x, workArea.x + DESKTOP_PANEL_WIDTH - DESKTOP_ORB_WIDTH,
    'recovered orb jumps to the right edge of the clamped panel')
})

test('silent mode reserves space below the same orb and above preview or tasks', () => {
  const bounds = { x: 500, y: 160, width: DESKTOP_ORB_WIDTH, height: DESKTOP_ORB_HEIGHT }
  const open = desktopSurfaceLayout({ bounds, workArea, silentRow: true })
  assert.deepEqual(open.bounds, { ...bounds, height: DESKTOP_ORB_HEIGHT + 36 })
  assert.equal(open.preview, undefined)
  const closed = desktopSurfaceLayout({ bounds: open.bounds, workArea, currentPreviewInset: open.previewInset })
  assert.deepEqual(closed.bounds, bounds)
  const preview = desktopSurfaceLayout({ bounds, workArea, previewOpen: true, silentRow: true })
  assert.equal(preview.preview.y, bounds.y + open.bounds.height + 6)
  for (const placement of ['below', 'above']) {
    const layout = desktopSurfaceLayout({ bounds, workArea, taskCount: 1, placement, silentRow: true })
    assert.deepEqual(desktopOrbBounds(layout.bounds, { ...layout, taskCount: 1 }), bounds)
  }
})
