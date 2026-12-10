import {promotionalPaymentTotals} from '../utils/menuOffers';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BellRing,
  ChefHat,
  ChevronUp,
  Clock,
  CreditCard,
  Minus,
  Plus,
  Search,
  Send,
  Split,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import { useComandero } from '../context/ComanderoContext';
import type { MenuProduct, OrderItem, OrderRecord, ProductOption } from '../types/models';
import {
  calcItemLineTotal,
  calculateOrderTotals,
  formatCOP,
  generateLocalId,
  roundCOP,
} from '../utils/currency';
import { OrderOfferPreview } from './order/OrderOfferPreview';
import { CancelOrderItemModal, OrderCustomizationModal } from './order/OrderCustomizationModal';

const OrderProductCard = React.memo<{
  prod: MenuProduct;
  onTap: (product: MenuProduct) => void;
}>(({ prod, onTap }) => (
  <button
    onClick={() => onTap(prod)}
    className="text-left rounded-2xl bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] hover:border-[#F5B82E] p-3 flex flex-col justify-between gap-2 transition-all active:scale-[0.98]"
  >
    <div>
      <div className="flex items-start justify-between gap-1">
        <span className="text-sm font-semibold leading-snug line-clamp-2">{prod.name}</span>
        {prod.favorite && <Star className="w-3.5 h-3.5 text-[#F5B82E] fill-[#F5B82E] shrink-0" />}
      </div>
      {prod.description && (
        <p className="text-[11px] text-[#6E675F] dark:text-[#A8A095] line-clamp-2 mt-1">
          {prod.description}
        </p>
      )}
    </div>
    <div className="flex items-center justify-between pt-1">
      <span className="text-sm font-bold tabular-nums text-[#1E1B18] dark:text-[#F5B82E]">
        {formatCOP(prod.price)}
      </span>
      {(prod.variants.length > 0 || prod.addons.length > 0) && (
        <span className="text-[10px] text-[#6E675F] dark:text-[#A8A095]">Opciones</span>
      )}
    </div>
  </button>
));

interface OrderPanelModalProps {
  orderId: string | null;
  onClose: () => void;
  onOpenCheckout: (orderId: string) => void;
}

export const OrderPanelModal: React.FC<OrderPanelModalProps> = ({
  orderId,
  onClose,
  onOpenCheckout,
}) => {
  const {
    restaurant,
    products,
    orders,
    role,
    isCloudLinked,
    pendingEntityIds,
    updateOrderDraft,
    sendOrderToKitchen,
    cancelOrderItem,
    cancelDraftOrder,
    requestTableBill,
    splitOrderByItems,
  } = useComandero();

  const order: OrderRecord | undefined = orders.find((o) => o.id === orderId);

  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [onlyFavorites, setOnlyFavorites] = useState(false);

  // Customization modal state when adding/editing product options
  const [customizingProduct, setCustomizingProduct] = useState<MenuProduct | null>(null);
  const [pickedVariant, setPickedVariant] = useState<ProductOption | null>(null);
  const [pickedAddons, setPickedAddons] = useState<ProductOption[]>([]);
  const [customNote, setCustomNote] = useState('');

  // Cancel sent item prompt
  const [cancellingItem, setCancellingItem] = useState<OrderItem | null>(null);
  const [cancelReason, setCancelReason] = useState('');

  // Split by items mode
  const [splitMode, setSplitMode] = useState(false);
  const [splitSelection, setSplitSelection] = useState<string[]>([]);

  // Discount editor
  const [discountInput, setDiscountInput] = useState('');
  const [showDiscountBox, setShowDiscountBox] = useState(false);

  // Concurrency / error feedback
  const [submittingAction, setSubmittingAction] = useState(false);
  const [actionError, setActionError] = useState('');

  // Mobile swipeable bottom-sheet state for order summary
  const [mobileSheetExpanded, setMobileSheetExpanded] = useState(false);
  const [sheetDragY, setSheetDragY] = useState(0);
  const [isDraggingSheet, setIsDraggingSheet] = useState(false);
  const sheetDragStartY = useRef<number | null>(null);

  useEffect(() => {
    setMobileSheetExpanded(false);
    setSheetDragY(0);
    setIsDraggingSheet(false);
    setActionError('');
    setSubmittingAction(false);
    setSplitMode(false);
    setSplitSelection([]);
  }, [orderId]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || submittingAction) return;
      if (customizingProduct) {
        setCustomizingProduct(null);
        return;
      }
      if (cancellingItem) {
        setCancellingItem(null);
        return;
      }
      if (orderId) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [orderId, customizingProduct, cancellingItem, submittingAction, onClose]);

  const filteredProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = products.filter((p) => {
      if (!p.available) return false;
      if (onlyFavorites && !p.favorite) return false;
      if (selectedCategory !== 'all' && p.categoryId !== selectedCategory) return false;
      if (q && !p.name.toLowerCase().includes(q) && !(p.description || '').toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
    if (selectedCategory === 'all' && !q && !onlyFavorites) {
      return [...list].sort((a, b) => (b.favorite ? 1 : 0) - (a.favorite ? 1 : 0));
    }
    return list;
  }, [products, searchQuery, selectedCategory, onlyFavorites]);

  if (!orderId || !order) return null;

  const draftItems = order.items.filter((i) => i.kitchenStatus === 'draft');
  const sentItems = order.items.filter((i) => i.kitchenStatus !== 'draft');
  const canEditOrder = role === 'admin' || role === 'mesero' || role === 'cajero';

  const handleProductTap = async (product: MenuProduct) => {
    if (!canEditOrder) return;
    if (product.variants.length > 0 || product.addons.length > 0) {
      setCustomizingProduct(product);
      setPickedVariant(product.variants[0] || null);
      setPickedAddons([]);
      setCustomNote('');
      return;
    }
    await addProductItem(product, null, [], '');
  };

  const addProductItem = async (
    product: MenuProduct,
    variant: ProductOption | null,
    addons: ProductOption[],
    note: string
  ) => {
    // Coalesce identical draft item
    const cleanNote = note.trim();
    const addonKey = addons.map((a) => a.id).sort().join(',');
    const existingIdx = order.items.findIndex(
      (i) =>
        i.kitchenStatus === 'draft' &&
        i.productId === product.id &&
        (i.variantName || '') === (variant?.name || '') &&
        (i.notes || '') === cleanNote &&
        i.addons.map((a) => a.id).sort().join(',') === addonKey
    );

    let nextItems: OrderItem[];
    if (existingIdx >= 0) {
      nextItems = order.items.map((item, idx) =>
        idx === existingIdx ? { ...item, quantity: item.quantity + 1 } : item
      );
    } else {
      const newItem: OrderItem = {
        itemId: generateLocalId('itm'),
        productId: product.id,
        productName: product.name,
        unitPrice: roundCOP(product.price),
        quantity: 1,
        variantName: variant?.name,
        variantPrice: variant ? roundCOP(variant.extraPrice) : 0,
        addons,
        notes: cleanNote || undefined,
        batchNumber: 0,
        kitchenStatus: 'draft',
      };
      nextItems = [...order.items, newItem];
    }
    setActionError('');
    try {
      await updateOrderDraft(order.id, nextItems);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'No se pudo agregar el producto.');
    }
  };

  const changeDraftQuantity = async (itemId: string, delta: number) => {
    const nextItems = order.items
      .map((item) => {
        if (item.itemId !== itemId || item.kitchenStatus !== 'draft') return item;
        const nextQty = item.quantity + delta;
        return nextQty <= 0 ? null : { ...item, quantity: nextQty };
      })
      .filter((x): x is OrderItem => x !== null);
    setActionError('');
    try {
      await updateOrderDraft(order.id, nextItems);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'No se pudo actualizar la cantidad.');
    }
  };

  const updateDraftNote = async (itemId: string, note: string) => {
    const nextItems = order.items.map((item) =>
      item.itemId === itemId ? { ...item, notes: note.slice(0, 120) } : item
    );
    await updateOrderDraft(order.id, nextItems);
  };

  const handleApplyDiscount = async () => {
    if (submittingAction) return;
    setActionError('');
    setSubmittingAction(true);
    try {
      const val = Math.max(0, roundCOP(Number(discountInput || 0)));
      await updateOrderDraft(order.id, order.items, val);
      setShowDiscountBox(false);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'No se pudo aplicar el descuento.');
    } finally {
      setSubmittingAction(false);
    }
  };

  const handleSendToKitchen = async () => {
    if (submittingAction || draftItems.length === 0) return;
    setActionError('');
    setSubmittingAction(true);
    try {
      await sendOrderToKitchen(order.id);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'No se pudo enviar a cocina.');
    } finally {
      setSubmittingAction(false);
    }
  };

  const handleCancelDraft = async () => {
    if (submittingAction) return;
    if (order.items.some(i => i.kitchenStatus === 'draft') && !window.confirm('¿Cancelar este pedido y liberar la mesa?')) return;
    setSubmittingAction(true); setActionError('');
    try { await cancelDraftOrder(order.id); onClose(); } catch (err) { setActionError(err instanceof Error ? err.message : 'No se pudo cancelar el pedido.'); } finally { setSubmittingAction(false); }
  };

  const handleRequestBill = async () => {
    if (submittingAction || !order.tableId) return;
    setActionError('');
    setSubmittingAction(true);
    try {
      await requestTableBill(order.tableId);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'No se pudo solicitar la cuenta.');
    } finally {
      setSubmittingAction(false);
    }
  };

  const handleConfirmSplit = async () => {
    if (submittingAction || splitSelection.length === 0) return;
    setActionError('');
    setSubmittingAction(true);
    try {
      const newOrder = await splitOrderByItems(order.id, splitSelection);
      setSplitMode(false);
      setSplitSelection([]);
      if (newOrder) {
        onOpenCheckout(newOrder.id);
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'No se pudo separar la cuenta.');
    } finally {
      setSubmittingAction(false);
    }
  };

  const liveTotals = order.appliedMenuOffer?promotionalPaymentTotals(order,order.tip):calculateOrderTotals({
    items: order.items,
    discount: order.discount,
    taxRate: restaurant.taxRate,
    incRate: restaurant.incRate,
    tipAmount: order.tip,
  });

  const activeItemsCount = order.items
    .filter((i) => i.kitchenStatus !== 'cancelled')
    .reduce((sum, i) => sum + i.quantity, 0);

  const handleSheetPointerDown = (e: React.PointerEvent) => {
    sheetDragStartY.current = e.clientY;
    setIsDraggingSheet(true);
    setSheetDragY(0);
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };

  const handleSheetPointerMove = (e: React.PointerEvent) => {
    if (sheetDragStartY.current === null) return;
    const rawDelta = e.clientY - sheetDragStartY.current;
    // Allow dragging upward when collapsed (negative), downward when expanded (positive)
    const clamped = mobileSheetExpanded
      ? Math.max(-24, Math.min(360, rawDelta))
      : Math.min(24, Math.max(-360, rawDelta));
    setSheetDragY(clamped);
  };

  const handleSheetPointerEnd = () => {
    if (sheetDragStartY.current === null) return;
    const delta = sheetDragY;
    sheetDragStartY.current = null;
    setIsDraggingSheet(false);
    setSheetDragY(0);

    if (Math.abs(delta) < 8) {
      setMobileSheetExpanded((prev) => !prev);
      return;
    }
    if (!mobileSheetExpanded && delta < -36) {
      setMobileSheetExpanded(true);
    } else if (mobileSheetExpanded && delta > 44) {
      setMobileSheetExpanded(false);
    }
  };

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/50 sm:p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="order-panel-title"
        className="w-full h-full sm:h-[92vh] sm:max-w-6xl sm:rounded-2xl bg-[#FAF7F2] dark:bg-[#161412] border border-[#E7DFD1] dark:border-[#35302A] shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Top Header */}
        <div className="px-4 sm:px-6 py-3.5 bg-white dark:bg-[#201D1A] border-b border-[#E7DFD1] dark:border-[#35302A] flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 id="order-panel-title" className="text-base sm:text-lg font-bold truncate">
                {order.tableName || `Pedido #${order.orderNumber}`}
              </h2>
              <span className="px-2 py-0.5 rounded-lg bg-[#FEF3C7] dark:bg-amber-950/50 text-[#92400E] dark:text-amber-300 text-xs font-semibold tabular-nums">
                #{order.orderNumber}
              </span>
              {isCloudLinked && pendingEntityIds.has(order.id) && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-[#FEF3C7] dark:bg-amber-950/50 text-[#92400E] dark:text-amber-300 text-[10px] font-semibold">
                  <Clock className="w-3 h-3 shrink-0" />
                  <span>Por subir a la nube</span>
                </span>
              )}
            </div>
            <p className="text-xs text-[#6E675F] dark:text-[#A8A095]">
              Mesero: {order.waiterName}
              {order.guestCount ? ` · ${order.guestCount} personas` : ''}
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {order.tableId && (
              <button
                disabled={submittingAction}
                onClick={handleRequestBill}
                className="hidden sm:inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#FDECEC] dark:bg-rose-950/40 text-[#991B1B] dark:text-rose-300 text-xs font-medium hover:opacity-90 disabled:opacity-40"
              >
                <BellRing className="w-3.5 h-3.5" />
                <span>Solicitar cuenta</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Cerrar pedido"
              className="w-9 h-9 rounded-xl flex items-center justify-center bg-[#F4EFE6] dark:bg-[#292521] hover:bg-[#EAE2D4]"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {(role === 'admin' || role === 'mesero') && order.paidAmount === 0 && !order.payments.length && order.items.every(i => i.kitchenStatus === 'draft' || i.kitchenStatus === 'cancelled') && <button type="button" disabled={submittingAction} onClick={handleCancelDraft} className="mx-4 my-2 self-start rounded-xl border border-rose-300 px-3 py-2 text-xs font-semibold text-rose-700 dark:text-rose-300">Cancelar pedido{order.tableId ? ' y liberar mesa' : ''}</button>}
        {/* Body: Left Menu Catalog + Right/Bottom Swipeable Order Ticket */}
        <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden relative">
          {/* Left: Product Picker (gets full screen height above collapsed mobile sheet) */}
          <div className="flex-1 min-h-0 flex flex-col lg:border-r border-[#E7DFD1] dark:border-[#35302A] p-4 pb-[124px] lg:pb-4 overflow-hidden">
            <div className="flex flex-wrap items-center gap-2 mb-3">
              <div className="relative flex-1 min-w-[140px]">
                <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[#8C847B] pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Buscar plato o bebida..."
                  className="w-full pl-9 pr-8 py-2 rounded-xl bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] text-sm focus:outline-none focus:border-[#F5B82E]"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    aria-label="Limpiar búsqueda"
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#8C847B] hover:text-[#1C1917]"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>
              <button
                onClick={() => setOnlyFavorites(!onlyFavorites)}
                className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium border transition-colors ${
                  onlyFavorites
                    ? 'bg-[#FEF3C7] border-[#F5B82E] text-[#92400E]'
                    : 'bg-white dark:bg-[#201D1A] border-[#E7DFD1] dark:border-[#35302A] text-[#575049] dark:text-[#BFB7AC]'
                }`}
              >
                <Star className="w-3.5 h-3.5" />
                <span>Favoritos</span>
              </button>
            </div>

            {/* Categories */}
            <div className="flex items-center gap-1.5 overflow-x-auto pb-2 mb-3 shrink-0">
              <button
                onClick={() => setSelectedCategory('all')}
                className={`px-3 py-1.5 rounded-xl text-xs font-medium whitespace-nowrap transition-colors ${
                  selectedCategory === 'all'
                    ? 'bg-[#1E1B18] text-[#FAF7F2] dark:bg-[#F5B82E] dark:text-[#1E1B18]'
                    : 'bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] text-[#575049] dark:text-[#BFB7AC]'
                }`}
              >
                Todos
              </button>
              {restaurant.categories.map((cat) => (
                <button
                  key={cat.id}
                  onClick={() => setSelectedCategory(cat.id)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-medium whitespace-nowrap transition-colors ${
                    selectedCategory === cat.id
                      ? 'bg-[#1E1B18] text-[#FAF7F2] dark:bg-[#F5B82E] dark:text-[#1E1B18]'
                      : 'bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] text-[#575049] dark:text-[#BFB7AC]'
                  }`}
                >
                  {cat.name}
                </button>
              ))}
            </div>

            {/* Product Grid */}
            <div className="flex-1 overflow-y-auto grid grid-cols-2 sm:grid-cols-3 gap-2.5 content-start pr-1">
              {filteredProducts.length === 0 ? (
                <div className="col-span-2 sm:col-span-3 rounded-2xl bg-white dark:bg-[#201D1A] border border-dashed border-[#DFD8CB] dark:border-[#35302A] p-8 text-center space-y-2.5">
                  <p className="text-xs text-[#6E675F] dark:text-[#A8A095]">
                    No encontramos platos con ese filtro.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery('');
                      setSelectedCategory('all');
                      setOnlyFavorites(false);
                    }}
                    className="px-3.5 py-1.5 rounded-xl bg-[#FFD768] text-[#1C1917] text-xs font-semibold"
                  >
                    Ver todo el menú
                  </button>
                </div>
              ) : (
                filteredProducts.map((prod) => (
                  <OrderProductCard key={prod.id} prod={prod} onTap={handleProductTap} />
                ))
              )}
            </div>
          </div>

          {/* Mobile Backdrop when bottom sheet is expanded */}
          {mobileSheetExpanded && (
            <div
              onClick={() => setMobileSheetExpanded(false)}
              className="lg:hidden absolute inset-0 bg-black/35 z-10 transition-opacity"
            />
          )}

          {/* Right (Desktop) / Swipeable Bottom Sheet (Mobile): Order Ticket */}
          <div
            style={
              {
                '--sheet-y': mobileSheetExpanded
                  ? `translateY(${Math.max(0, sheetDragY)}px)`
                  : `translateY(calc(100% - 112px + ${Math.min(0, sheetDragY)}px))`,
              } as React.CSSProperties
            }
            className={`absolute inset-x-0 bottom-0 h-[80%] z-20 rounded-t-[24px] border-t border-[#EBE6DC] dark:border-[#35302A] shadow-[0_-10px_30px_rgba(28,25,23,0.14)] [transform:var(--sheet-y)] lg:static lg:h-auto lg:w-[420px] xl:w-[460px] lg:rounded-none lg:border-t-0 lg:shadow-none lg:[transform:none] bg-white dark:bg-[#201D1A] flex flex-col ${
              isDraggingSheet ? '' : 'transition-transform duration-300 ease-out'
            }`}
          >
            {/* Swipe Handle & Collapsible Summary Header */}
            <div
              onPointerDown={handleSheetPointerDown}
              onPointerMove={handleSheetPointerMove}
              onPointerUp={handleSheetPointerEnd}
              onPointerCancel={handleSheetPointerEnd}
              className="touch-none select-none cursor-grab active:cursor-grabbing lg:cursor-default border-b border-[#EFE9DF] dark:border-[#35302A]"
            >
              {/* Drag indicator pill on mobile */}
              <div className="lg:hidden flex justify-center pt-2 pb-1">
                <span className="w-10 h-1.5 rounded-full bg-[#D8D1C5] dark:bg-[#49433B]" />
              </div>

              <div className="px-4 py-2 lg:py-3 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="text-sm font-bold text-[#1C1917] dark:text-[#F4EFE6]">
                    Detalle del pedido
                  </span>
                  <span className="px-2 py-0.5 rounded-full bg-[#F6F3EC] dark:bg-[#292521] text-[11px] font-semibold text-[#575049] dark:text-[#BFB7AC] tabular-nums">
                    {activeItemsCount} {activeItemsCount === 1 ? 'ítem' : 'ítems'}
                  </span>
                  {draftItems.length > 0 && (
                    <span className="lg:hidden px-2 py-0.5 rounded-full bg-[#FFD768] text-[#1C1917] text-[10px] font-bold tabular-nums">
                      {draftItems.length} nuevo{draftItems.length > 1 ? 's' : ''}
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <span className="lg:hidden text-sm font-bold tabular-nums text-[#1C1917] dark:text-[#F4EFE6]">
                    {formatCOP(liveTotals.total)}
                  </span>
                  <ChevronUp
                    className={`lg:hidden w-4 h-4 text-[#78716C] transition-transform duration-200 ${
                      mobileSheetExpanded ? 'rotate-180' : ''
                    }`}
                  />
                  {sentItems.filter((i) => i.kitchenStatus !== 'cancelled').length > 1 && (
                    <button
                      type="button"
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        setSplitMode(!splitMode);
                        setSplitSelection([]);
                      }}
                      className={`hidden lg:inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium ${
                        splitMode
                          ? 'bg-[#F5B82E] text-[#1E1B18]'
                          : 'bg-[#FAF7F2] dark:bg-[#292521] text-[#575049] dark:text-[#BFB7AC]'
                      }`}
                    >
                      <Split className="w-3.5 h-3.5" />
                      <span>{splitMode ? 'Cancelar división' : 'Separar cuenta'}</span>
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* Collapsed Mobile Quick Action Strip (shown only when collapsed on < lg) */}
            {!mobileSheetExpanded && (
              <div className="lg:hidden px-4 py-2 grid grid-cols-2 gap-2 bg-white dark:bg-[#201D1A]">
                <button
                  type="button"
                  disabled={submittingAction || draftItems.length === 0 || !!order.appliedMenuOffer}
                  onClick={handleSendToKitchen}
                  className="inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl bg-[#1C1917] dark:bg-[#332E29] text-white font-semibold text-xs disabled:opacity-40"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>{submittingAction ? 'Enviando...' : `Enviar cocina (${draftItems.length})`}</span>
                </button>

                {role === 'admin' || role === 'cajero' ? (
                  <button
                    type="button"
                    disabled={liveTotals.total <= 0}
                    onClick={() => onOpenCheckout(order.id)}
                    className="inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl bg-[#FFD768] hover:bg-[#F5C64A] text-[#1C1917] font-semibold text-xs disabled:opacity-40"
                  >
                    <CreditCard className="w-3.5 h-3.5" />
                    <span>Cobrar</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setMobileSheetExpanded(true)}
                    className="inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl bg-[#FFD768] text-[#1C1917] font-semibold text-xs"
                  >
                    <span>Ver resumen</span>
                  </button>
                )}
              </div>
            )}

            <div className="flex-1 overflow-y-auto p-4 space-y-4">
              {sentItems.filter((i) => i.kitchenStatus !== 'cancelled').length > 1 && (
                <div className="flex lg:hidden justify-end">
                  <button
                    type="button"
                    onClick={() => {
                      setSplitMode(!splitMode);
                      setSplitSelection([]);
                    }}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium ${
                      splitMode
                        ? 'bg-[#FFD768] text-[#1C1917]'
                        : 'bg-[#FAF7F2] dark:bg-[#292521] text-[#575049] dark:text-[#BFB7AC]'
                    }`}
                  >
                    <Split className="w-3.5 h-3.5" />
                    <span>{splitMode ? 'Cancelar división' : 'Separar cuenta'}</span>
                  </button>
                </div>
              )}
              {/* Unsent Draft Items */}
              <div>
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-semibold text-[#9A6B06] dark:text-[#F5B82E]">
                    Nuevos por enviar a cocina ({draftItems.length})
                  </span>
                </div>
                {draftItems.length === 0 ? (
                  <p className="text-xs text-[#8C847B] py-2">
                    Toca un producto del menú para agregarlo a la comanda.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {draftItems.map((item) => (
                      <div
                        key={item.itemId}
                        className="rounded-xl bg-[#FDF8EC] dark:bg-[#2A2418] border border-[#F3E2B5] dark:border-[#493D22] p-3 space-y-2"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="text-sm font-medium">
                              {item.productName}
                              {item.variantName ? ` (${item.variantName})` : ''}
                            </div>
                            {item.addons.length > 0 && (
                              <div className="text-[11px] text-[#6E675F] dark:text-[#A8A095]">
                                + {item.addons.map((a) => a.name).join(', ')}
                              </div>
                            )}
                          </div>
                          <div className="text-sm font-semibold tabular-nums shrink-0">
                            {formatCOP(calcItemLineTotal(item))}
                          </div>
                        </div>

                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              aria-label={`Disminuir ${item.productName}`}
                              onClick={() => changeDraftQuantity(item.itemId, -1)}
                              className="w-8 h-8 rounded-lg bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] flex items-center justify-center"
                            >
                              <Minus className="w-3.5 h-3.5" />
                            </button>
                            <span className="w-6 text-center text-sm font-semibold tabular-nums">
                              {item.quantity}
                            </span>
                            <button
                              type="button"
                              aria-label={`Aumentar ${item.productName}`}
                              onClick={() => changeDraftQuantity(item.itemId, 1)}
                              className="w-8 h-8 rounded-lg bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] flex items-center justify-center"
                            >
                              <Plus className="w-3.5 h-3.5" />
                            </button>
                          </div>
                          <input
                            type="text"
                            value={item.notes || ''}
                            onChange={(e) => updateDraftNote(item.itemId, e.target.value)}
                            placeholder="Observación (ej: sin cebolla)"
                            className="min-w-0 flex-1 px-2.5 py-1 rounded-lg bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] text-xs"
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Sent to Kitchen Items (Separated to prevent duplicate preparation) */}
              {sentItems.length > 0 && (
                <div>
                  <div className="text-xs font-semibold text-[#575049] dark:text-[#BFB7AC] mb-2 flex items-center gap-1.5">
                    <ChefHat className="w-3.5 h-3.5" />
                    <span>Ya enviados a cocina ({sentItems.length})</span>
                  </div>
                  <div className="space-y-2">
                    {sentItems.map((item) => {
                      const isCancelled = item.kitchenStatus === 'cancelled';
                      const isPickedForSplit = splitSelection.includes(item.itemId);
                      const stageRank: Record<string, number> = {
                        pending: 1,
                        preparing: 2,
                        ready: 3,
                        delivered: 4,
                      };
                      const displayKitchenStatus =
                        isCancelled || item.kitchenStatus === 'draft'
                          ? item.kitchenStatus
                          : (stageRank[order.status] || 0) > (stageRank[item.kitchenStatus] || 0)
                          ? order.status
                          : item.kitchenStatus;
                      return (
                        <div
                          key={item.itemId}
                          className={`rounded-xl border p-2.5 flex items-start justify-between gap-2 ${
                            isCancelled
                              ? 'bg-[#FDECEC]/60 dark:bg-rose-950/20 border-[#F9D0D0] dark:border-rose-900/40 opacity-75'
                              : 'bg-[#FAF7F2] dark:bg-[#26221E] border-[#E7DFD1] dark:border-[#35302A]'
                          }`}
                        >
                          <div className="flex items-start gap-2 min-w-0">
                            {splitMode && !isCancelled && (
                              <input
                                type="checkbox"
                                checked={isPickedForSplit}
                                onChange={(e) => {
                                  setSplitSelection((prev) =>
                                    e.target.checked
                                      ? [...prev, item.itemId]
                                      : prev.filter((id) => id !== item.itemId)
                                  );
                                }}
                                className="mt-1 accent-[#F5B82E]"
                              />
                            )}
                            <div className="min-w-0">
                              <div className={`text-sm font-medium ${isCancelled ? 'line-through' : ''}`}>
                                {item.quantity}x {item.productName}
                                {item.variantName ? ` (${item.variantName})` : ''}
                              </div>
                              <div className="text-[11px] text-[#6E675F] dark:text-[#A8A095]">
                                Tanda #{item.batchNumber} ·{' '}
                                {displayKitchenStatus === 'pending' && 'Pendiente'}
                                {displayKitchenStatus === 'preparing' && 'En preparación'}
                                {displayKitchenStatus === 'ready' && 'Listo'}
                                {displayKitchenStatus === 'delivered' && 'Entregado'}
                                {displayKitchenStatus === 'cancelled' &&
                                  `Cancelado (${item.cancelReason || 'Sin motivo'})`}
                              </div>
                              {item.notes && (
                                <div className="text-[11px] text-[#9A6B06] dark:text-amber-300">
                                  Nota: {item.notes}
                                </div>
                              )}
                            </div>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            <span className="text-sm font-semibold tabular-nums">
                              {formatCOP(calcItemLineTotal(item))}
                            </span>
                            {!isCancelled && canEditOrder && (
                              <button
                                type="button"
                                aria-label={`Cancelar ${item.productName}`}
                                onClick={() => {
                                  setCancellingItem(item);
                                  setCancelReason('');
                                }}
                                title="Cancelar producto enviado"
                                className="w-8 h-8 rounded-lg flex items-center justify-center text-[#991B1B] hover:bg-[#FDECEC] dark:hover:bg-rose-950/40"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {/* Footer Totals & Actions */}
            <div className="p-4 border-t border-[#EFE9DF] dark:border-[#35302A] bg-[#FAF7F2] dark:bg-[#1B1815] space-y-3">
              {actionError && (
                <div className="rounded-xl bg-[#FDECEC] border border-[#FCA5A5] text-[#991B1B] px-3 py-2 text-xs font-medium flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{actionError}</span>
                </div>
              )}

              {splitMode ? (
                <button
                  disabled={submittingAction || splitSelection.length === 0}
                  onClick={handleConfirmSplit}
                  className="w-full py-3 rounded-xl bg-[#F5B82E] hover:bg-[#E5A820] disabled:opacity-40 text-[#1E1B18] font-semibold text-sm"
                >
                  {submittingAction
                    ? 'Separando...'
                    : `Crear cuenta separada con ${splitSelection.length} ítems`}
                </button>
              ) : (
                <>
                  <div className="space-y-1 text-xs">
                    <div className="flex justify-between text-[#6E675F] dark:text-[#A8A095]">
                      <span>Subtotal</span>
                      <span className="tabular-nums">{formatCOP(liveTotals.subtotal)}</span>
                    </div>
                    {liveTotals.discount > 0 && (
                      <div className="flex justify-between text-emerald-700 dark:text-emerald-400">
                        <span>Descuento</span>
                        <span className="tabular-nums">-{formatCOP(liveTotals.discount)}</span>
                      </div>
                    )}
                    {liveTotals.ivaTax > 0 && (
                      <div className="flex justify-between text-[#6E675F] dark:text-[#A8A095]">
                        <span>IVA ({restaurant.taxRate}%)</span>
                        <span className="tabular-nums">{formatCOP(liveTotals.ivaTax)}</span>
                      </div>
                    )}
                    {liveTotals.incTax > 0 && (
                      <div className="flex justify-between text-[#6E675F] dark:text-[#A8A095]">
                        <span>INC ({restaurant.incRate}%)</span>
                        <span className="tabular-nums">{formatCOP(liveTotals.incTax)}</span>
                      </div>
                    )}
                    <div className="flex justify-between text-base font-bold pt-1 text-[#1E1B18] dark:text-[#F4EFE6]">
                      <span>Total</span>
                      <span className="tabular-nums">{formatCOP(liveTotals.total)}</span>
                    </div>
                  </div>

                  <OrderOfferPreview key={order.id} order={order} disabled={submittingAction}/>
                  {showDiscountBox && !order.appliedMenuOffer && (
                    <div className="flex items-center gap-2">
                      <input
                        type="number"
                        min={0}
                        max={liveTotals.subtotal}
                        value={discountInput}
                        onChange={(e) => setDiscountInput(e.target.value)}
                        placeholder="Descuento en COP"
                        className="min-w-0 flex-1 px-3 py-1.5 rounded-xl bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] text-xs"
                      />
                      <button
                        disabled={submittingAction}
                        onClick={handleApplyDiscount}
                        className="px-3 py-1.5 rounded-xl bg-[#1E1B18] disabled:opacity-40 text-white text-xs font-medium shrink-0"
                      >
                        Aplicar
                      </button>
                    </div>
                  )}

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      disabled={submittingAction || draftItems.length === 0}
                      onClick={handleSendToKitchen}
                      className="inline-flex items-center justify-center gap-1.5 sm:gap-2 py-2.5 px-2.5 sm:px-3 rounded-xl bg-[#1E1B18] dark:bg-[#332E29] text-white font-semibold text-xs sm:text-sm disabled:opacity-40 transition-colors min-w-0"
                    >
                      <Send className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
                      <span className="truncate">
                        {submittingAction ? 'Enviando...' : `Enviar cocina (${draftItems.length})`}
                      </span>
                    </button>

                    {(role === 'admin' || role === 'cajero') ? (
                      <button
                        disabled={liveTotals.total <= 0}
                        onClick={() => onOpenCheckout(order.id)}
                        className="inline-flex items-center justify-center gap-1.5 sm:gap-2 py-2.5 px-2.5 sm:px-3 rounded-xl bg-[#F5B82E] hover:bg-[#E5A820] text-[#1E1B18] font-semibold text-xs sm:text-sm disabled:opacity-40 transition-colors min-w-0"
                      >
                        <CreditCard className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
                        <span className="truncate">Cobrar</span>
                      </button>
                    ) : (
                      <button
                        disabled={submittingAction}
                        onClick={handleRequestBill}
                        className="inline-flex items-center justify-center gap-1.5 sm:gap-2 py-2.5 px-2.5 sm:px-3 rounded-xl bg-[#F5B82E] hover:bg-[#E5A820] disabled:opacity-40 text-[#1E1B18] font-semibold text-xs sm:text-sm transition-colors min-w-0"
                      >
                        <BellRing className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
                        <span className="truncate">Pedir cuenta</span>
                      </button>
                    )}
                  </div>

                  {(role === 'admin' || role === 'cajero') && (
                    <button
                      onClick={() => {
                        setDiscountInput(String(order.discount || ''));
                        setShowDiscountBox(!showDiscountBox);
                      }}
                      className="text-[11px] font-medium text-[#6E675F] hover:text-[#1E1B18] dark:hover:text-white underline"
                    >
                      {showDiscountBox ? 'Ocultar descuento' : 'Aplicar descuento autorizado'}
                    </button>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      </div>

      <OrderCustomizationModal
        product={customizingProduct}
        pickedVariant={pickedVariant}
        pickedAddons={pickedAddons}
        customNote={customNote}
        submittingAction={submittingAction}
        onClose={() => setCustomizingProduct(null)}
        onPickVariant={setPickedVariant}
        onToggleAddon={(addon) =>
          setPickedAddons((prev) =>
            prev.some((x) => x.id === addon.id)
              ? prev.filter((x) => x.id !== addon.id)
              : [...prev, addon]
          )
        }
        onNoteChange={setCustomNote}
        onAppendQuickNote={(qn) => setCustomNote((prev) => (prev ? `${prev}, ${qn}` : qn))}
        onConfirm={async () => {
          if (!customizingProduct || submittingAction) return;
          setSubmittingAction(true);
          try {
            await addProductItem(customizingProduct, pickedVariant, pickedAddons, customNote);
            setCustomizingProduct(null);
          } finally {
            setSubmittingAction(false);
          }
        }}
      />

      <CancelOrderItemModal
        item={cancellingItem}
        reason={cancelReason}
        submittingAction={submittingAction}
        onReasonChange={setCancelReason}
        onClose={() => setCancellingItem(null)}
        onConfirm={async () => {
          if (!cancellingItem || submittingAction) return;
          setActionError('');
          setSubmittingAction(true);
          try {
            await cancelOrderItem(order.id, cancellingItem.itemId, cancelReason);
            setCancellingItem(null);
          } catch (err) {
            setActionError(err instanceof Error ? err.message : 'No se pudo cancelar el ítem.');
            setCancellingItem(null);
          } finally {
            setSubmittingAction(false);
          }
        }}
      />
    </div>
  );
};
