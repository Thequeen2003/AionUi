import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import styles from './styles.css?inline';
import { fetchBridgeSnapshot } from './bridgeClient';
import { extractMarketSnapshot } from './extractor';
import { Sidebar } from './sidebar';
import { AssistantStore } from './store';
import type { AssistantState, RawMarketSnapshot } from '../shared/types';

const POLL_IDLE_MS = 1000;
const POLL_ACTIVE_MS = 350;

const PANEL_SIZE_KEY = 'bofa-order-flow-panel-size';
const PANEL_POSITION_KEY = 'bofa-order-flow-panel-position';
const PANEL_UI_KEY = 'bofa-order-flow-panel-ui';
const PANEL_MIN_W = 280;
const PANEL_MAX_W = 920;
const PANEL_MIN_H = 340;
const PANEL_DEFAULT_W = 380;
const PANEL_DEFAULT_COLLAPSED_H = 96;

function readDefaultHeight(): number {
  if (typeof window === 'undefined') return 580;
  return Math.min(640, Math.max(PANEL_MIN_H, window.innerHeight - 100));
}

function clampPanelSize(w: number, h: number): { w: number; h: number } {
  if (typeof window === 'undefined') {
    return {
      w: Math.min(PANEL_MAX_W, Math.max(PANEL_MIN_W, Math.round(w))),
      h: Math.min(900, Math.max(PANEL_MIN_H, Math.round(h))),
    };
  }
  const maxW = Math.min(PANEL_MAX_W, Math.floor(window.innerWidth * 0.92));
  const maxH = window.innerHeight - 36;
  return {
    w: Math.min(maxW, Math.max(PANEL_MIN_W, Math.round(w))),
    h: Math.min(maxH, Math.max(PANEL_MIN_H, Math.round(h))),
  };
}

function clampDragPosition(
  position: { x: number; y: number },
  panel: { w: number; h: number },
  collapsed: boolean,
): { x: number; y: number } {
  if (typeof window === 'undefined') return position;
  const width = collapsed ? 245 : panel.w;
  const height = collapsed ? PANEL_DEFAULT_COLLAPSED_H : panel.h;
  const minX = width - window.innerWidth + 26;
  const maxX = 10;
  const minY = -10;
  const maxY = window.innerHeight - height - 26;
  return {
    x: Math.min(maxX, Math.max(minX, Math.round(position.x))),
    y: Math.min(maxY, Math.max(minY, Math.round(position.y))),
  };
}

function loadPanelSize(): { w: number; h: number } {
  if (typeof window === 'undefined') {
    return { w: PANEL_DEFAULT_W, h: 580 };
  }
  try {
    const raw = localStorage.getItem(PANEL_SIZE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { w?: unknown; h?: unknown };
      return clampPanelSize(Number(parsed.w) || PANEL_DEFAULT_W, Number(parsed.h) || readDefaultHeight());
    }
  } catch {
    /* ignore */
  }
  return clampPanelSize(PANEL_DEFAULT_W, readDefaultHeight());
}

function loadPanelPosition(): { x: number; y: number } {
  if (typeof window === 'undefined') {
    return { x: 0, y: 0 };
  }
  try {
    const raw = localStorage.getItem(PANEL_POSITION_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { x?: unknown; y?: unknown };
      return { x: Math.round(Number(parsed.x) || 0), y: Math.round(Number(parsed.y) || 0) };
    }
  } catch {
    /* ignore */
  }
  return { x: 0, y: 0 };
}

function loadPanelUi(): { compactMode: boolean; layoutMode: 'split' | 'stacked' } {
  if (typeof window === 'undefined') {
    return { compactMode: true, layoutMode: 'stacked' };
  }
  try {
    const raw = localStorage.getItem(PANEL_UI_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { compactMode?: unknown; layoutMode?: unknown };
      return {
        compactMode: parsed.compactMode === true,
        layoutMode: parsed.layoutMode === 'split' ? 'split' : 'stacked',
      };
    }
  } catch {
    /* ignore */
  }
  return { compactMode: true, layoutMode: 'stacked' };
}

function App(): React.ReactElement {
  const store = useMemo(() => new AssistantStore(), []);
  const [state, setState] = useState<AssistantState | null>(null);
  const [collapsed, setCollapsed] = useState(false);
  const [dragPosition, setDragPosition] = useState(loadPanelPosition);
  const dragPositionRef = useRef(dragPosition);
  dragPositionRef.current = dragPosition;
  const [dragging, setDragging] = useState(false);
  const [panelSize, setPanelSize] = useState(loadPanelSize);
  const [panelUi, setPanelUi] = useState(loadPanelUi);
  const [resizing, setResizing] = useState(false);
  const panelSizeRef = useRef(panelSize);
  panelSizeRef.current = panelSize;
  const dragRef = useRef<{ startX: number; startY: number; originX: number; originY: number } | null>(null);
  const dragPointerIdRef = useRef<number | null>(null);
  const resizeRef = useRef<{
    startX: number;
    startY: number;
    originW: number;
    originH: number;
  } | null>(null);

  useEffect(() => store.subscribe(setState), [store]);

  useEffect(() => {
    let destroyed = false;
    let timeoutId = 0;

    const run = async (): Promise<void> => {
      if (destroyed) return;
      try {
        let snapshot: RawMarketSnapshot | null = null;
        if (store.mockMode) {
          snapshot = store.nextMockSnapshot();
        } else {
          snapshot = (await fetchBridgeSnapshot()) ?? extractMarketSnapshot(document);
        }
        store.push(snapshot);
      } catch (error) {
        console.warn('[bofa] poll failed', error);
      }
      const nextDelay =
        state?.analytics.priceAction.movementSpeed === 'fast' || state?.signal.kind === 'WATCH_FOR_FOMO_BUYER'
          ? POLL_ACTIVE_MS
          : POLL_IDLE_MS;
      timeoutId = window.setTimeout(() => {
        void run();
      }, nextDelay);
    };

    void run();
    return () => {
      destroyed = true;
      window.clearTimeout(timeoutId);
    };
  }, [state?.analytics.priceAction.movementSpeed, state?.signal.kind, store]);

  useEffect(() => {
    const cap = true;

    const onPointerMove = (event: PointerEvent): void => {
      if (resizeRef.current) {
        const { startX, startY, originW, originH } = resizeRef.current;
        const dW = startX - event.clientX;
        const dH = event.clientY - startY;
        const nextPanel = clampPanelSize(originW + dW, originH + dH);
        setPanelSize(nextPanel);
        setDragPosition((prev) => clampDragPosition(prev, nextPanel, collapsed));
        return;
      }
      if (!dragRef.current) return;
      setDragPosition(
        clampDragPosition(
          {
            x: dragRef.current.originX + event.clientX - dragRef.current.startX,
            y: dragRef.current.originY + event.clientY - dragRef.current.startY,
          },
          panelSizeRef.current,
          collapsed,
        ),
      );
    };

    const onPointerUp = (event: PointerEvent): void => {
      if (dragPointerIdRef.current === event.pointerId) {
        dragPointerIdRef.current = null;
        try {
          document.documentElement.releasePointerCapture(event.pointerId);
        } catch {
          /* ignore */
        }
      }
      const wasResizing = resizeRef.current !== null;
      resizeRef.current = null;
      setResizing(false);
      dragRef.current = null;
      setDragging(false);
      try {
        localStorage.setItem(PANEL_POSITION_KEY, JSON.stringify(dragPositionRef.current));
      } catch {
        /* ignore */
      }
      if (wasResizing) {
        try {
          localStorage.setItem(PANEL_SIZE_KEY, JSON.stringify(panelSizeRef.current));
        } catch {
          /* ignore */
        }
      }
    };

    /** Capture phase so moves still fire while pointer is captured inside shadow DOM. */
    document.addEventListener('pointermove', onPointerMove, { capture: cap });
    document.addEventListener('pointerup', onPointerUp, { capture: cap });
    document.addEventListener('pointercancel', onPointerUp, { capture: cap });
    return () => {
      document.removeEventListener('pointermove', onPointerMove, { capture: cap });
      document.removeEventListener('pointerup', onPointerUp, { capture: cap });
      document.removeEventListener('pointercancel', onPointerUp, { capture: cap });
    };
  }, [collapsed]);

  useEffect(() => {
    const onResize = (): void => {
      setPanelSize((prev) => {
        const next = clampPanelSize(prev.w, prev.h);
        setDragPosition((current) => clampDragPosition(current, next, collapsed));
        return next;
      });
    };
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
    };
  }, [collapsed]);

  useEffect(() => {
    setDragPosition((prev) => {
      const next = clampDragPosition(prev, panelSizeRef.current, collapsed);
      try {
        localStorage.setItem(PANEL_POSITION_KEY, JSON.stringify(next));
      } catch {
        /* ignore */
      }
      return next;
    });
  }, [collapsed]);

  useEffect(() => {
    try {
      localStorage.setItem(PANEL_UI_KEY, JSON.stringify(panelUi));
    } catch {
      /* ignore */
    }
  }, [panelUi]);

  return (
    <Sidebar
      collapsed={collapsed}
      compactMode={panelUi.compactMode}
      dragging={dragging}
      layoutMode={panelUi.layoutMode}
      draggablePosition={dragPosition}
      panelHeight={panelSize.h}
      panelWidth={panelSize.w}
      resizing={resizing}
      onDragStart={(event) => {
        event.preventDefault();
        dragRef.current = {
          startX: event.clientX,
          startY: event.clientY,
          originX: dragPositionRef.current.x,
          originY: dragPositionRef.current.y,
        };
        setDragging(true);
        dragPointerIdRef.current = event.pointerId;
        try {
          document.documentElement.setPointerCapture(event.pointerId);
        } catch {
          dragPointerIdRef.current = null;
        }
      }}
      onResizeStart={(event) => {
        event.stopPropagation();
        resizeRef.current = {
          startX: event.clientX,
          startY: event.clientY,
          originW: panelSizeRef.current.w,
          originH: panelSizeRef.current.h,
        };
        setResizing(true);
      }}
      onResetPosition={() => {
        const next = { x: 0, y: 0 };
        setDragPosition(next);
        try {
          localStorage.setItem(PANEL_POSITION_KEY, JSON.stringify(next));
        } catch {
          /* ignore */
        }
      }}
      onSetCompactMode={(next) => {
        setPanelUi((prev) => ({ ...prev, compactMode: next }));
      }}
      onSetLayoutMode={(next) => {
        setPanelUi((prev) => ({ ...prev, layoutMode: next }));
      }}
      onSetPanelPreset={(preset) => {
        const nextPanel =
          preset === 'compact'
            ? clampPanelSize(320, 470)
            : preset === 'wide'
              ? clampPanelSize(520, 720)
              : clampPanelSize(PANEL_DEFAULT_W, readDefaultHeight());
        setPanelSize(nextPanel);
        setDragPosition((current) => clampDragPosition(current, nextPanel, collapsed));
        try {
          localStorage.setItem(PANEL_SIZE_KEY, JSON.stringify(nextPanel));
        } catch {
          /* ignore */
        }
      }}
      onToggleCollapsed={() => setCollapsed((value) => !value)}
      onToggleDebug={() => store.setDebugMode(!store.debugMode)}
      onToggleMock={() => store.setMockMode(!store.mockMode)}
      onCopyRaw={async () => {
        await navigator.clipboard.writeText(store.copyRawSnapshot());
      }}
      state={state}
    />
  );
}

function mount(): void {
  const host = document.createElement('div');
  host.id = 'bullpen-order-flow-assistant-root';
  document.documentElement.append(host);
  const shadow = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = styles;
  shadow.append(style);
  const container = document.createElement('div');
  shadow.append(container);
  createRoot(container).render(<App />);
}

if (!document.getElementById('bullpen-order-flow-assistant-root')) {
  mount();
}
