import React from 'react';
import { Clock, RotateCw } from 'lucide-react';
import type { TableNode } from '../../types/models';
import { formatCOP } from '../../utils/currency';
import { STATUS_META } from './floorPlanConstants';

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

interface TableCanvasNodeProps {
  node: TableNode;
  editMode: boolean;
  isSelected: boolean;
  matchesFilter: boolean;
  linkedOrderTotal: number | null;
  elapsedLabel: string | null;
  onPointerDown: (e: React.PointerEvent, node: TableNode) => void;
  onResizePointerDown: (e: React.PointerEvent, node: TableNode) => void;
  onRotateClick: (node: TableNode) => void;
  onTapTable: (node: TableNode) => void;
}

export const TableCanvasNode = React.memo<TableCanvasNodeProps>(
  ({
    node,
    editMode,
    isSelected,
    matchesFilter,
    linkedOrderTotal,
    elapsedLabel,
    onPointerDown,
    onResizePointerDown,
    onRotateClick,
    onTapTable,
  }) => {
    if (node.kind !== 'table') {
      return (
        <div
          onPointerDown={(e) => onPointerDown(e, node)}
          style={{
            left: node.x,
            top: node.y,
            width: node.width,
            height: node.height,
            transform: `rotate(${node.rotation}deg)`,
          }}
          className={`absolute flex items-center justify-center text-[11px] font-semibold select-none will-change-transform ${
            node.shape === 'circle' ? 'rounded-full' : 'rounded-2xl'
          } ${
            node.kind === 'wall'
              ? 'bg-[#D8D1C5] dark:bg-[#3A342D] text-[#443E37] dark:text-[#CEC7BC]'
              : node.kind === 'bar'
              ? 'bg-[#E9DEC9] dark:bg-[#352C21] border border-[#C9B79C] dark:border-[#524534] text-[#4E3C23] dark:text-amber-200'
              : 'bg-[#E7E0D5] dark:bg-[#2E2924] text-[#575049] dark:text-[#BDB5AA]'
          } ${isSelected ? 'ring-2 ring-[#FFD768] shadow-lg z-20' : ''} ${
            editMode ? 'cursor-move' : ''
          }`}
        >
          {editMode && (
            <span
              aria-hidden="true"
              className="absolute -inset-2.5 rounded-2xl pointer-events-auto"
            />
          )}
          <span className="relative truncate px-2 pointer-events-none">{node.name}</span>

          {isSelected && (
            <button
              type="button"
              onPointerDown={(e) => onResizePointerDown(e, node)}
              aria-label="Redimensionar elemento"
              title="Arrastra para cambiar tamaño"
              className="absolute -bottom-4 -right-4 w-9 h-9 flex items-center justify-center cursor-nwse-resize touch-none"
            >
              <span className="w-5 h-5 rounded-full bg-[#FFD768] border-2 border-white dark:border-[#201D1A] shadow-md pointer-events-none" />
            </button>
          )}
        </div>
      );
    }

    const meta = STATUS_META[node.status];
    const isHighlighted = node.status !== 'available' && node.status !== 'out_of_service';
    const isCompactHeight = node.height < 94;

    return (
      <div
        role={!editMode ? 'button' : undefined}
        tabIndex={!editMode ? 0 : undefined}
        aria-label={
          !editMode
            ? `${node.name}, ${meta.label}, ${node.capacity} puestos${
                linkedOrderTotal !== null ? `, cuenta ${formatCOP(linkedOrderTotal)}` : ''
              }`
            : undefined
        }
        onKeyDown={
          !editMode
            ? (e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onTapTable(node);
                }
              }
            : undefined
        }
        onPointerDown={(e) => onPointerDown(e, node)}
        onClick={() => onTapTable(node)}
        style={{
          left: node.x,
          top: node.y,
          width: node.width,
          height: node.height,
          transform: `rotate(${node.rotation}deg)`,
        }}
        className={`absolute select-none transition-opacity will-change-transform ${
          editMode ? 'cursor-move' : 'cursor-pointer hover:scale-[1.02]'
        } ${isSelected ? 'z-20' : ''} ${matchesFilter ? 'opacity-100' : 'opacity-25'}`}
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
            className={`w-full h-full px-2 py-1 flex flex-col items-center justify-center text-center overflow-hidden ${
              node.shape === 'circle' ? 'rounded-full' : 'rounded-[17px]'
            } ${meta.innerBg} ${meta.text}`}
          >
            <div className="font-bold text-sm leading-tight truncate max-w-full">{node.name}</div>
            <div className="text-[11px] font-medium opacity-90 mt-0.5 tabular-nums truncate max-w-full">
              {node.guestCount && node.status !== 'available'
                ? `${node.guestCount}/${node.capacity} puestos`
                : `${node.capacity} puestos`}
            </div>
            {linkedOrderTotal !== null && !editMode && (
              <div className="mt-0.5 text-xs font-extrabold tabular-nums truncate max-w-full">
                {formatCOP(linkedOrderTotal)}
              </div>
            )}
            {elapsedLabel && node.status !== 'available' && !editMode && (!isCompactHeight || linkedOrderTotal === null) && (
              <div className="mt-0.5 text-[10px] font-semibold opacity-85 inline-flex items-center gap-0.5 tabular-nums">
                <Clock className="w-2.5 h-2.5 shrink-0" />
                <span>{elapsedLabel}</span>
              </div>
            )}
          </div>
        </div>

        {isSelected && (
          <>
            <button
              type="button"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                onRotateClick(node);
              }}
              aria-label="Rotar 45 grados"
              title="Rotar +45°"
              className="absolute -top-4 -right-4 w-9 h-9 flex items-center justify-center touch-none"
            >
              <span className="w-7 h-7 rounded-full bg-white dark:bg-[#201D1A] border border-[#E6E0D4] shadow-md flex items-center justify-center text-[#1C1917] dark:text-[#F4EFE6]">
                <RotateCw className="w-3.5 h-3.5" />
              </span>
            </button>
            <button
              type="button"
              onPointerDown={(e) => onResizePointerDown(e, node)}
              aria-label="Redimensionar mesa"
              title="Arrastra para cambiar tamaño"
              className="absolute -bottom-4 -right-4 w-9 h-9 flex items-center justify-center cursor-nwse-resize touch-none"
            >
              <span className="w-6 h-6 rounded-full bg-[#FFD768] border-2 border-white dark:border-[#201D1A] shadow-md pointer-events-none" />
            </button>
          </>
        )}
      </div>
    );
  }
);

