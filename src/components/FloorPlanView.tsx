import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Clock,
  Copy,
  Expand,
  Grid3X3,
  LayoutGrid,
  List,
  Maximize2,
  Minimize2,
  Minus,
  Plus,
  RotateCw,
  Save,
  Search,
  Settings,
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
import { SpaceManagerModal } from './floorplan/SpaceManagerModal';
import { TableCanvasNode } from './floorplan/TableCanvasNode';
import { TableInspectorModal } from './floorplan/TableInspectorModal';
import {
  canDeleteFloorNode,
  canDeleteZone,
  clamp,
  clampPanToViewport,
  LOGICAL_HEIGHT,
  LOGICAL_WIDTH,
  STATUS_META,
} from './floorplan/floorPlanConstants';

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
  const draftTablesRef=useRef(draftTables);
  draftTablesRef.current=draftTables;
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
  const [deleteNodeError, setDeleteNodeError] = useState('');
  const [confirmDiscardEdit, setConfirmDiscardEdit] = useState(false);
  const [isUserPanAdjusted, setIsUserPanAdjusted] = useState(false);

  // Operation mode selected table modal / sheet
  const [inspectedTableId, setInspectedTableId] = useState<string | null>(null);
  const [guestPromptCount, setGuestPromptCount] = useState(2);
  const [transferMode, setTransferMode] = useState<'transfer' | 'merge' | null>(null);
  const [tableActionBusy, setTableActionBusy] = useState(false);
  const [tableActionError, setTableActionError] = useState('');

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

  const selectedDeleteBlockedReason = useMemo(
    () => (selectedEditNode ? canDeleteFloorNode(selectedEditNode) : ''),
    [selectedEditNode]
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
    setIsUserPanAdjusted(false);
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
    setIsUserPanAdjusted(false);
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
      setDeleteNodeError('');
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
    setDeleteNodeError('');
    setConfirmDiscardEdit(false);
    setConfirmDeleteZoneId(null);
    setEditMode(true);
  };

  const handleSaveLayout = async () => {
    await saveFloorPlan(draftTables, draftZones);
    setEditMode(false);
    setUndoStack([]);
    setSelectedEditId(null);
    setZoneError('');
    setDeleteNodeError('');
    setConfirmDiscardEdit(false);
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
        setIsUserPanAdjusted(true);
      }
      return;
    }

    const target = e.target as HTMLElement;
    const clickedBg = e.target === e.currentTarget || target.dataset.canvasBg === 'true';
    if (editMode && clickedBg) {
      setSelectedEditId(null);
      setDeleteNodeError('');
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

  const handleNodePointerDown = useCallback(
    (e: React.PointerEvent, node: TableNode) => {
      if (!editMode) {
        return;
      }
      e.stopPropagation();
      activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (activePointersRef.current.size >= 2) return;

      setSelectedEditId(node.id);
      setDeleteNodeError('');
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
    },
    [editMode]
  );

  const handleResizePointerDown = useCallback(
    (e: React.PointerEvent, node: TableNode) => {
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
    },
    [editMode]
  );

  const handlePointerMove = (e: React.PointerEvent) => {
    if (activePointersRef.current.has(e.pointerId)) {
      activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }

    if (activePointersRef.current.size === 2 && pinchStateRef.current) {
      const metrics = getPinchMetrics(activePointersRef.current);
      if (!metrics) return;
      const p = pinchStateRef.current;
      const nextZoom = clamp(Number((p.zoom0 * (metrics.dist / p.dist0)).toFixed(2)), 0.4, 1.8);
      const rawPan = {
        x: Math.round(metrics.mid.x - ((p.mid0.x - p.pan0.x) / p.zoom0) * nextZoom),
        y: Math.round(metrics.mid.y - ((p.mid0.y - p.pan0.y) / p.zoom0) * nextZoom),
      };
      const rect = viewportRef.current?.getBoundingClientRect();
      const clampedPan = rect
        ? clampPanToViewport(rawPan, nextZoom, rect.width, rect.height)
        : rawPan;
      setZoom(nextZoom);
      setPan(clampedPan);
      suppressNextTapRef.current = true;
      return;
    }

    const drag = dragStateRef.current;
    if (!drag) return;

    const dx = e.clientX - drag.startClientX;
    const dy = e.clientY - drag.startClientY;
    const moveThreshold = drag.type === 'pan' && !editMode ? 8 : 4;
    if (Math.hypot(dx, dy) > moveThreshold) {
      drag.didMove = true;
    }

    if (drag.type === 'pan') {
      if (drag.didMove) {
        userAdjustedViewportRef.current = true;
        setIsUserPanAdjusted(true);
        suppressNextTapRef.current = true;
        const rect = viewportRef.current?.getBoundingClientRect();
        const rawPan = { x: drag.origX + dx, y: drag.origY + dy };
        setPan(
          rect ? clampPanToViewport(rawPan, zoom, rect.width, rect.height) : rawPan
        );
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
      setDraftTables((prev) => {
          const index=prev.findIndex(t=>t.id===drag.nodeId);
          if(index<0)return prev;
          const t=prev[index];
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
          if(t.x===nextX&&t.y===nextY)return prev;
          const next=prev.slice();next[index]={...t,x: nextX, y: nextY};return next;
      });
      return;
    }

    if (drag.type === 'resize') {
      setDraftTables((prev) => {
          const index=prev.findIndex(t=>t.id===drag.nodeId);
          if(index<0)return prev;
          const t=prev[index];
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
          if(t.width===nextW&&t.height===nextH)return prev;
          const next=prev.slice();next[index]={...t,width: nextW, height: nextH};return next;
      });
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
    const blocked = canDeleteFloorNode(selectedEditNode);
    if (blocked) {
      setDeleteNodeError(blocked);
      return;
    }
    setDeleteNodeError('');
    pushUndoSnapshot(draftTables);
    setDraftTables((prev) => prev.filter((t) => t.id !== selectedEditNode.id));
    setSelectedEditId(null);
  };

  const openTableModal = useCallback((node: TableNode) => {
    setInspectedTableId(node.id);
    setGuestPromptCount(node.guestCount || node.capacity || 2);
    setTransferMode(null);
    setTableActionError('');
    setTableActionBusy(false);
  }, []);

  const handleCanvasNodeTap = useCallback(
    (node: TableNode) => {
      if (suppressNextTapRef.current) return;
      if (!editMode) {
        openTableModal(node);
      }
    },
    [editMode, openTableModal]
  );

  const handleRotateCanvasNode = useCallback(
    (node: TableNode) => {
      pushUndoSnapshot(draftTablesRef.current);
      setDraftTables((prev) =>
        prev.map((t) => (t.id === node.id ? { ...t, rotation: (t.rotation + 45) % 360 } : t))
      );
    },
    [pushUndoSnapshot]
  );

  const orderTotalsById = useMemo(() => {
    const map = new Map<string, number>();
    for (const o of orders) {
      map.set(o.id, o.total);
    }
    return map;
  }, [orders]);

  const ordersById=useMemo(()=>new Map(orders.map(o=>[o.id,o])),[orders]);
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
                    if (undoStack.length > 0) {
                      setConfirmDiscardEdit(true);
                      return;
                    }
                    setEditMode(false);
                    setUndoStack([]);
                    setSelectedEditId(null);
                    setDeleteNodeError('');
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
            <button type="button" onClick={() => setZoneError('')} aria-label="Cerrar aviso">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {editMode && deleteNodeError && (
          <div className="rounded-xl bg-[#FDECEC] border border-[#FCA5A5] text-[#991B1B] px-3.5 py-2 text-xs font-medium flex items-center justify-between gap-2">
            <span>{deleteNodeError}</span>
            <button type="button" onClick={() => setDeleteNodeError('')} aria-label="Cerrar aviso">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {editMode && confirmDiscardEdit && (
          <div className="rounded-xl bg-[#FFFBEB] dark:bg-[#2E2616] border border-[#FFD768] px-3.5 py-2.5 text-xs flex flex-wrap items-center justify-between gap-2">
            <span className="font-medium text-[#1C1917] dark:text-[#F4EFE6]">
              Tienes cambios sin guardar en el plano. ¿Deseas descartarlos?
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setConfirmDiscardEdit(false)}
                className="px-3 py-1 rounded-lg bg-white dark:bg-[#201D1A] border border-[#E6E0D4] dark:border-[#35302A] font-medium"
              >
                Seguir editando
              </button>
              <button
                type="button"
                onClick={() => {
                  setConfirmDiscardEdit(false);
                  setEditMode(false);
                  setUndoStack([]);
                  setSelectedEditId(null);
                  setDeleteNodeError('');
                }}
                className="px-3 py-1 rounded-lg bg-[#991B1B] text-white font-semibold"
              >
                Sí, descartar
              </button>
            </div>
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
                    setIsUserPanAdjusted(true);
                    const nextZ = Math.max(0.4, Number((zoom - 0.1).toFixed(2)));
                    setZoom(nextZ);
                    const rect = viewportRef.current?.getBoundingClientRect();
                    if (rect) {
                      setPan((p) => clampPanToViewport(p, nextZ, rect.width, rect.height));
                    }
                  }}
                  aria-label="Alejar"
                  className="w-9 h-9 rounded-xl bg-[#F3EFE7] dark:bg-[#292521] flex items-center justify-center text-[#1C1917] dark:text-[#F4EFE6]"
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
                    setIsUserPanAdjusted(true);
                    const nextZ = Math.min(1.8, Number((zoom + 0.1).toFixed(2)));
                    setZoom(nextZ);
                    const rect = viewportRef.current?.getBoundingClientRect();
                    if (rect) {
                      setPan((p) => clampPanToViewport(p, nextZ, rect.width, rect.height));
                    }
                  }}
                  aria-label="Acercar"
                  className="w-9 h-9 rounded-xl bg-[#F3EFE7] dark:bg-[#292521] flex items-center justify-center text-[#1C1917] dark:text-[#F4EFE6]"
                >
                  <Plus className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={handleFitView}
                  aria-label="Ajustar vista"
                  title="Centrar y ajustar todas las mesas"
                  className="w-9 h-9 rounded-xl bg-[#F3EFE7] dark:bg-[#292521] flex items-center justify-center text-[#575049] dark:text-[#BFB7AC]"
                >
                  <Maximize2 className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setExpandedCanvas(!expandedCanvas)}
                  aria-label={expandedCanvas ? 'Reducir alto del plano' : 'Ampliar alto del plano'}
                  title={expandedCanvas ? 'Tamaño normal' : 'Ampliar espacio de trabajo'}
                  className={`w-9 h-9 rounded-xl flex items-center justify-center ${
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
              <div className="sm:col-span-2 lg:col-span-3 rounded-2xl bg-[#FAF7F2] dark:bg-[#26221E] border border-dashed border-[#DFD8CB] dark:border-[#35302A] p-8 text-center space-y-2.5">
                <p className="text-xs text-[#6E675F] dark:text-[#A8A095]">
                  No hay mesas que coincidan con el filtro en este espacio.
                </p>
                {(statusFilter !== 'all' || searchQuery) && (
                  <button
                    type="button"
                    onClick={() => {
                      setStatusFilter('all');
                      setSearchQuery('');
                    }}
                    className="px-3.5 py-1.5 rounded-xl bg-[#FFD768] text-[#1C1917] text-xs font-semibold"
                  >
                    Ver todas las mesas
                  </button>
                )}
              </div>
            ) : (
              filteredZoneTablesList.map((node) => {
                const meta = STATUS_META[node.status];
                const linkedOrder = node.currentOrderId
                  ? ordersById.get(node.currentOrderId)
                  : undefined;
                const elapsed = node.occupiedAt ? formatDuration(nowTick - node.occupiedAt) : null;
                return (
                  <button
                    key={node.id}
                    type="button"
                    onClick={() => openTableModal(node)}
                    className="min-h-[72px] rounded-2xl bg-[#FAF7F2] dark:bg-[#26221E] border border-[#E6E0D4] dark:border-[#35302A] hover:border-[#FFD768] p-3.5 flex items-center justify-between gap-3 text-left transition-colors"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div
                        className={`w-11 h-11 rounded-2xl flex items-center justify-center font-bold text-sm shrink-0 ${meta.innerBg} ${meta.text}`}
                      >
                        {node.number || node.name.slice(0, 3)}
                      </div>
                      <div className="min-w-0">
                        <div className="font-bold text-sm truncate">{node.name}</div>
                        <div className="text-[11px] text-[#6E675F] dark:text-[#A8A095] flex items-center gap-1.5 flex-wrap">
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
                  setIsUserPanAdjusted(true);
                  const delta = e.deltaY < 0 ? 0.08 : -0.08;
                  const nextZ = clamp(Number((zoom + delta).toFixed(2)), 0.4, 1.8);
                  setZoom(nextZ);
                  const rect = viewportRef.current?.getBoundingClientRect();
                  if (rect) {
                    setPan((p) => clampPanToViewport(p, nextZ, rect.width, rect.height));
                  }
                }
              }}
              className={`flex-1 rounded-[20px] border border-[#EAE5DA] dark:border-[#35302A] bg-[#F5F2EB] dark:bg-[#191614] overflow-hidden touch-none select-none relative cursor-grab active:cursor-grabbing transition-[height] duration-200 ${
                expandedCanvas
                  ? 'h-[66vh] min-h-[460px]'
                  : 'h-[430px] sm:h-[520px] lg:h-[560px]'
              }`}
              data-canvas-bg="true"
            >
              {/* Floating Quick-Center & Empty Filter Controls */}
              {isUserPanAdjusted && (
                <button
                  type="button"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={handleFitView}
                  className="absolute top-2.5 right-3 z-20 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/95 dark:bg-[#201D1A]/95 border border-[#E6E0D4] dark:border-[#35302A] shadow-sm text-xs font-semibold text-[#1C1917] dark:text-[#F4EFE6] hover:border-[#FFD768]"
                >
                  <Maximize2 className="w-3.5 h-3.5 text-[#B78103]" />
                  <span>Centrar vista</span>
                </button>
              )}

              {!editMode &&
                filteredZoneTablesList.length === 0 &&
                (statusFilter !== 'all' || Boolean(searchLower)) && (
                  <div className="absolute top-2.5 left-3 z-20 inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-white/95 dark:bg-[#201D1A]/95 border border-[#FFD768] shadow-sm text-xs">
                    <span className="font-medium text-[#1C1917] dark:text-[#F4EFE6]">
                      Sin mesas para ese filtro
                    </span>
                    <button
                      type="button"
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={() => {
                        setStatusFilter('all');
                        setSearchQuery('');
                      }}
                      className="font-bold text-[#92400E] dark:text-[#FFD768] underline"
                    >
                      Mostrar todas
                    </button>
                  </div>
                )}

              {/* Subtle Gesture Helper Chip */}
              <div className="absolute bottom-2.5 left-3 z-10 pointer-events-none hidden sm:flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/80 dark:bg-[#201D1A]/80 border border-[#E6E0D4] dark:border-[#35302A] text-[10px] font-medium text-[#6E675F] dark:text-[#A8A095]">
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
                  const linkedOrderTotal =
                    node.currentOrderId && orderTotalsById.has(node.currentOrderId)
                      ? orderTotalsById.get(node.currentOrderId) ?? null
                      : null;

                  const matchesFilter =
                    editMode ||
                    ((statusFilter === 'all' || node.status === statusFilter) &&
                      (!searchLower ||
                        node.name.toLowerCase().includes(searchLower) ||
                        (node.number || '').toLowerCase().includes(searchLower)));

                  const elapsedLabel =
                    node.kind === 'table' &&
                    node.occupiedAt &&
                    node.status !== 'available' &&
                    linkedOrderTotal === null &&
                    !editMode
                      ? formatDuration(nowTick - node.occupiedAt)
                      : null;

                  return (
                    <TableCanvasNode
                      key={node.id}
                      node={node}
                      editMode={editMode}
                      isSelected={isSelected}
                      matchesFilter={matchesFilter}
                      linkedOrderTotal={linkedOrderTotal}
                      elapsedLabel={elapsedLabel}
                      onPointerDown={handleNodePointerDown}
                      onResizePointerDown={handleResizePointerDown}
                      onRotateClick={handleRotateCanvasNode}
                      onTapTable={handleCanvasNodeTap}
                    />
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
                        disabled={Boolean(selectedDeleteBlockedReason)}
                        title={selectedDeleteBlockedReason || 'Eliminar elemento'}
                        className="inline-flex items-center justify-center gap-1.5 py-2 rounded-xl bg-[#FDECEC] text-[#991B1B] font-semibold disabled:opacity-45 disabled:cursor-not-allowed"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Eliminar</span>
                      </button>
                    </div>
                    {selectedDeleteBlockedReason && (
                      <p className="text-[11px] text-[#991B1B] dark:text-red-300 leading-snug">
                        {selectedDeleteBlockedReason}
                      </p>
                    )}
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
                disabled={Boolean(selectedDeleteBlockedReason)}
                title={selectedDeleteBlockedReason || 'Eliminar elemento'}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-[#FDECEC] text-[#991B1B] font-semibold disabled:opacity-45 disabled:cursor-not-allowed"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Eliminar</span>
              </button>
            </div>
            {selectedDeleteBlockedReason && (
              <p className="text-[11px] text-[#991B1B] dark:text-red-300 leading-snug">
                {selectedDeleteBlockedReason}
              </p>
            )}
          </div>
        )}
      </div>

      <TableInspectorModal
        inspectedTable={!editMode ? inspectedTable : null}
        inspectedOrder={inspectedOrder}
        tables={tables}
        zones={restaurant.zones}
        role={role}
        nowTick={nowTick}
        guestPromptCount={guestPromptCount}
        transferMode={transferMode}
        tableActionBusy={tableActionBusy}
        tableActionError={tableActionError}
        onClose={() => setInspectedTableId(null)}
        onChangeGuestCount={(delta) =>
          setGuestPromptCount((c) => clamp(c + delta, 1, 25))
        }
        onSetTransferMode={setTransferMode}
        onTransferOrMerge={async (targetId) => {
          if (!inspectedTable || tableActionBusy) return;
          setTableActionError('');
          setTableActionBusy(true);
          try {
            if (transferMode === 'transfer') {
              await transferTableOrder(inspectedTable.id, targetId);
            } else {
              await mergeTableOrders(inspectedTable.id, targetId);
            }
            setInspectedTableId(null);
          } catch (err) {
            setTableActionError(
              err instanceof Error ? err.message : 'No se pudo completar la operación.'
            );
          } finally {
            setTableActionBusy(false);
          }
        }}
        onOpenOrderAction={async () => {
          if (!inspectedTable || tableActionBusy) return;
          setTableActionError('');
          setTableActionBusy(true);
          try {
            const ord = await openOrGetTableOrder(inspectedTable.id, guestPromptCount);
            setInspectedTableId(null);
            onOpenOrder(ord.id);
          } catch (err) {
            setTableActionError(
              err instanceof Error ? err.message : 'No se pudo abrir la mesa.'
            );
          } finally {
            setTableActionBusy(false);
          }
        }}
        onRequestBillAction={async () => {
          if (!inspectedTable || tableActionBusy) return;
          setTableActionError('');
          setTableActionBusy(true);
          try {
            await requestTableBill(inspectedTable.id);
            setInspectedTableId(null);
          } catch (err) {
            setTableActionError(
              err instanceof Error ? err.message : 'No se pudo solicitar la cuenta.'
            );
          } finally {
            setTableActionBusy(false);
          }
        }}
        onOpenCheckoutAction={(orderId) => {
          setInspectedTableId(null);
          onOpenCheckout(orderId);
        }}
        onUpdateStatusAction={async (nextStatus) => {
          if (!inspectedTable || tableActionBusy) return;
          setTableActionBusy(true);
          try {
            await updateTableStatus(inspectedTable.id, nextStatus);
            setInspectedTableId(null);
          } catch (err) {
            setTableActionError(
              err instanceof Error ? err.message : 'No se pudo actualizar la mesa.'
            );
          } finally {
            setTableActionBusy(false);
          }
        }}
      />

      <SpaceManagerModal
        open={spaceModalOpen}
        zones={restaurant.zones}
        tables={tables}
        zoneError={zoneError}
        modalNewSpaceName={modalNewSpaceName}
        editingSpaceId={editingSpaceId}
        editingSpaceName={editingSpaceName}
        confirmDeleteZoneId={confirmDeleteZoneId}
        onClose={() => {
          setSpaceModalOpen(false);
          setConfirmDeleteZoneId(null);
          setZoneError('');
        }}
        onNewSpaceNameChange={setModalNewSpaceName}
        onEditingSpaceNameChange={setEditingSpaceName}
        onSetEditingSpace={(id, name) => {
          setEditingSpaceId(id);
          if (name !== undefined) setEditingSpaceName(name);
        }}
        onSetConfirmDeleteZoneId={setConfirmDeleteZoneId}
        onSetZoneError={setZoneError}
        onAddSpace={handleModalAddSpace}
        onRenameSpace={handleModalRenameSpace}
        onDeleteSpace={handleModalDeleteSpace}
      />
    </div>
  );
};
