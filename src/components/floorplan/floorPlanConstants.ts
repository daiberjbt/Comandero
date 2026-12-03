import type { TableNode, TableStatus, ZoneDefinition } from '../../types/models';

export const STATUS_META: Record<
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

export const LOGICAL_WIDTH = 1040;
export const LOGICAL_HEIGHT = 640;

export function clamp(val: number, min: number, max: number) {
  return Math.max(min, Math.min(max, val));
}

export function canDeleteZone(
  zoneId: string,
  zoneList: ZoneDefinition[],
  tableList: TableNode[]
): string {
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
}

export function canDeleteFloorNode(node: TableNode): string {
  if (node.kind !== 'table') return '';
  if (
    node.currentOrderId ||
    !['available', 'out_of_service', 'reserved'].includes(node.status)
  ) {
    return `No puedes eliminar "${node.name}" porque tiene un pedido activo o está ocupada.`;
  }
  return '';
}

export function clampPanToViewport(
  pan: { x: number; y: number },
  zoom: number,
  viewportWidth: number,
  viewportHeight: number
): { x: number; y: number } {
  if (viewportWidth <= 0 || viewportHeight <= 0) return pan;
  const visibleMargin = 140;
  const scaledW = LOGICAL_WIDTH * zoom;
  const scaledH = LOGICAL_HEIGHT * zoom;
  const minX = visibleMargin - scaledW;
  const maxX = viewportWidth - visibleMargin;
  const minY = visibleMargin - scaledH;
  const maxY = viewportHeight - visibleMargin;
  return {
    x: Math.round(clamp(pan.x, Math.min(minX, maxX), Math.max(minX, maxX))),
    y: Math.round(clamp(pan.y, Math.min(minY, maxY), Math.max(minY, maxY))),
  };
}

