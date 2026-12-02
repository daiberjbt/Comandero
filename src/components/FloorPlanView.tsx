import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRightLeft,
  BellRing,
  Check,
  Clock,
  Copy,
  CreditCard,
  Edit2,
  Expand,
  Grid3X3,
  LayoutGrid,
  List,
  Maximize2,
  Merge,
  Minimize2,
  Minus,
  Plus,
  RotateCw,
  Save,
  Search,
  Settings,
  ShoppingBag,
  Sparkles,
  Trash2,
  Undo2,
  Users,
  X,
} from 'lucide-react';
import { useComandero } from '../context/ComanderoContext';
import type {
  TableKind,
  TableNode,
  TableShape,
  TableStatus,
  ZoneDefinition,
} from '../types/models';
import { formatCOP, formatDuration, generateLocalId } from '../utils/currency';
import { KpiHeaderRow } from './KpiHeaderRow';
import type { NavTab } from './Layout';

const STATUS_META: Record<
  TableStatus,
  {
    label: string;
    innerBg: string;
    outerRing: string;
    text: string;
    dot: string;
  }
> = {
  available: {
    label: 'Libre',
    innerBg: 'bg-[#EAE5DC] dark:bg-[#2E2A25]',
    outerRing: 'border-transparent',
    text: 'text-[#1C1917] dark:text-[#F4EFE6]',
    dot: 'bg-[#DDD6C9]',
  },
  occupied: {
    label: 'Ocupada',
    innerBg: 'bg-[#D8EAD6] dark:bg-[#1E3926]',
    outerRing: 'border-2 border-[#D9A73E] bg-white/40 dark:bg-transparent',
    text: 'text-[#1C1917] dark:text-emerald-50',
    dot: 'bg-[#C4DEC1]',
  },
  preparing: {
    label: 'Preparando',
    innerBg: 'bg-[#FEF0C3] dark:bg-[#493A15]',
    outerRing: 'border-2 border-[#E5A820]',
    text: 'text-[#1C1917] dark:text-amber-50',
    dot: 'bg-[#FCD34D]',
  },
  ready: {
    label: 'Listo',
    innerBg: 'bg-[#DFF1FD] dark:bg-sky-950/60',
    outerRing: 'border-2 border-[#38BDF8]',
    text: 'text-[#1C1917] dark:text-sky-50',
    dot: 'bg-[#7DD3FC]',
  },
  pending_payment: {
    label: 'Por cobrar',
    innerBg: 'bg-[#FFD768] dark:bg-[#664C12]',
    outerRing: 'border-2 border-[#C88A14]',
    text: 'text-[#1C1917] dark:text-amber-50',
    dot: 'bg-[#FFD768]',
  },
  out_of_service: {
    label: 'Fuera servicio',
    innerBg: 'bg-[#E5E0D7] dark:bg-[#262320] opacity-70',
    outerRing: 'border border-dashed border-[#B5ADA0]',
    text: 'text-[#575049] dark:text-[#A8A095]',
    dot: 'bg-[#B5ADA0]',
  },
  reserved: {
    label: 'Reservada',
    innerBg: 'bg-[#ECE4FB] dark:bg-[#2F2544]',
    outerRing: 'border-2 border-[#9F84EA]',
    text: 'text-[#1C1917] dark:text-purple-50',
    dot: 'bg-[#C4B5FD]',
  },
};

const LOGICAL_WIDTH = 1040;
const LOGICAL_HEIGHT = 640;

function clamp(val: number, min: number, max: number) {
  return Math.max(min, Math.min(max, val));
}

function renderTableChairs(node: TableNode) {
  if (node.kind !== 'table' || node.capacity <= 0) return null;
  const count = Math.min(node.capacity, 10);
  const chairs: React.ReactNode[] = [];
  const chairCls =
    'absolute bg-[#E8E3D9] dark:bg-[#3B362F] border border-[#C6BFB2] dark:border-[#554E45] rounded-[6px] pointer-events-none';

  if (node.shape === 'circle') {
    const cx = node.width / 2;
    const cy = node.height / 2;
    const rx = node.width / 2 + 12;
    const ry = node.height / 2 + 12;
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2 - Math.PI / 2;
      const x = cx + Math.cos(angle) * rx - 12;
      const y = cy + Math.sin(angle) * ry - 7;
      const deg = (angle * 180) / Math.PI + 90;
      chairs.push(
        <span
          key={i}
          style={{ left: x, top: y, width: 24, height: 14, transform: `rotate(${deg}deg)` }}
          className={chairCls}
        />
      );
    }
    return chairs;
  }

  if (count <= 2) {
    chairs.push(
      <span key="l" style={{ left: -16, top: node.height / 2 - 12, width: 12, height: 24 }} className={chairCls} />,
      <span key="r" style={{ right: -16, top: node.height / 2 - 12, width: 12, height: 24 }} className={chairCls} />
    );
    return chairs;
  }

  if (count <= 4) {
    chairs.push(
      <span key="t" style={{ left: node.width / 2 - 12, top: -15, width: 24, height: 12 }} className={chairCls} />,
      <span key="b" style={{ left: node.width / 2 - 12, bottom: -15, width: 24, height: 12 }} className={chairCls} />,
      <span key="l" style={{ left: -16, top: node.height / 2 - 12, width: 12, height: 24 }} className={chairCls} />,
      <span key="r" style={{ right: -16, top: node.height / 2 - 12, width: 12, height: 24 }} className={chairCls} />
    );
    return chairs;
  }

  const topCount = count >= 8 ? 3 : 2;
  const bottomCount = count >= 7 ? (count >= 8 ? 3 : 2) : 2;

  for (let i = 0; i < topCount; i++) {
    const pos = ((i + 1) / (topCount + 1)) * node.width - 12;
    chairs.push(
      <span key={`t_${i}`} style={{ left: pos, top: -15, width: 24, height: 12 }} className={chairCls} />
    );
  }
  for (let i = 0; i < bottomCount; i++) {
    const pos = ((i + 1) / (bottomCount + 1)) * node.width - 12;
    chairs.push(
      <span key={`b_${i}`} style={{ left: pos, bottom: -15, width: 24, height: 12 }} className={chairCls} />
    );
  }
  chairs.push(
    <span key="l" style={{ left: -16, top: node.height / 2 - 12, width: 12, height: 24 }} className={chairCls} />,
    <span key="r" style={{ right: -16, top: node.height / 2 - 12, width: 12, height: 24 }} className={chairCls} />
  );
  return chairs;
}

export const FloorPlanView: React.FC<{
  onOpenOrder: (orderId: string) => void;
  onOpenCheckout: (orderId: string) => void;
  onNavigate: (tab: NavTab) => void;
  onOpenConflicts: () => void;
}> = ({ onOpenOrder, onOpenCheckout, onNavigate, onOpenConflicts }) => {
  const {
    restaurant,
    tables,
    orders,
    role,
    saveFloorPlan,
    updateTableStatus,
    openOrGetTableOrder,
    requestTableBill,
    transferTableOrder,
    mergeTableOrders,
  } = useComandero();

  const [activeZoneId, setActiveZoneId] = useState<string>(
    () => restaurant.zones[0]?.id || 'zone_salon'
  );
  const [editMode, setEditMode] = useState(false);
  const [viewLayout, setViewLayout] = useState<'canvas' | 'list'>('canvas');
  const [expandedCanvas, setExpandedCanvas] = useState(false);
  const [showGrid, setShowGrid] = useState(true);
  const [zoom, setZoom] = useState(1.0);
  const [pan, setPan] = useState({ x: 8, y: 8 });
  const [nowTick, setNowTick] = useState(Date.now());
  const [showAllLegend, setShowAllLegend] = useState(false);
  const [statusFilter, setStatusFilter] = useState<TableStatus | 'all'>('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Draft state during Edit Mode (local only until "Guardar distribución")
  const [draftTables, setDraftTables] = useState<TableNode[]>([]);
  const [draftZones, setDraftZones] = useState<ZoneDefinition[]>([]);
  const [undoStack, setUndoStack] = useState<TableNode[][]>([]);
  const [selectedEditId, setSelectedEditId] = useState<string | null>(null);
  const [newZoneName, setNewZoneName] = useState('');
  const [showNewZoneInput, setShowNewZoneInput] = useState(false);

  // Space Manager Modal
  const [spaceModalOpen, setSpaceModalOpen] = useState(false);
  const [modalNewSpaceName, setModalNewSpaceName] = useState('');
  const [editingSpaceId, setEditingSpaceId] = useState<string | null>(null);
  const [editingSpaceName, setEditingSpaceName] = useState('');
  const [confirmDeleteZoneId, setConfirmDeleteZoneId] = useState<string | null>(null);
  const [zoneError, setZoneError] = useState('');

  // Operation mode selected table modal / sheet
  const [inspectedTableId, setInspectedTableId] = useState<string | null>(null);
  const [guestPromptCount, setGuestPromptCount] = useState(2);
  const [transferMode, setTransferMode] = useState<'transfer' | 'merge' | null>(null);

  // Pointer drag / pan / pinch refs
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const activePointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchStateRef = useRef<{
    dist0: number;
    mid0: { x: number; y: number };
    zoom0: number;
    pan0: { x: number; y: number };
  } | null>(null);
  const dragStateRef = useRef<{
    type: 'pan' | 'node' | 'resize';
    nodeId?: string;
    startClientX: number;
    startClientY: number;
    origX: number;
    origY: number;
    origW: number;
    origH: number;
    didMove: boolean;
    undoSaved: boolean;
  } | null>(null);
  const suppressNextTapRef = useRef(false);
  const userAdjustedViewportRef = useRef(false);

  useEffect(() => {
    const id = window.setInterval(() => setNowTick(Date.now()), 30000);
    return () => window.clearInterval(id);
  }, []);

  const currentZones = editMode ? draftZones : restaurant.zones;
  const currentTables = editMode ? draftTables : tables;

  useEffect(() => {
    if (currentZones.length > 0 && !currentZones.some((z) => z.id === activeZoneId)) {
      setActiveZoneId(currentZones[0].id);
    }
  }, [currentZones, activeZoneId]);

  const effectiveZoneId = useMemo(() => {
    if (currentZones.some((z) => z.id === activeZoneId)) return activeZoneId;
    return currentZones[0]?.id || 'zone_salon';
  }, [currentZones, activeZoneId]);

  const zoneNodes = useMemo(
    () => currentTables.filter((t) => t.zoneId === effectiveZoneId),
    [currentTables, effectiveZoneId]
  );

  const physicalCountInView = useMemo(
    () => zoneNodes.filter((n) => n.kind === 'table').length,
    [zoneNodes]
  );

  const occupiedCountInView = useMemo(
    () =>
      zoneNodes.filter(
        (n) =>
          n.kind === 'table' &&
          ['occupied', 'preparing', 'ready', 'pending_payment'].includes(n.status)
      ).length,
    [zoneNodes]
  );

  const filteredZoneTablesList = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return zoneNodes
      .filter((n) => n.kind === 'table')
      .filter((t) => (statusFilter === 'all' ? true : t.status === statusFilter))
      .filter((t) => (!q ? true : t.name.toLowerCase().includes(q) || (t.number || '').toLowerCase().includes(q)))
      .sort((a, b) => a.name.localeCompare(b.name, 'es', { numeric: true }));
  }, [zoneNodes, statusFilter, searchQuery]);

  const viewSummaryLabel = useMemo(() => {
    const zName = currentZones.find((z) => z.id === effectiveZoneId)?.name || 'Espacio';
    return `${zName} · ${physicalCountInView} ${physicalCountInView === 1 ? 'mesa' : 'mesas'}${
      !editMode && occupiedCountInView > 0 ? ` (${occupiedCountInView} ocupadas)` : ''
    }`;
  }, [currentZones, effectiveZoneId, physicalCountInView, occupiedCountInView, editMode]);

  const selectedEditNode = useMemo(
    () => draftTables.find((t) => t.id === selectedEditId) || null,
    [draftTables, selectedEditId]
  );

  const inspectedTable = useMemo(
    () => tables.find((t) => t.id === inspectedTableId) || null,
    [tables, inspectedTableId]
  );

  const inspectedOrder = useMemo(() => {
    if (!inspectedTable?.currentOrderId) return null;
    return orders.find((o) => o.id === inspectedTable.currentOrderId) || null;
  }, [inspectedTable, orders]);

  const fitZoneToViewport = useCallback(
    (nodesToFit: TableNode[]) => {
      const vp = viewportRef.current;
      if (!vp) return;
      const rect = vp.getBoundingClientRect();
      if (rect.width < 40 || rect.height < 40) return;

      if (nodesToFit.length === 0) {
        const fitZ = clamp(
          Math.min((rect.width - 24) / LOGICAL_WIDTH, (rect.height - 24) / LOGICAL_HEIGHT),
          0.42,
          1.1
        );
        setZoom(Number(fitZ.toFixed(2)));
        setPan({
          x: Math.round((rect.width - LOGICAL_WIDTH * fitZ) / 2),
          y: Math.round((rect.height - LOGICAL_HEIGHT * fitZ) / 2),
        });
        return;
      }

      const margin = 38;
      const minX = Math.min(...nodesToFit.map((n) => n.x)) - margin;
      const minY = Math.min(...nodesToFit.map((n) => n.y)) - margin;
      const maxX = Math.max(...nodesToFit.map((n) => n.x + n.width)) + margin;
      const maxY = Math.max(...nodesToFit.map((n) => n.y + n.height)) + margin;

      const boxW = Math.max(300, maxX - minX);
      const boxH = Math.max(220, maxY - minY);
      const fitZ = clamp(
        Math.min((rect.width - 20) / boxW, (rect.height - 20) / boxH),
        0.42,
        1.15
      );
      const nextX = Math.round((rect.width - boxW * fitZ) / 2 - minX * fitZ);
      const nextY = Math.round((rect.height - boxH * fitZ) / 2 - minY * fitZ);
      setZoom(Number(fitZ.toFixed(2)));
      setPan({ x: nextX, y: nextY });
    },
    []
  );

  // Auto-fit when zone switches, view layout switches back to canvas, or container resizes
  useEffect(() => {
    userAdjustedViewportRef.current = false;
  }, [effectiveZoneId, viewLayout]);

  useEffect(() => {
    if (viewLayout !== 'canvas') return;
    const raf = window.requestAnimationFrame(() => {
      fitZoneToViewport(zoneNodes);
    });
    return () => window.cancelAnimationFrame(raf);
  }, [effectiveZoneId, viewLayout, expandedCanvas]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (viewLayout !== 'canvas' || !viewportRef.current) return;
    const obs = new ResizeObserver(() => {
      if (!userAdjustedViewportRef.current) {
        fitZoneToViewport(zoneNodes);
      }
    });
    obs.observe(viewportRef.current);
    return () => obs.disconnect();
  }, [viewLayout, fitZoneToViewport, zoneNodes]);

  const handleFitView = () => {
    userAdjustedViewportRef.current = false;
    fitZoneToViewport(zoneNodes);
  };

  const pushUndoSnapshot = useCallback((snapshot: TableNode[]) => {
    setUndoStack((prev) => [...prev.slice(-24), snapshot.map((t) => ({ ...t }))]);
  }, []);

  const handleUndo = () => {
    setUndoStack((prev) => {
      if (prev.length === 0) return prev;
      const last = prev[prev.length - 1];
      setDraftTables(last);
      if (selectedEditId && !last.some((t) => t.id === selectedEditId)) {
        setSelectedEditId(null);
      }
      return prev.slice(0, -1);
    });
  };

  const enterEditMode = () => {
    setDraftTables(tables.map((t) => ({ ...t })));
    setDraftZones(restaurant.zones.map((z) => ({ ...z })));
    setUndoStack([]);
    setSelectedEditId(null);
    setViewLayout('canvas');
    setStatusFilter('all');
    setSearchQuery('');
    setZoneError('');
    setConfirmDeleteZoneId(null);
    setEditMode(true);
  };

  const handleSaveLayout = async () => {
    await saveFloorPlan(draftTables, draftZones);
    setEditMode(false);
    setUndoStack([]);
    setSelectedEditId(null);
    setZoneError('');
    setConfirmDeleteZoneId(null);
  };

  const addElement = (kind: TableKind, shape: TableShape) => {
    pushUndoSnapshot(draftTables);
    const tableCount = draftTables.filter((t) => t.kind === 'table').length + 1;
    const isTable = kind === 'table';
    const width =
      kind === 'wall'
        ? 220
        : kind === 'bar'
        ? 180
        : kind === 'column'
        ? 48
        : shape === 'rectangle'
        ? 155
        : 118;
    const height =
      kind === 'wall' ? 22 : kind === 'bar' ? 75 : kind === 'column' ? 48 : 112;

    const numStr = String(tableCount).padStart(2, '0');
    const labels: Record<TableKind, string> = {
      table: `Mesa ${numStr}`,
      wall: 'Pared',
      bar: 'Barra',
      column: 'Columna',
      decor: 'Decoración',
    };

    const existingInZone = draftTables.filter((t) => t.zoneId === effectiveZoneId).length;
    const col = existingInZone % 4;
    const row = Math.floor(existingInZone / 4) % 3;

    const newNode: TableNode = {
      id: generateLocalId('tbl'),
      restaurantId: restaurant.id,
      zoneId: effectiveZoneId,
      name: labels[kind],
      number: isTable ? numStr : undefined,
      kind,
      shape,
      x: clamp(48 + col * 190, 24, LOGICAL_WIDTH - width - 24),
      y: clamp(48 + row * 165, 24, LOGICAL_HEIGHT - height - 24),
      width,
      height,
      rotation: 0,
      capacity: isTable ? (shape === 'rectangle' ? 6 : 4) : 0,
      status: 'available',
      deleted: false,
      version: 1,
      updatedAtMs: Date.now(),
    };
    setDraftTables((prev) => [...prev, newNode]);
    setSelectedEditId(newNode.id);
  };

  const duplicateSelected = () => {
    if (!selectedEditNode) return;
    pushUndoSnapshot(draftTables);
    const clone: TableNode = {
      ...selectedEditNode,
      id: generateLocalId('tbl'),
      name: `${selectedEditNode.name} (copia)`.slice(0, 50),
      x: clamp(selectedEditNode.x + 36, 20, LOGICAL_WIDTH - selectedEditNode.width - 20),
      y: clamp(selectedEditNode.y + 36, 20, LOGICAL_HEIGHT - selectedEditNode.height - 20),
      status: 'available',
      currentOrderId: undefined,
      guestCount: undefined,
      occupiedAt: undefined,
      version: 1,
      updatedAtMs: Date.now(),
    };
    setDraftTables((prev) => [...prev, clone]);
    setSelectedEditId(clone.id);
  };

  const handleAutoArrangeZone = () => {
    const zoneTables = draftTables
      .filter((t) => t.zoneId === effectiveZoneId && t.kind === 'table')
      .sort((a, b) => a.name.localeCompare(b.name, 'es', { numeric: true }));
    if (zoneTables.length === 0) return;

    pushUndoSnapshot(draftTables);
    const cols = zoneTables.length <= 4 ? 2 : zoneTables.length <= 9 ? 3 : 4;
    const cellW = Math.floor((LOGICAL_WIDTH - 80) / cols);
    const cellH = 175;
    const posMap = new Map<string, { x: number; y: number }>();

    zoneTables.forEach((t, idx) => {
      const c = idx % cols;
      const r = Math.floor(idx / cols);
      const x = clamp(Math.round(48 + c * cellW + (cellW - t.width) / 4), 24, LOGICAL_WIDTH - t.width - 24);
      const y = clamp(Math.round(48 + r * cellH), 24, LOGICAL_HEIGHT - t.height - 24);
      posMap.set(t.id, { x, y });
    });

    const nextDraft = draftTables.map((t) => {
      const nextPos = posMap.get(t.id);
      return nextPos ? { ...t, x: nextPos.x, y: nextPos.y } : t;
    });
    setDraftTables(nextDraft);
    window.requestAnimationFrame(() => {
      fitZoneToViewport(nextDraft.filter((t) => t.zoneId === effectiveZoneId));
    });
  };

  const getPinchMetrics = (map: Map<number, { x: number; y: number }>) => {
    const pts = Array.from(map.values());
    if (pts.length < 2) return null;
    const [p1, p2] = pts;
    const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
    const rect = viewportRef.current?.getBoundingClientRect();
    const mid = {
      x: (p1.x + p2.x) / 2 - (rect?.left || 0),
      y: (p1.y + p2.y) / 2 - (rect?.top || 0),
    };
    return { dist: Math.max(10, dist), mid };
  };

  const handleCanvasPointerDown = (e: React.PointerEvent) => {
    activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (activePointersRef.current.size === 2) {
      dragStateRef.current = null;
      const metrics = getPinchMetrics(activePointersRef.current);
      if (metrics) {
        pinchStateRef.current = {
          dist0: metrics.dist,
          mid0: metrics.mid,
          zoom0: zoom,
          pan0: { ...pan },
        };
        userAdjustedViewportRef.current = true;
      }
      return;
    }

    const target = e.target as HTMLElement;
    const clickedBg = e.target === e.currentTarget || target.dataset.canvasBg === 'true';
    if (editMode && clickedBg) {
      setSelectedEditId(null);
    }

    // In operation mode, allow panning starting anywhere on canvas (including over tables)
    if (clickedBg || !editMode) {
      dragStateRef.current = {
        type: 'pan',
        startClientX: e.clientX,
        startClientY: e.clientY,
        origX: pan.x,
        origY: pan.y,
        origW: 0,
        origH: 0,
        didMove: false,
        undoSaved: false,
      };
    }
  };

  const handleNodePointerDown = (e: React.PointerEvent, node: TableNode) => {
    if (!editMode) {
      // Let canvas handle potential pan while tracking pointer tap
      return;
    }
    e.stopPropagation();
    activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (activePointersRef.current.size >= 2) return;

    setSelectedEditId(node.id);
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    dragStateRef.current = {
      type: 'node',
      nodeId: node.id,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origX: node.x,
      origY: node.y,
      origW: node.width,
      origH: node.height,
      didMove: false,
      undoSaved: false,
    };
  };

  const handleResizePointerDown = (e: React.PointerEvent, node: TableNode) => {
    if (!editMode) return;
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    dragStateRef.current = {
      type: 'resize',
      nodeId: node.id,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origX: node.x,
      origY: node.y,
      origW: node.width,
      origH: node.height,
      didMove: false,
      undoSaved: false,
    };
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (activePointersRef.current.has(e.pointerId)) {
      activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }

    if (activePointersRef.current.size === 2 && pinchStateRef.current) {
      const metrics = getPinchMetrics(activePointersRef.current);
      if (!metrics) return;
      const p = pinchStateRef.current;
      const nextZoom = clamp(Number((p.zoom0 * (metrics.dist / p.dist0)).toFixed(2)), 0.4, 1.8);
      const nextPanX = Math.round(metrics.mid.x - ((p.mid0.x - p.pan0.x) / p.zoom0) * nextZoom);
      const nextPanY = Math.round(metrics.mid.y - ((p.mid0.y - p.pan0.y) / p.zoom0) * nextZoom);
      setZoom(nextZoom);
      setPan({ x: nextPanX, y: nextPanY });
      suppressNextTapRef.current = true;
      return;
    }

    const drag = dragStateRef.current;
    if (!drag) return;

    const dx = e.clientX - drag.startClientX;
    const dy = e.clientY - drag.startClientY;
    if (Math.hypot(dx, dy) > 5) {
      drag.didMove = true;
    }

    if (drag.type === 'pan') {
      if (drag.didMove) {
        userAdjustedViewportRef.current = true;
        suppressNextTapRef.current = true;
        setPan({ x: drag.origX + dx, y: drag.origY + dy });
      }
      return;
    }

    if (!drag.didMove || !drag.nodeId) return;

    if (!drag.undoSaved) {
      pushUndoSnapshot(draftTables);
      drag.undoSaved = true;
    }

    const snap = showGrid ? 15 : 1;
    const logicalDx = dx / zoom;
    const logicalDy = dy / zoom;

    if (drag.type === 'node') {
      setDraftTables((prev) =>
        prev.map((t) => {
          if (t.id !== drag.nodeId) return t;
          const nextX = clamp(
            Math.round((drag.origX + logicalDx) / snap) * snap,
            18,
            LOGICAL_WIDTH - t.width - 18
          );
          const nextY = clamp(
            Math.round((drag.origY + logicalDy) / snap) * snap,
            18,
            LOGICAL_HEIGHT - t.height - 18
          );
          return { ...t, x: nextX, y: nextY };
        })
      );
      return;
    }

    if (drag.type === 'resize') {
      setDraftTables((prev) =>
        prev.map((t) => {
          if (t.id !== drag.nodeId) return t;
          const minW = t.kind === 'table' ? 68 : 28;
          const minH = t.kind === 'table' ? 64 : 20;
          const nextW = clamp(
            Math.round((drag.origW + logicalDx) / snap) * snap,
            minW,
            Math.min(480, LOGICAL_WIDTH - t.x - 18)
          );
          const nextH = clamp(
            Math.round((drag.origH + logicalDy) / snap) * snap,
            minH,
            Math.min(360, LOGICAL_HEIGHT - t.y - 18)
          );
          return { ...t, width: nextW, height: nextH };
        })
      );
    }
  };

  const handlePointerUpOrCancel = (e: React.PointerEvent) => {
    activePointersRef.current.delete(e.pointerId);
    if (activePointersRef.current.size < 2) {
      pinchStateRef.current = null;
    }
    dragStateRef.current = null;
    if (suppressNextTapRef.current) {
      window.setTimeout(() => {
        suppressNextTapRef.current = false;
      }, 60);
    }
  };

  const handleCreateZone = () => {
    const clean = newZoneName.trim().slice(0, 40);
    if (!clean) return;
    const z: ZoneDefinition = { id: generateLocalId('zone'), name: clean };
    setDraftZones((prev) => [...prev, z]);
    setActiveZoneId(z.id);
    setNewZoneName('');
    setShowNewZoneInput(false);
    setZoneError('');
  };

  const canDeleteZone = (zoneId: string, zoneList: ZoneDefinition[], tableList: TableNode[]) => {
    if (zoneList.length <= 1) {
      return 'Debe quedar al menos un espacio en el plano.';
    }
    const busy = tableList.some(
      (t) =>
        t.zoneId === zoneId &&
        t.kind === 'table' &&
        (Boolean(t.currentOrderId) || t.status !== 'available')
    );
    if (busy) {
      return 'No puedes eliminar este espacio porque tiene mesas ocupadas o con pedidos activos.';
    }
    return '';
  };

  const executeDeleteDraftZone = (zoneId: string) => {
    const err = canDeleteZone(zoneId, draftZones, draftTables);
    if (err) {
      setZoneError(err);
      setConfirmDeleteZoneId(null);
      return;
    }
    const nextZones = draftZones.filter((z) => z.id !== zoneId);
    const nextTables = draftTables.filter((t) => t.zoneId !== zoneId);
    setDraftZones(nextZones);
    setDraftTables(nextTables);
    if (selectedEditNode?.zoneId === zoneId) setSelectedEditId(null);
    if (effectiveZoneId === zoneId && nextZones[0]) {
      setActiveZoneId(nextZones[0].id);
    }
    setConfirmDeleteZoneId(null);
    setZoneError('');
  };

  const handleModalAddSpace = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = modalNewSpaceName.trim().slice(0, 40);
    if (!clean) return;
    const newZ: ZoneDefinition = { id: generateLocalId('zone'), name: clean };
    const nextZones = [...restaurant.zones, newZ];
    await saveFloorPlan(tables, nextZones);
    setActiveZoneId(newZ.id);
    setModalNewSpaceName('');
    setZoneError('');
  };

  const handleModalRenameSpace = async (zoneId: string) => {
    const clean = editingSpaceName.trim().slice(0, 40);
    if (!clean) return;
    const nextZones = restaurant.zones.map((z) => (z.id === zoneId ? { ...z, name: clean } : z));
    await saveFloorPlan(tables, nextZones);
    setEditingSpaceId(null);
    setEditingSpaceName('');
  };

  const handleModalDeleteSpace = async (zoneId: string) => {
    const err = canDeleteZone(zoneId, restaurant.zones, tables);
    if (err) {
      setZoneError(err);
      setConfirmDeleteZoneId(null);
      return;
    }
    const nextZones = restaurant.zones.filter((z) => z.id !== zoneId);
    const nextTables = tables.filter((t) => t.zoneId !== zoneId);
    await saveFloorPlan(nextTables, nextZones);
    if (effectiveZoneId === zoneId && nextZones[0]) {
      setActiveZoneId(nextZones[0].id);
    }
    setConfirmDeleteZoneId(null);
    setZoneError('');
  };

  const updateSelectedNode = (patch: Partial<TableNode>, withUndo = false) => {
    if (!selectedEditNode) return;
    if (withUndo) pushUndoSnapshot(draftTables);
    setDraftTables((prev) =>
      prev.map((t) => (t.id === selectedEditNode.id ? { ...t, ...patch } : t))
    );
  };

  const deleteSelectedNode = () => {
    if (!selectedEditNode) return;
    pushUndoSnapshot(draftTables);
    setDraftTables((prev) => prev.filter((t) => t.id !== selectedEditNode.id));
    setSelectedEditId(null);
  };

  const openTableModal = (node: TableNode) => {
    setInspectedTableId(node.id);
    setGuestPromptCount(node.guestCount || node.capacity || 2);
    setTransferMode(null);
  };

  const searchLower = searchQuery.trim().toLowerCase();

  return (
    <div className="space-y-5">
      <KpiHeaderRow
        title="¡Buen servicio!"
        subtitle="Todo listo para atender a tus clientes."
        onNavigate={onNavigate}
        onOpenConflicts={onOpenConflicts}
      />

      {/* Main Floor Plan Card */}
      <div className="rounded-[24px] bg-white dark:bg-[#201D1A] border border-[#EBE6DC] dark:border-[#35302A] p-4 sm:p-6 space-y-4">
        {/* Card Header + Actions */}
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-xl font-bold tracking-tight text-[#1C1917] dark:text-[#F4EFE6]">
              Plano de mesas
            </h2>
            <p className="text-sm text-[#78716C] dark:text-[#A8A095] mt-0.5">
              {editMode
                ? 'Arrastra, redimensiona o rota cada mesa; guarda al terminar.'
                : 'Toca una mesa para ver su cuenta o tomar pedido.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {role === 'admin' && !editMode && (
              <button
                onClick={enterEditMode}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-2xl bg-white dark:bg-[#26221E] border border-[#E6E0D4] dark:border-[#35302A] hover:border-[#D9A73E] text-sm font-semibold text-[#1C1917] dark:text-[#F4EFE6] transition-colors"
              >
                <Settings className="w-4 h-4" />
                <span>Editar plano</span>
              </button>
            )}

            {editMode && (
              <>
                <button
                  type="button"
                  onClick={handleUndo}
                  disabled={undoStack.length === 0}
                  title="Deshacer último cambio"
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-2xl border border-[#E6E0D4] dark:border-[#35302A] bg-white dark:bg-[#26221E] disabled:opacity-40 text-xs font-semibold"
                >
                  <Undo2 className="w-4 h-4" />
                  <span className="hidden sm:inline">Deshacer</span>
                </button>
                <button
                  type="button"
                  onClick={handleAutoArrangeZone}
                  title="Ordenar mesas automáticamente"
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-2xl border border-[#E6E0D4] dark:border-[#35302A] bg-white dark:bg-[#26221E] text-xs font-semibold"
                >
                  <Sparkles className="w-4 h-4 text-[#B78103]" />
                  <span>Ordenar</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowGrid(!showGrid)}
                  className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-2xl border text-xs font-semibold ${
                    showGrid
                      ? 'bg-[#FEF3C7] border-[#FFD768] text-[#92400E]'
                      : 'bg-white dark:bg-[#26221E] border-[#E6E0D4] dark:border-[#35302A]'
                  }`}
                >
                  <Grid3X3 className="w-4 h-4" />
                  <span className="hidden sm:inline">Cuadrícula</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEditMode(false);
                    setUndoStack([]);
                    setSelectedEditId(null);
                  }}
                  className="px-3.5 py-2 rounded-2xl border border-[#E6E0D4] dark:border-[#35302A] bg-white dark:bg-[#26221E] text-xs font-semibold"
                >
                  Descartar
                </button>
                <button
                  type="button"
                  onClick={handleSaveLayout}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-2xl bg-[#FFD768] hover:bg-[#F5C64A] text-[#1C1917] text-sm font-semibold"
                >
                  <Save className="w-4 h-4" />
                  <span>Guardar</span>
                </button>
              </>
            )}
          </div>
        </div>

        {/* Space Pills with live table counters (No 'Todas' option) */}
        <div className="flex items-center gap-2 overflow-x-auto pb-1">
          {currentZones.map((z) => {
            const active = effectiveZoneId === z.id;
            const zTables = currentTables.filter((t) => t.zoneId === z.id && t.kind === 'table');
            const zBusy = zTables.filter((t) =>
              ['occupied', 'preparing', 'ready', 'pending_payment'].includes(t.status)
            ).length;
            return (
              <div
                key={z.id}
                className={`inline-flex items-center rounded-full text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                  active
                    ? 'bg-[#1C1917] text-white dark:bg-[#FFD768] dark:text-[#1C1917]'
                    : 'bg-[#F3EFE7] dark:bg-[#292521] text-[#575049] dark:text-[#BFB7AC]'
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    setActiveZoneId(z.id);
                    setZoneError('');
                  }}
                  className="px-4 py-1.5 rounded-full inline-flex items-center gap-1.5"
                >
                  <span>{z.name}</span>
                  <span
                    className={`text-[10px] px-1.5 py-0.5 rounded-full tabular-nums ${
                      active
                        ? 'bg-white/20 dark:bg-black/15'
                        : 'bg-black/5 dark:bg-white/10'
                    }`}
                  >
                    {!editMode && zBusy > 0 ? `${zBusy}/${zTables.length}` : zTables.length}
                  </span>
                </button>
                {editMode && currentZones.length > 1 && (
                  <button
                    type="button"
                    aria-label={`Eliminar espacio ${z.name}`}
                    onClick={() => {
                      const err = canDeleteZone(z.id, draftZones, draftTables);
                      if (err) {
                        setZoneError(err);
                        return;
                      }
                      const count = draftTables.filter((t) => t.zoneId === z.id).length;
                      if (count > 0) {
                        setConfirmDeleteZoneId(z.id);
                      } else {
                        executeDeleteDraftZone(z.id);
                      }
                    }}
                    className="pr-2.5 pl-0.5 py-1.5 opacity-80 hover:opacity-100"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            );
          })}

          {editMode ? (
            showNewZoneInput ? (
              <div className="inline-flex items-center gap-1 shrink-0">
                <input
                  type="text"
                  value={newZoneName}
                  onChange={(e) => setNewZoneName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleCreateZone();
                    }
                  }}
                  placeholder="Ej: Principal, Terraza..."
                  className="px-3 py-1.5 rounded-full border border-[#E6E0D4] dark:border-[#35302A] bg-[#FAF7F2] dark:bg-[#161412] text-xs w-40"
                />
                <button
                  type="button"
                  onClick={handleCreateZone}
                  className="p-1.5 rounded-full bg-[#FFD768] text-[#1C1917]"
                >
                  <Check className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setShowNewZoneInput(false)}
                  className="p-1.5 rounded-full bg-[#F3EFE7] dark:bg-[#292521]"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setShowNewZoneInput(true)}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full border border-dashed border-[#C7BFAF] text-xs font-semibold text-[#575049] dark:text-[#BFB7AC] hover:border-[#1C1917] whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Espacio</span>
              </button>
            )
          ) : (
            role === 'admin' && (
              <button
                type="button"
                onClick={() => {
                  setZoneError('');
                  setConfirmDeleteZoneId(null);
                  setEditingSpaceId(null);
                  setSpaceModalOpen(true);
                }}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full border border-dashed border-[#C7BFAF] dark:border-[#4B453E] text-xs font-semibold text-[#6E675F] dark:text-[#BFB7AC] hover:border-[#1C1917] whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Espacios</span>
              </button>
            )
          )}
        </div>

        {/* Inline Zone Error or Delete Confirmation in Edit Mode */}
        {zoneError && !spaceModalOpen && (
          <div className="rounded-xl bg-[#FDECEC] border border-[#FCA5A5] text-[#991B1B] px-3.5 py-2 text-xs font-medium flex items-center justify-between gap-2">
            <span>{zoneError}</span>
            <button type="button" onClick={() => setZoneError('')}>
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {editMode && confirmDeleteZoneId && (
          <div className="rounded-xl bg-[#FFFBEB] border border-[#FFD768] px-3.5 py-2.5 text-xs flex flex-wrap items-center justify-between gap-2">
            <span>
              ¿Eliminar el espacio{' '}
              <strong>
                {draftZones.find((z) => z.id === confirmDeleteZoneId)?.name}
              </strong>{' '}
              y sus {draftTables.filter((t) => t.zoneId === confirmDeleteZoneId).length} elementos?
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteZoneId(null)}
                className="px-3 py-1 rounded-lg bg-white border border-[#E6E0D4] font-medium"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => executeDeleteDraftZone(confirmDeleteZoneId)}
                className="px-3 py-1 rounded-lg bg-[#991B1B] text-white font-semibold"
              >
                Sí, eliminar
              </button>
            </div>
          </div>
        )}

        {/* Operation Mode: Clickable Status Filter + Quick Search */}
        {!editMode && (
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <button
                type="button"
                onClick={() => setStatusFilter('all')}
                className={`px-2.5 py-1 rounded-full font-medium transition-colors ${
                  statusFilter === 'all'
                    ? 'bg-[#EAE5DA] dark:bg-[#2E2A25] text-[#1C1917] dark:text-[#F4EFE6]'
                    : 'text-[#78716C] hover:bg-[#F6F3EC] dark:hover:bg-[#26221E]'
                }`}
              >
                Todas
              </button>
              {(['available', 'occupied', 'pending_payment'] as TableStatus[]).map((st) => {
                const active = statusFilter === st;
                return (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setStatusFilter(active ? 'all' : st)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full font-medium transition-colors ${
                      active
                        ? 'bg-[#1C1917] text-white dark:bg-[#FFD768] dark:text-[#1C1917]'
                        : 'text-[#6E675F] dark:text-[#A8A095] hover:bg-[#F6F3EC] dark:hover:bg-[#26221E]'
                    }`}
                  >
                    <span className={`w-2.5 h-2.5 rounded-full ${STATUS_META[st].dot}`} />
                    <span>{STATUS_META[st].label}</span>
                  </button>
                );
              })}
              {showAllLegend &&
                (['preparing', 'ready', 'reserved', 'out_of_service'] as TableStatus[]).map((st) => {
                  const active = statusFilter === st;
                  return (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setStatusFilter(active ? 'all' : st)}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full font-medium transition-colors ${
                        active
                          ? 'bg-[#1C1917] text-white dark:bg-[#FFD768] dark:text-[#1C1917]'
                          : 'text-[#6E675F] dark:text-[#A8A095] hover:bg-[#F6F3EC] dark:hover:bg-[#26221E]'
                      }`}
                    >
                      <span className={`w-2.5 h-2.5 rounded-full ${STATUS_META[st].dot}`} />
                      <span>{STATUS_META[st].label}</span>
                    </button>
                  );
                })}
              <button
                type="button"
                onClick={() => setShowAllLegend(!showAllLegend)}
                className="text-[11px] underline text-[#8C847B] hover:text-[#1C1917] px-1.5"
              >
                {showAllLegend ? 'Menos' : 'Más estados'}
              </button>
            </div>

            <div className="relative w-full sm:w-48">
              <Search className="w-3.5 h-3.5 text-[#8C847B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Buscar mesa..."
                className="w-full min-w-0 pl-8 pr-7 py-1.5 rounded-xl border border-[#E6E0D4] dark:border-[#35302A] bg-[#FAF7F2] dark:bg-[#161412] text-xs"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Limpiar búsqueda"
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-[#8C847B]"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        )}

        {/* Edit Mode Creation Palette */}
        {editMode && (
          <div className="rounded-2xl bg-[#F6F3EC] dark:bg-[#26221E] border border-[#EBE6DC] dark:border-[#35302A] p-2.5 sm:p-3 flex items-center gap-2 overflow-x-auto">
            <span className="text-xs font-semibold text-[#6E675F] shrink-0">Agregar:</span>
            <button
              type="button"
              onClick={() => addElement('table', 'square')}
              className="px-3 py-1.5 rounded-xl bg-white dark:bg-[#201D1A] border border-[#E6E0D4] dark:border-[#35302A] hover:border-[#FFD768] text-xs font-medium whitespace-nowrap shrink-0"
            >
              + Mesa cuadrada
            </button>
            <button
              type="button"
              onClick={() => addElement('table', 'rectangle')}
              className="px-3 py-1.5 rounded-xl bg-white dark:bg-[#201D1A] border border-[#E6E0D4] dark:border-[#35302A] hover:border-[#FFD768] text-xs font-medium whitespace-nowrap shrink-0"
            >
              + Mesa rect.
            </button>
            <button
              type="button"
              onClick={() => addElement('table', 'circle')}
              className="px-3 py-1.5 rounded-xl bg-white dark:bg-[#201D1A] border border-[#E6E0D4] dark:border-[#35302A] hover:border-[#FFD768] text-xs font-medium whitespace-nowrap shrink-0"
            >
              + Mesa redonda
            </button>
            <button
              type="button"
              onClick={() => addElement('bar', 'rectangle')}
              className="px-3 py-1.5 rounded-xl bg-white dark:bg-[#201D1A] border border-[#E6E0D4] dark:border-[#35302A] hover:border-[#FFD768] text-xs font-medium whitespace-nowrap shrink-0"
            >
              + Barra
            </button>
            <button
              type="button"
              onClick={() => addElement('wall', 'rectangle')}
              className="px-3 py-1.5 rounded-xl bg-white dark:bg-[#201D1A] border border-[#E6E0D4] dark:border-[#35302A] hover:border-[#FFD768] text-xs font-medium whitespace-nowrap shrink-0"
            >
              + Pared
            </button>
            <button
              type="button"
              onClick={() => addElement('column', 'circle')}
              className="px-3 py-1.5 rounded-xl bg-white dark:bg-[#201D1A] border border-[#E6E0D4] dark:border-[#35302A] hover:border-[#FFD768] text-xs font-medium whitespace-nowrap shrink-0"
            >
              + Columna
            </button>
            <button
              type="button"
              onClick={() => addElement('decor', 'square')}
              className="px-3 py-1.5 rounded-xl bg-white dark:bg-[#201D1A] border border-[#E6E0D4] dark:border-[#35302A] hover:border-[#FFD768] text-xs font-medium whitespace-nowrap shrink-0"
            >
              + Decoración
            </button>
          </div>
        )}

        {/* Toolbar Row: Summary · View Toggle [Plano | Lista] · Zoom Controls */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
          <span className="text-sm text-[#78716C] dark:text-[#A8A095] font-medium min-w-0 truncate">
            {viewSummaryLabel}
          </span>

          <div className="flex items-center gap-2 shrink-0">
            {!editMode && (
              <div className="inline-flex p-0.5 rounded-xl bg-[#F3EFE7] dark:bg-[#292521]">
                <button
                  type="button"
                  onClick={() => setViewLayout('canvas')}
                  title="Vista de plano espacial"
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold transition-colors ${
                    viewLayout === 'canvas'
                      ? 'bg-white dark:bg-[#201D1A] text-[#1C1917] dark:text-[#F4EFE6] shadow-xs'
                      : 'text-[#6E675F] dark:text-[#A8A095]'
                  }`}
                >
                  <LayoutGrid className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Plano</span>
                </button>
                <button
                  type="button"
                  onClick={() => setViewLayout('list')}
                  title="Vista rápida en lista"
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold transition-colors ${
                    viewLayout === 'list'
                      ? 'bg-white dark:bg-[#201D1A] text-[#1C1917] dark:text-[#F4EFE6] shadow-xs'
                      : 'text-[#6E675F] dark:text-[#A8A095]'
                  }`}
                >
                  <List className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Lista</span>
                </button>
              </div>
            )}

            {viewLayout === 'canvas' && (
              <div className="flex items-center gap-1 sm:gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    userAdjustedViewportRef.current = true;
                    setZoom((z) => Math.max(0.4, Number((z - 0.1).toFixed(2))));
                  }}
                  aria-label="Alejar"
                  className="w-8 h-8 rounded-xl bg-[#F3EFE7] dark:bg-[#292521] flex items-center justify-center text-[#1C1917] dark:text-[#F4EFE6]"
                >
                  <Minus className="w-4 h-4" />
                </button>
                <span className="text-xs font-semibold tabular-nums min-w-[38px] text-center">
                  {Math.round(zoom * 100)}%
                </span>
                <button
                  type="button"
                  onClick={() => {
                    userAdjustedViewportRef.current = true;
                    setZoom((z) => Math.min(1.8, Number((z + 0.1).toFixed(2))));
                  }}
                  aria-label="Acercar"
                  className="w-8 h-8 rounded-xl bg-[#F3EFE7] dark:bg-[#292521] flex items-center justify-center text-[#1C1917] dark:text-[#F4EFE6]"
                >
                  <Plus className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={handleFitView}
                  aria-label="Ajustar vista"
                  title="Centrar y ajustar todas las mesas"
                  className="w-8 h-8 rounded-xl bg-[#F3EFE7] dark:bg-[#292521] flex items-center justify-center text-[#575049] dark:text-[#BFB7AC]"
                >
                  <Maximize2 className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setExpandedCanvas(!expandedCanvas)}
                  aria-label={expandedCanvas ? 'Reducir alto del plano' : 'Ampliar alto del plano'}
                  title={expandedCanvas ? 'Tamaño normal' : 'Ampliar espacio de trabajo'}
                  className={`w-8 h-8 rounded-xl flex items-center justify-center ${
                    expandedCanvas
                      ? 'bg-[#FFD768] text-[#1C1917]'
                      : 'bg-[#F3EFE7] dark:bg-[#292521] text-[#575049] dark:text-[#BFB7AC]'
                  }`}
                >
                  {expandedCanvas ? (
                    <Minimize2 className="w-3.5 h-3.5" />
                  ) : (
                    <Expand className="w-3.5 h-3.5" />
                  )}
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Spatial Canvas OR Quick List Mode */}
        {viewLayout === 'list' && !editMode ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {filteredZoneTablesList.length === 0 ? (
              <div className="sm:col-span-2 lg:col-span-3 rounded-2xl bg-[#FAF7F2] dark:bg-[#26221E] border border-dashed border-[#DFD8CB] dark:border-[#35302A] p-8 text-center text-xs text-[#78716C]">
                No hay mesas que coincidan con el filtro en este espacio.
              </div>
            ) : (
              filteredZoneTablesList.map((node) => {
                const meta = STATUS_META[node.status];
                const linkedOrder = node.currentOrderId
                  ? orders.find((o) => o.id === node.currentOrderId)
                  : undefined;
                const elapsed = node.occupiedAt ? formatDuration(nowTick - node.occupiedAt) : null;
                return (
                  <button
                    key={node.id}
                    type="button"
                    onClick={() => openTableModal(node)}
                    className="rounded-2xl bg-[#FAF7F2] dark:bg-[#26221E] border border-[#E6E0D4] dark:border-[#35302A] hover:border-[#FFD768] p-3.5 flex items-center justify-between gap-3 text-left transition-colors"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div
                        className={`w-11 h-11 rounded-2xl flex items-center justify-center font-bold text-sm shrink-0 ${meta.innerBg} ${meta.text}`}
                      >
                        {node.number || node.name.slice(0, 3)}
                      </div>
                      <div className="min-w-0">
                        <div className="font-bold text-sm truncate">{node.name}</div>
                        <div className="text-[11px] text-[#78716C] dark:text-[#A8A095] flex items-center gap-1.5 flex-wrap">
                          <span>
                            {node.guestCount && node.status !== 'available'
                              ? `${node.guestCount}/${node.capacity} puestos`
                              : `${node.capacity} puestos`}
                          </span>
                          {elapsed && node.status !== 'available' && (
                            <span className="inline-flex items-center gap-0.5 tabular-nums">
                              · <Clock className="w-3 h-3" /> {elapsed}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="text-right shrink-0 space-y-1">
                      <span
                        className={`inline-block px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${meta.innerBg} ${meta.text}`}
                      >
                        {meta.label}
                      </span>
                      {linkedOrder && (
                        <div className="text-xs font-bold tabular-nums">
                          {formatCOP(linkedOrder.total)}
                        </div>
                      )}
                    </div>
                  </button>
                );
              })
            )}
          </div>
        ) : (
          <div className="flex flex-col xl:flex-row gap-4 items-stretch">
            {/* Spatial Canvas Viewport */}
            <div
              ref={viewportRef}
              onPointerDown={handleCanvasPointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUpOrCancel}
              onPointerCancel={handlePointerUpOrCancel}
              onWheel={(e) => {
                if (e.ctrlKey || e.metaKey) {
                  e.preventDefault();
                  userAdjustedViewportRef.current = true;
                  const delta = e.deltaY < 0 ? 0.08 : -0.08;
                  setZoom((z) => clamp(Number((z + delta).toFixed(2)), 0.4, 1.8));
                }
              }}
              className={`flex-1 rounded-[20px] border border-[#EAE5DA] dark:border-[#35302A] bg-[#F5F2EB] dark:bg-[#191614] overflow-hidden touch-none select-none relative cursor-grab active:cursor-grabbing transition-[height] duration-200 ${
                expandedCanvas
                  ? 'h-[66vh] min-h-[460px]'
                  : 'h-[430px] sm:h-[520px] lg:h-[560px]'
              }`}
              data-canvas-bg="true"
            >
              {/* Subtle Gesture Helper Chip */}
              <div className="absolute bottom-2.5 left-3 z-10 pointer-events-none hidden sm:flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/80 dark:bg-[#201D1A]/80 border border-[#E6E0D4] dark:border-[#35302A] text-[10px] font-medium text-[#78716C] dark:text-[#A8A095]">
                <span>
                  {editMode
                    ? 'Arrastra mesas o usa la esquina para redimensionar'
                    : 'Arrastra para moverte · Toca una mesa para gestionar'}
                </span>
              </div>

              <div
                data-canvas-bg="true"
                style={{
                  width: LOGICAL_WIDTH,
                  height: LOGICAL_HEIGHT,
                  transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
                  transformOrigin: '0 0',
                  backgroundImage:
                    editMode && showGrid
                      ? 'radial-gradient(rgba(110, 103, 95, 0.22) 1px, transparent 1px)'
                      : undefined,
                  backgroundSize: editMode && showGrid ? '20px 20px' : undefined,
                }}
                className="relative"
              >
                {zoneNodes.map((node) => {
                  const isSelected = editMode && selectedEditId === node.id;
                  const linkedOrder = node.currentOrderId
                    ? orders.find((o) => o.id === node.currentOrderId)
                    : undefined;

                  const matchesFilter =
                    editMode ||
                    ((statusFilter === 'all' || node.status === statusFilter) &&
                      (!searchLower ||
                        node.name.toLowerCase().includes(searchLower) ||
                        (node.number || '').toLowerCase().includes(searchLower)));

                  // Architectural elements
                  if (node.kind !== 'table') {
                    return (
                      <div
                        key={node.id}
                        onPointerDown={(e) => handleNodePointerDown(e, node)}
                        style={{
                          left: node.x,
                          top: node.y,
                          width: node.width,
                          height: node.height,
                          transform: `rotate(${node.rotation}deg)`,
                        }}
                        className={`absolute flex items-center justify-center text-[11px] font-medium select-none ${
                          node.shape === 'circle' ? 'rounded-full' : 'rounded-2xl'
                        } ${
                          node.kind === 'wall'
                            ? 'bg-[#D8D1C5] dark:bg-[#3A342D] text-[#575049] dark:text-[#BFB7AC]'
                            : node.kind === 'bar'
                            ? 'bg-[#E9DEC9] dark:bg-[#352C21] border border-[#C9B79C] dark:border-[#524534] text-[#5C482C] dark:text-amber-200'
                            : 'bg-[#E7E0D5] dark:bg-[#2E2924] text-[#6E675F] dark:text-[#A8A095]'
                        } ${isSelected ? 'ring-2 ring-[#FFD768] shadow-lg z-20' : ''} ${
                          editMode ? 'cursor-move' : ''
                        }`}
                      >
                        <span className="truncate px-2">{node.name}</span>

                        {isSelected && (
                          <button
                            type="button"
                            onPointerDown={(e) => handleResizePointerDown(e, node)}
                            aria-label="Redimensionar elemento"
                            className="absolute -bottom-2 -right-2 w-5 h-5 rounded-full bg-[#FFD768] border-2 border-white dark:border-[#201D1A] shadow-md cursor-nwse-resize"
                          />
                        )}
                      </div>
                    );
                  }

                  const meta = STATUS_META[node.status];
                  const isHighlighted = node.status !== 'available' && node.status !== 'out_of_service';
                  const elapsed = node.occupiedAt ? formatDuration(nowTick - node.occupiedAt) : null;

                  return (
                    <div
                      key={node.id}
                      onPointerDown={(e) => handleNodePointerDown(e, node)}
                      onClick={() => {
                        if (suppressNextTapRef.current) return;
                        if (!editMode) {
                          openTableModal(node);
                        }
                      }}
                      style={{
                        left: node.x,
                        top: node.y,
                        width: node.width,
                        height: node.height,
                        transform: `rotate(${node.rotation}deg)`,
                      }}
                      className={`absolute select-none transition-opacity ${
                        editMode ? 'cursor-move' : 'cursor-pointer hover:scale-[1.02]'
                      } ${isSelected ? 'z-20' : ''} ${
                        matchesFilter ? 'opacity-100' : 'opacity-30'
                      }`}
                    >
                      {renderTableChairs(node)}

                      <div
                        className={`w-full h-full p-[3px] transition-all ${
                          node.shape === 'circle' ? 'rounded-full' : 'rounded-[22px]'
                        } ${isHighlighted ? meta.outerRing : 'border border-transparent'} ${
                          isSelected ? 'ring-3 ring-[#FFD768] shadow-xl' : ''
                        }`}
                      >
                        <div
                          className={`w-full h-full px-2 py-1.5 flex flex-col items-center justify-center text-center ${
                            node.shape === 'circle' ? 'rounded-full' : 'rounded-[17px]'
                          } ${meta.innerBg} ${meta.text}`}
                        >
                          <div className="font-bold text-sm leading-tight truncate max-w-full">
                            {node.name}
                          </div>
                          <div className="text-[11px] opacity-75 mt-0.5 tabular-nums">
                            {node.guestCount && node.status !== 'available'
                              ? `${node.guestCount}/${node.capacity} puestos`
                              : `${node.capacity} puestos`}
                          </div>
                          {linkedOrder && !editMode && (
                            <div className="mt-1 text-xs font-bold tabular-nums">
                              {formatCOP(linkedOrder.total)}
                            </div>
                          )}
                          {elapsed && node.status !== 'available' && !linkedOrder && !editMode && (
                            <div className="mt-0.5 text-[10px] opacity-75 inline-flex items-center gap-0.5 tabular-nums">
                              <Clock className="w-2.5 h-2.5" />
                              <span>{elapsed}</span>
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Direct Touch/Mouse Resize & Rotate Handles on Selected Element */}
                      {isSelected && (
                        <>
                          <button
                            type="button"
                            onPointerDown={(e) => e.stopPropagation()}
                            onClick={(e) => {
                              e.stopPropagation();
                              updateSelectedNode({ rotation: (node.rotation + 45) % 360 }, true);
                            }}
                            aria-label="Rotar 45 grados"
                            title="Rotar +45°"
                            className="absolute -top-3 -right-3 w-7 h-7 rounded-full bg-white dark:bg-[#201D1A] border border-[#E6E0D4] shadow-md flex items-center justify-center text-[#1C1917] dark:text-[#F4EFE6]"
                          >
                            <RotateCw className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onPointerDown={(e) => handleResizePointerDown(e, node)}
                            aria-label="Redimensionar mesa"
                            title="Arrastra para cambiar tamaño"
                            className="absolute -bottom-2.5 -right-2.5 w-6 h-6 rounded-full bg-[#FFD768] border-2 border-white dark:border-[#201D1A] shadow-md cursor-nwse-resize"
                          />
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Desktop (xl+) Side Element Inspector in Edit Mode */}
            {editMode && (
              <div className="hidden xl:block w-80 rounded-[20px] bg-[#FAF7F2] dark:bg-[#26221E] border border-[#EBE6DC] dark:border-[#35302A] p-4 space-y-4 shrink-0">
                <h3 className="text-sm font-bold">Propiedades del elemento</h3>
                {!selectedEditNode ? (
                  <p className="text-xs text-[#78716C] dark:text-[#A8A095] leading-relaxed">
                    Toca una mesa o elemento en el plano para moverlo, cambiar tamaño, rotar, moverlo de espacio o duplicarlo.
                  </p>
                ) : (
                  <div className="space-y-3 text-xs">
                    <div>
                      <label className="font-semibold block mb-1">Nombre / Etiqueta</label>
                      <input
                        type="text"
                        value={selectedEditNode.name}
                        onChange={(e) =>
                          updateSelectedNode({ name: e.target.value.slice(0, 60) })
                        }
                        className="w-full px-3 py-2 rounded-xl border border-[#E6E0D4] dark:border-[#35302A] bg-white dark:bg-[#161412]"
                      />
                    </div>

                    <div>
                      <label className="font-semibold block mb-1">Espacio</label>
                      <select
                        value={selectedEditNode.zoneId}
                        onChange={(e) => {
                          const nextZoneId = e.target.value;
                          updateSelectedNode({ zoneId: nextZoneId }, true);
                          setActiveZoneId(nextZoneId);
                        }}
                        className="w-full px-3 py-2 rounded-xl border border-[#E6E0D4] dark:border-[#35302A] bg-white dark:bg-[#161412]"
                      >
                        {draftZones.map((z) => (
                          <option key={z.id} value={z.id}>
                            {z.name}
                          </option>
                        ))}
                      </select>
                    </div>

                    {selectedEditNode.kind === 'table' && (
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="font-semibold block mb-1">Número</label>
                          <input
                            type="text"
                            value={selectedEditNode.number || ''}
                            onChange={(e) =>
                              updateSelectedNode({ number: e.target.value.slice(0, 12) })
                            }
                            className="w-full px-3 py-2 rounded-xl border border-[#E6E0D4] dark:border-[#35302A] bg-white dark:bg-[#161412]"
                          />
                        </div>
                        <div>
                          <label className="font-semibold block mb-1">Puestos</label>
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() =>
                                updateSelectedNode(
                                  { capacity: Math.max(1, selectedEditNode.capacity - 1) },
                                  true
                                )
                              }
                              className="w-8 h-8 rounded-lg bg-white dark:bg-[#201D1A] border border-[#E6E0D4] dark:border-[#35302A] flex items-center justify-center font-bold"
                            >
                              -
                            </button>
                            <span className="flex-1 text-center font-bold tabular-nums">
                              {selectedEditNode.capacity}
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                updateSelectedNode(
                                  { capacity: Math.min(30, selectedEditNode.capacity + 1) },
                                  true
                                )
                              }
                              className="w-8 h-8 rounded-lg bg-white dark:bg-[#201D1A] border border-[#E6E0D4] dark:border-[#35302A] flex items-center justify-center font-bold"
                            >
                              +
                            </button>
                          </div>
                        </div>
                      </div>
                    )}

                    <div>
                      <label className="font-semibold block mb-1">Forma</label>
                      <div className="grid grid-cols-3 gap-1.5">
                        {(['square', 'rectangle', 'circle'] as TableShape[]).map((sh) => (
                          <button
                            key={sh}
                            type="button"
                            onClick={() => updateSelectedNode({ shape: sh }, true)}
                            className={`py-1.5 rounded-xl border font-semibold ${
                              selectedEditNode.shape === sh
                                ? 'bg-[#FFD768] border-[#FFD768] text-[#1C1917]'
                                : 'bg-white dark:bg-[#201D1A] border-[#E6E0D4] dark:border-[#35302A]'
                            }`}
                          >
                            {sh === 'square' ? 'Cuadrada' : sh === 'rectangle' ? 'Rect.' : 'Redonda'}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="font-semibold block mb-1">
                          Ancho ({selectedEditNode.width}px)
                        </label>
                        <input
                          type="range"
                          min={30}
                          max={480}
                          value={selectedEditNode.width}
                          onChange={(e) =>
                            updateSelectedNode({ width: Number(e.target.value) })
                          }
                          className="w-full accent-[#FFD768]"
                        />
                      </div>
                      <div>
                        <label className="font-semibold block mb-1">
                          Alto ({selectedEditNode.height}px)
                        </label>
                        <input
                          type="range"
                          min={20}
                          max={360}
                          value={selectedEditNode.height}
                          onChange={(e) =>
                            updateSelectedNode({ height: Number(e.target.value) })
                          }
                          className="w-full accent-[#FFD768]"
                        />
                      </div>
                    </div>

                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="font-semibold">Rotación ({selectedEditNode.rotation}°)</label>
                        <button
                          type="button"
                          onClick={() =>
                            updateSelectedNode(
                              { rotation: (selectedEditNode.rotation + 45) % 360 },
                              true
                            )
                          }
                          className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#9A6B06]"
                        >
                          <RotateCw className="w-3 h-3" /> +45°
                        </button>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={360}
                        step={5}
                        value={selectedEditNode.rotation}
                        onChange={(e) =>
                          updateSelectedNode({ rotation: Number(e.target.value) })
                        }
                        className="w-full accent-[#FFD768]"
                      />
                    </div>

                    <div className="grid grid-cols-2 gap-2 pt-2">
                      <button
                        type="button"
                        onClick={duplicateSelected}
                        className="inline-flex items-center justify-center gap-1.5 py-2 rounded-xl bg-white dark:bg-[#201D1A] border border-[#E6E0D4] dark:border-[#35302A] font-semibold"
                      >
                        <Copy className="w-3.5 h-3.5" />
                        <span>Duplicar</span>
                      </button>
                      <button
                        type="button"
                        onClick={deleteSelectedNode}
                        className="inline-flex items-center justify-center gap-1.5 py-2 rounded-xl bg-[#FDECEC] text-[#991B1B] font-semibold"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Eliminar</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* Mobile & Tablet (< xl) Compact Inline Quick-Edit Dock right below Canvas when element is selected */}
        {editMode && selectedEditNode && (
          <div className="xl:hidden rounded-[20px] bg-[#FAF7F2] dark:bg-[#26221E] border border-[#FFD768] p-3.5 space-y-3 text-xs">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0 flex-1">
                <input
                  type="text"
                  value={selectedEditNode.name}
                  onChange={(e) => updateSelectedNode({ name: e.target.value.slice(0, 60) })}
                  className="min-w-0 flex-1 px-3 py-1.5 rounded-xl border border-[#E6E0D4] dark:border-[#35302A] bg-white dark:bg-[#161412] font-bold"
                />
                <select
                  value={selectedEditNode.zoneId}
                  onChange={(e) => {
                    const nextZoneId = e.target.value;
                    updateSelectedNode({ zoneId: nextZoneId }, true);
                    setActiveZoneId(nextZoneId);
                  }}
                  className="px-2.5 py-1.5 rounded-xl border border-[#E6E0D4] dark:border-[#35302A] bg-white dark:bg-[#161412] font-medium max-w-[120px]"
                >
                  {draftZones.map((z) => (
                    <option key={z.id} value={z.id}>
                      {z.name}
                    </option>
                  ))}
                </select>
              </div>
              <button
                type="button"
                onClick={() => setSelectedEditId(null)}
                aria-label="Deseleccionar"
                className="p-1.5 rounded-lg bg-white dark:bg-[#201D1A] border border-[#E6E0D4] dark:border-[#35302A] shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {selectedEditNode.kind === 'table' && (
                <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-white dark:bg-[#201D1A] border border-[#E6E0D4] dark:border-[#35302A]">
                  <Users className="w-3.5 h-3.5 text-[#78716C]" />
                  <button
                    type="button"
                    onClick={() =>
                      updateSelectedNode(
                        { capacity: Math.max(1, selectedEditNode.capacity - 1) },
                        true
                      )
                    }
                    className="w-6 h-6 rounded-lg bg-[#F3EFE7] dark:bg-[#292521] font-bold"
                  >
                    -
                  </button>
                  <span className="font-bold tabular-nums min-w-[18px] text-center">
                    {selectedEditNode.capacity}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      updateSelectedNode(
                        { capacity: Math.min(30, selectedEditNode.capacity + 1) },
                        true
                      )
                    }
                    className="w-6 h-6 rounded-lg bg-[#F3EFE7] dark:bg-[#292521] font-bold"
                  >
                    +
                  </button>
                </div>
              )}

              <div className="inline-flex rounded-xl bg-white dark:bg-[#201D1A] border border-[#E6E0D4] dark:border-[#35302A] p-0.5">
                {(['square', 'rectangle', 'circle'] as TableShape[]).map((sh) => (
                  <button
                    key={sh}
                    type="button"
                    onClick={() => updateSelectedNode({ shape: sh }, true)}
                    className={`px-2.5 py-1 rounded-lg font-semibold ${
                      selectedEditNode.shape === sh
                        ? 'bg-[#FFD768] text-[#1C1917]'
                        : 'text-[#6E675F] dark:text-[#A8A095]'
                    }`}
                  >
                    {sh === 'square' ? 'Cuad.' : sh === 'rectangle' ? 'Rect.' : 'Red.'}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() =>
                  updateSelectedNode({ rotation: (selectedEditNode.rotation + 45) % 360 }, true)
                }
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-white dark:bg-[#201D1A] border border-[#E6E0D4] dark:border-[#35302A] font-semibold"
              >
                <RotateCw className="w-3.5 h-3.5" />
                <span>+45°</span>
              </button>

              <button
                type="button"
                onClick={duplicateSelected}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-white dark:bg-[#201D1A] border border-[#E6E0D4] dark:border-[#35302A] font-semibold"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>Duplicar</span>
              </button>

              <button
                type="button"
                onClick={deleteSelectedNode}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-[#FDECEC] text-[#991B1B] font-semibold"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Eliminar</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Operation Mode Table Inspector (Bottom Sheet on Mobile, Centered Modal on Desktop) */}
      {inspectedTable && !editMode && (
        <div
          className="fixed inset-0 z-40 flex items-end sm:items-center justify-center bg-black/50 sm:p-4"
          onClick={() => setInspectedTableId(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-md max-h-[88vh] overflow-y-auto rounded-t-[28px] sm:rounded-[24px] bg-white dark:bg-[#201D1A] border border-[#EBE6DC] dark:border-[#35302A] shadow-2xl p-5 space-y-4"
          >
            <div className="sm:hidden flex justify-center -mt-2 mb-1">
              <div className="w-10 h-1 rounded-full bg-[#DFD8CB] dark:bg-[#3A342D]" />
            </div>

            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <h3 className="text-lg font-bold">{inspectedTable.name}</h3>
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${STATUS_META[inspectedTable.status].innerBg} ${STATUS_META[inspectedTable.status].text}`}
                  >
                    {STATUS_META[inspectedTable.status].label}
                  </span>
                </div>
                <p className="text-xs text-[#78716C] dark:text-[#A8A095] mt-0.5">
                  Capacidad: {inspectedTable.capacity} puestos
                  {inspectedTable.occupiedAt && inspectedTable.status !== 'available'
                    ? ` · Ocupada hace ${formatDuration(nowTick - inspectedTable.occupiedAt)}`
                    : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInspectedTableId(null)}
                className="p-1.5 rounded-lg hover:bg-[#F3EDE2] dark:hover:bg-[#2D2924] shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {inspectedOrder ? (
              <div className="rounded-2xl bg-[#F6F3EC] dark:bg-[#26221E] p-3.5 space-y-2">
                <div className="flex items-center justify-between text-xs font-bold">
                  <span>Cuenta #{inspectedOrder.orderNumber}</span>
                  <span className="tabular-nums text-sm">{formatCOP(inspectedOrder.total)}</span>
                </div>
                <div className="text-xs text-[#6E675F] dark:text-[#A8A095]">
                  {inspectedOrder.items.filter((i) => i.kitchenStatus !== 'cancelled').length} productos ·{' '}
                  Mesero: {inspectedOrder.waiterName}
                </div>
                {inspectedOrder.items.filter((i) => i.kitchenStatus !== 'cancelled').length > 0 && (
                  <div className="pt-2 border-t border-[#E6E0D4] dark:border-[#35302A] space-y-1 max-h-28 overflow-y-auto text-[11px]">
                    {inspectedOrder.items
                      .filter((i) => i.kitchenStatus !== 'cancelled')
                      .slice(0, 5)
                      .map((it) => (
                        <div key={it.itemId} className="flex items-center justify-between gap-2">
                          <span className="truncate">
                            <strong>{it.quantity}×</strong> {it.productName}
                          </span>
                          <span className="tabular-nums text-[#6E675F] shrink-0">
                            {formatCOP(
                              (it.unitPrice +
                                (it.variantPrice || 0) +
                                (it.addons?.reduce((sum, a) => sum + a.extraPrice, 0) ?? 0)) *
                                it.quantity,
                            )}
                          </span>
                        </div>
                      ))}
                  </div>
                )}
              </div>
            ) : (
              <div className="rounded-2xl bg-[#F6F3EC] dark:bg-[#26221E] p-3.5 flex items-center justify-between gap-2">
                <span className="text-xs font-semibold">Comensales al abrir mesa:</span>
                <div className="inline-flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setGuestPromptCount((c) => Math.max(1, c - 1))}
                    className="w-7 h-7 rounded-lg bg-white dark:bg-[#201D1A] border border-[#E6E0D4] dark:border-[#35302A] font-bold"
                  >
                    -
                  </button>
                  <span className="w-8 text-center text-sm font-bold tabular-nums">
                    {guestPromptCount}
                  </span>
                  <button
                    type="button"
                    onClick={() => setGuestPromptCount((c) => Math.min(25, c + 1))}
                    className="w-7 h-7 rounded-lg bg-white dark:bg-[#201D1A] border border-[#E6E0D4] dark:border-[#35302A] font-bold"
                  >
                    +
                  </button>
                </div>
              </div>
            )}

            {transferMode && (
              <div className="rounded-2xl border border-[#FFD768] bg-[#FFFBEB] dark:bg-[#2A2418] p-3 space-y-2">
                <div className="text-xs font-semibold">
                  {transferMode === 'transfer'
                    ? 'Selecciona mesa destino libre:'
                    : 'Selecciona mesa ocupada para unir cuenta:'}
                </div>
                <div className="flex flex-wrap gap-1.5 max-h-36 overflow-y-auto">
                  {tables
                    .filter(
                      (t) =>
                        t.kind === 'table' &&
                        t.id !== inspectedTable.id &&
                        (transferMode === 'transfer' ? !t.currentOrderId : Boolean(t.currentOrderId))
                    )
                    .map((target) => {
                      const zName = restaurant.zones.find((z) => z.id === target.zoneId)?.name;
                      return (
                        <button
                          key={target.id}
                          type="button"
                          onClick={async () => {
                            if (transferMode === 'transfer') {
                              await transferTableOrder(inspectedTable.id, target.id);
                            } else {
                              await mergeTableOrders(inspectedTable.id, target.id);
                            }
                            setInspectedTableId(null);
                          }}
                          className="px-3 py-1.5 rounded-xl bg-white dark:bg-[#201D1A] border border-[#E6E0D4] dark:border-[#35302A] text-xs font-semibold hover:border-[#FFD768]"
                        >
                          {target.name}
                          {zName && target.zoneId !== inspectedTable.zoneId ? ` · ${zName}` : ''}
                        </button>
                      );
                    })}
                </div>
              </div>
            )}

            <div className="grid grid-cols-2 gap-2.5">
              {inspectedTable.status !== 'out_of_service' && (
                <button
                  type="button"
                  onClick={async () => {
                    const ord = await openOrGetTableOrder(inspectedTable.id, guestPromptCount);
                    setInspectedTableId(null);
                    onOpenOrder(ord.id);
                  }}
                  className="col-span-2 inline-flex items-center justify-center gap-2 py-3 rounded-2xl bg-[#FFD768] hover:bg-[#F5C64A] text-[#1C1917] font-semibold text-sm"
                >
                  <ShoppingBag className="w-4 h-4" />
                  <span>{inspectedOrder ? 'Continuar pedido' : 'Abrir mesa y tomar pedido'}</span>
                </button>
              )}

              {inspectedOrder && (
                <>
                  <button
                    type="button"
                    onClick={async () => {
                      await requestTableBill(inspectedTable.id);
                      setInspectedTableId(null);
                    }}
                    className="inline-flex items-center justify-center gap-1.5 py-2.5 rounded-2xl bg-[#FFF4D6] text-[#8C5B00] text-xs font-semibold"
                  >
                    <BellRing className="w-3.5 h-3.5" />
                    <span>Pedir cuenta</span>
                  </button>

                  {(role === 'admin' || role === 'cajero') && (
                    <button
                      type="button"
                      onClick={() => {
                        setInspectedTableId(null);
                        onOpenCheckout(inspectedOrder.id);
                      }}
                      className="inline-flex items-center justify-center gap-1.5 py-2.5 rounded-2xl bg-[#1C1917] text-white text-xs font-semibold"
                    >
                      <CreditCard className="w-3.5 h-3.5" />
                      <span>Cobrar ahora</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => setTransferMode(transferMode === 'transfer' ? null : 'transfer')}
                    className="inline-flex items-center justify-center gap-1.5 py-2 rounded-2xl border border-[#E6E0D4] dark:border-[#35302A] text-xs font-medium"
                  >
                    <ArrowRightLeft className="w-3.5 h-3.5" />
                    <span>Trasladar mesa</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setTransferMode(transferMode === 'merge' ? null : 'merge')}
                    className="inline-flex items-center justify-center gap-1.5 py-2 rounded-2xl border border-[#E6E0D4] dark:border-[#35302A] text-xs font-medium"
                  >
                    <Merge className="w-3.5 h-3.5" />
                    <span>Unir mesas</span>
                  </button>
                </>
              )}

              {!inspectedOrder && (
                <>
                  <button
                    type="button"
                    onClick={async () => {
                      await updateTableStatus(
                        inspectedTable.id,
                        inspectedTable.status === 'reserved' ? 'available' : 'reserved'
                      );
                      setInspectedTableId(null);
                    }}
                    className="py-2 rounded-2xl bg-[#E7DEFA] text-[#312847] text-xs font-semibold"
                  >
                    {inspectedTable.status === 'reserved' ? 'Quitar reserva' : 'Marcar reservada'}
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await updateTableStatus(
                        inspectedTable.id,
                        inspectedTable.status === 'out_of_service' ? 'available' : 'out_of_service'
                      );
                      setInspectedTableId(null);
                    }}
                    className="py-2 rounded-2xl bg-[#EAE5DC] text-[#575049] text-xs font-semibold"
                  >
                    {inspectedTable.status === 'out_of_service' ? 'Habilitar mesa' : 'Fuera de servicio'}
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Space Manager Modal */}
      {spaceModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md max-h-[90vh] flex flex-col rounded-[24px] bg-white dark:bg-[#201D1A] border border-[#EBE6DC] dark:border-[#35302A] shadow-2xl p-5 space-y-4 overflow-hidden">
            <div className="flex items-start justify-between gap-2 shrink-0">
              <div className="min-w-0">
                <h3 className="text-lg font-bold">Espacios del restaurante</h3>
                <p className="text-xs text-[#78716C] dark:text-[#A8A095] mt-0.5">
                  Agrega, renombra o elimina zonas como Principal, Terraza, Barra o VIP.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setSpaceModalOpen(false);
                  setConfirmDeleteZoneId(null);
                  setZoneError('');
                }}
                className="p-1.5 rounded-lg hover:bg-[#F3EDE2] dark:hover:bg-[#2D2924] shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {zoneError && (
              <div className="rounded-xl bg-[#FDECEC] border border-[#FCA5A5] text-[#991B1B] px-3 py-2 text-xs font-medium shrink-0">
                {zoneError}
              </div>
            )}

            <form onSubmit={handleModalAddSpace} className="flex gap-2 shrink-0">
              <input
                type="text"
                required
                value={modalNewSpaceName}
                onChange={(e) => setModalNewSpaceName(e.target.value)}
                placeholder="Nuevo espacio (ej: Principal, Terraza)..."
                className="min-w-0 flex-1 px-3 py-2 rounded-xl border border-[#E6E0D4] dark:border-[#35302A] bg-[#FAF7F2] dark:bg-[#161412] text-xs"
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1 px-3.5 py-2 rounded-xl bg-[#FFD768] hover:bg-[#F5C64A] text-[#1C1917] text-xs font-semibold shrink-0 whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Añadir</span>
              </button>
            </form>

            <div className="space-y-2 flex-1 min-h-0 overflow-y-auto">
              {restaurant.zones.map((z) => {
                const count = tables.filter((t) => t.zoneId === z.id && t.kind === 'table').length;
                const isEditing = editingSpaceId === z.id;
                const isConfirmingDel = confirmDeleteZoneId === z.id;

                return (
                  <div
                    key={z.id}
                    className="rounded-2xl bg-[#F6F3EC] dark:bg-[#26221E] p-3 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      {isEditing ? (
                        <div className="flex items-center gap-1.5 flex-1 min-w-0">
                          <input
                            type="text"
                            value={editingSpaceName}
                            onChange={(e) => setEditingSpaceName(e.target.value)}
                            className="min-w-0 flex-1 px-2.5 py-1 rounded-lg border border-[#E6E0D4] dark:border-[#35302A] bg-white dark:bg-[#161412] text-xs font-medium"
                          />
                          <button
                            type="button"
                            onClick={() => handleModalRenameSpace(z.id)}
                            className="p-1.5 rounded-lg bg-[#FFD768] text-[#1C1917]"
                          >
                            <Check className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingSpaceId(null)}
                            className="p-1.5 rounded-lg bg-white dark:bg-[#201D1A]"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ) : (
                        <>
                          <div className="min-w-0">
                            <div className="text-sm font-bold truncate">{z.name}</div>
                            <div className="text-[11px] text-[#78716C] dark:text-[#A8A095]">
                              {count} {count === 1 ? 'mesa' : 'mesas'}
                            </div>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingSpaceId(z.id);
                                setEditingSpaceName(z.name);
                                setConfirmDeleteZoneId(null);
                              }}
                              aria-label={`Renombrar ${z.name}`}
                              className="p-1.5 rounded-lg bg-white dark:bg-[#201D1A] border border-[#E6E0D4] dark:border-[#35302A] text-[#575049] dark:text-[#BFB7AC]"
                            >
                              <Edit2 className="w-3.5 h-3.5" />
                            </button>
                            {restaurant.zones.length > 1 && (
                              <button
                                type="button"
                                onClick={() => {
                                  const err = canDeleteZone(z.id, restaurant.zones, tables);
                                  if (err) {
                                    setZoneError(err);
                                    return;
                                  }
                                  setZoneError('');
                                  setConfirmDeleteZoneId(isConfirmingDel ? null : z.id);
                                }}
                                aria-label={`Eliminar ${z.name}`}
                                className="p-1.5 rounded-lg bg-[#FDECEC] text-[#991B1B]"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </>
                      )}
                    </div>

                    {isConfirmingDel && (
                      <div className="pt-2 border-t border-[#E6E0D4] dark:border-[#35302A] flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="text-[#991B1B] font-medium">
                          ¿Eliminar espacio{count > 0 ? ` y sus ${count} mesas` : ''}?
                        </span>
                        <div className="flex gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteZoneId(null)}
                            className="px-2.5 py-1 rounded-lg bg-white dark:bg-[#201D1A] border border-[#E6E0D4] font-medium"
                          >
                            No
                          </button>
                          <button
                            type="button"
                            onClick={() => handleModalDeleteSpace(z.id)}
                            className="px-2.5 py-1 rounded-lg bg-[#991B1B] text-white font-semibold"
                          >
                            Eliminar
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
