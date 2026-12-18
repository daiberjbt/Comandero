import {readCheckoutAttempt,readCheckoutSettlement,readCheckoutRelease,readCheckoutRecovery,type CheckoutSettlementPayment} from '../db/indexedDb';
import type {CheckoutClaim,CheckoutRecoveryInspection} from '../services/checkoutClaimClient';
import {promotionalPaymentTotals} from '../utils/menuOffers';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Clock, FileDown, Plus, Printer, Trash2, Users, X } from 'lucide-react';
import { useComandero } from '../context/ComanderoContext';
import type { OrderPayment, PrintFormat } from '../types/models';
import { calculateOrderTotals, formatCOP, generateLocalId, roundCOP } from '../utils/currency';

interface PaymentDraftRow {
  id: string;
  methodId: string;
  methodName: string;
  isCash: boolean;
  amount: number;
  receivedAmount: number;
}

export const CheckoutModal: React.FC<{
  orderId: string | null;
  onClose: () => void;
}> = ({ orderId, onClose }) => {
  const {
    restaurant,
    orders,
    activeCashSession,
    isOnline,
    isCloudLinked,
    effectiveCloudSyncEnabled,entitlement,
    pendingEntityIds,
    conflicts,
    recordOrderPayment,
    authorizePromotionalCheckout,settlePromotionalCheckout,inspectPromotionalCheckout,releasePromotionalCheckout,reconcilePromotionalCheckout,reconcileOriginCheckout,firebaseUser,role,
  } = useComandero();
  const order = orders.find((o) => o.id === orderId);

  const enabledMethods = useMemo(
    () => restaurant.paymentMethods.filter((m) => m.enabled),
    [restaurant.paymentMethods]
  );

  const [discount, setDiscount] = useState<number>(order?.discount || 0);
  const [includeTip, setIncludeTip] = useState<boolean>(true);
  const [customTip, setCustomTip] = useState<number | null>(null);
  const [splitPeople, setSplitPeople] = useState<number>(1);
  const [printFmt, setPrintFmt] = useState<PrintFormat>(restaurant.printFormat);
  const [paidSuccessOrder, setPaidSuccessOrder] = useState<typeof order | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const [claim,setClaim]=useState<CheckoutClaim|null>(null);
  const [inspection,setInspection]=useState<CheckoutRecoveryInspection|null>(null);
  const [releaseReason,setReleaseReason]=useState('');
  const [noMoneyReceived,setNoMoneyReceived]=useState(false);
  const [releasePending,setReleasePending]=useState(false);
  const [releaseMessage,setReleaseMessage]=useState('');
  const [recoveryReason,setRecoveryReason]=useState('');
  const [moneyReceived,setMoneyReceived]=useState(false);
  const [recoveryPending,setRecoveryPending]=useState(false);
  const [originalPayment,setOriginalPayment]=useState<{tip:number;payments:CheckoutSettlementPayment[]}|null>(null);
  const [recoveryTip,setRecoveryTip]=useState<number>(0);
  const [recoveryPayments,setRecoveryPayments]=useState<CheckoutSettlementPayment[]>([]);
  const [originPending,setOriginPending]=useState(false);
  const [pendingReview,setPendingReview]=useState(true);
  const [receivedConfirmed,setReceivedConfirmed]=useState(false);
  const busyRef=useRef(false);
  const modalScopeRef=useRef('');
  const modalScope=JSON.stringify([firebaseUser?.uid,order?.restaurantId,orderId]);
  modalScopeRef.current=modalScope;
  useEffect(()=>{
    let active=true;setOriginPending(false);setInspection(null);setRecoveryReason('');setMoneyReceived(false);setRecoveryPending(false);setOriginalPayment(null);setRecoveryTip(0);setRecoveryPayments([]);setReleaseReason('');setNoMoneyReceived(false);setReleasePending(false);setReleaseMessage('');setClaim(null);setReceivedConfirmed(false);setPendingReview(true);
    if(!order?.appliedMenuOffer){setPendingReview(false);return;}
    if(!firebaseUser||!orderId)return;
    Promise.all([readCheckoutAttempt(firebaseUser.uid,order.restaurantId,orderId),readCheckoutSettlement(firebaseUser.uid,order.restaurantId,orderId),readCheckoutRelease(firebaseUser.uid,order.restaurantId,orderId),readCheckoutRecovery(firebaseUser.uid,order.restaurantId,orderId)]).then(([attempt,settlement,release,recovery])=>{if(active){setOriginPending(!!attempt);setPendingReview(!!attempt||!!settlement||!!release||!!recovery);if(settlement)setOriginalPayment({tip:settlement.tip,payments:settlement.payments});if(release){setInspection(release.inspection);setReleaseReason(release.reason);setNoMoneyReceived(true);setReleasePending(true);}if(recovery){setInspection(recovery.inspection);setRecoveryReason(recovery.reason);setMoneyReceived(true);setRecoveryPending(true);setOriginalPayment({tip:recovery.tip,payments:recovery.payments});}}}).catch(()=>{if(active)setPendingReview(true);});
    return()=>{active=false;};
  },[modalScope,!!order?.appliedMenuOffer]);
  const syncedSnapshotKeyRef = useRef<string>('');

  const baseTotals = useMemo(() => {
    if (!order) return { subtotal: 0, discount: 0, ivaTax: 0, incTax: 0, tax: 0, tip: 0, total: 0 };
    const pre = order.appliedMenuOffer?promotionalPaymentTotals(order,0):calculateOrderTotals({
      items: order.items,
      discount,
      taxRate: restaurant.taxRate,
      incRate: restaurant.incRate,
      tipAmount: 0,
    });
    const suggestedTip = roundCOP(((pre.subtotal - pre.discount) * (restaurant.suggestedTipRate || 0)) / 100);
    const tipAmount = includeTip ? (customTip !== null ? customTip : suggestedTip) : 0;
    return order.appliedMenuOffer?promotionalPaymentTotals(order,roundCOP(tipAmount)):calculateOrderTotals({
      items: order.items,
      discount,
      taxRate: restaurant.taxRate,
      incRate: restaurant.incRate,
      tipAmount,
    });
  }, [order, discount, includeTip, customTip, restaurant.taxRate, restaurant.incRate, restaurant.suggestedTipRate]);

  const remainingToPay = Math.max(0, baseTotals.total - (order?.paidAmount || 0));

  const [rows, setRows] = useState<PaymentDraftRow[]>(() => {
    const first = enabledMethods[0] || { id: 'efectivo', name: 'Efectivo', isCash: true };
    return [
      {
        id: generateLocalId('row'),
        methodId: first.id,
        methodName: first.name,
        isCash: first.isCash,
        amount: remainingToPay,
        receivedAmount: remainingToPay,
      },
    ];
  });

  // Reset modal controls when switching to a different order
  useEffect(() => {
    setPaidSuccessOrder(null);
    setErrorMsg('');
    setSubmitting(false);
    setSplitPeople(1);
    setIncludeTip(true);
    setCustomTip(null);
    setPrintFmt(restaurant.printFormat);
    syncedSnapshotKeyRef.current = '';
  }, [orderId, restaurant.printFormat]);

  // Keep draft rows & discount aligned whenever the order changes externally (or opens fresh)
  useEffect(() => {
    if (!order || !orderId || paidSuccessOrder) return;
    const snapKey = `${orderId}:${order.version}:${order.paidAmount}`;
    if (syncedSnapshotKeyRef.current === snapKey) return;
    syncedSnapshotKeyRef.current = snapKey;

    const nextDiscount = Math.max(0, roundCOP(order.discount || 0));
    setDiscount(nextDiscount);
    const pre = order.appliedMenuOffer?promotionalPaymentTotals(order,0):calculateOrderTotals({
      items: order.items,
      discount: nextDiscount,
      taxRate: restaurant.taxRate,
      incRate: restaurant.incRate,
      tipAmount: 0,
    });
    const suggestedTip = roundCOP(((pre.subtotal - pre.discount) * (restaurant.suggestedTipRate || 0)) / 100);
    const tipAmount = includeTip ? (customTip !== null ? customTip : suggestedTip) : 0;
    const totals = order.appliedMenuOffer?promotionalPaymentTotals(order,roundCOP(tipAmount)):calculateOrderTotals({
      items: order.items,
      discount: nextDiscount,
      taxRate: restaurant.taxRate,
      incRate: restaurant.incRate,
      tipAmount,
    });
    const rem = Math.max(0, totals.total - (order.paidAmount || 0));
    const first = enabledMethods[0] || { id: 'efectivo', name: 'Efectivo', isCash: true };
    setRows([
      {
        id: generateLocalId('row'),
        methodId: first.id,
        methodName: first.name,
        isCash: first.isCash,
        amount: rem,
        receivedAmount: rem,
      },
    ]);
  }, [
    order,
    orderId,
    paidSuccessOrder,
    enabledMethods,
    restaurant.taxRate,
    restaurant.incRate,
    restaurant.suggestedTipRate,
    includeTip,
    customTip,
  ]);

  // Escape key closes checkout modal unless a payment transaction is in flight
  useEffect(() => {
    if (!orderId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [orderId, submitting, onClose]);

  if (!orderId || !order) return null;

  const currentOrder = paidSuccessOrder || order;
  const isAlreadyPaid = order.status === 'paid' && !paidSuccessOrder;
  const isPendingSync =
    isCloudLinked && (!isOnline || pendingEntityIds.has(currentOrder.id));

  const promotionNeedsSync=!!order.appliedMenuOffer&&(conflicts.some(c=>c.entityId===order.id||c.entityId===order.tableId||c.entityId===activeCashSession?.id)||pendingEntityIds.has(order.id)||entitlement.proSyncActive&&(!effectiveCloudSyncEnabled||!isOnline));
  const securePromotion=!!order.appliedMenuOffer;
  const claimCurrent=!!claim&&claim.orderId===order.id&&claim.restaurantId===order.restaurantId&&claim.orderVersion===order.version&&claim.uid===firebaseUser?.uid&&claim.cashSessionId===activeCashSession?.id;
  const totalDraftPayment = rows.reduce((s, r) => s + Math.max(0, roundCOP(r.amount)), 0);
  const perPersonAmount = splitPeople > 1 ? Math.ceil(remainingToPay / splitPeople) : remainingToPay;

  const addPaymentRow = () => {
    const method = enabledMethods[0] || { id: 'efectivo', name: 'Efectivo', isCash: true };
    const left = Math.max(0, remainingToPay - totalDraftPayment);
    setRows((prev) => [
      ...prev,
      {
        id: generateLocalId('row'),
        methodId: method.id,
        methodName: method.name,
        isCash: method.isCash,
        amount: left,
        receivedAmount: left,
      },
    ]);
  };

  const canInspect=securePromotion&&role==='admin'&&!!firebaseUser&&isOnline;
  const canReconcileOrigin=securePromotion&&originPending&&pendingReview&&isOnline&&effectiveCloudSyncEnabled&&entitlement.proSyncActive&&['admin','cajero'].includes(role)&&!releasePending&&!recoveryPending;
  const handleOriginResolution=async()=>{
    if(!canReconcileOrigin||busyRef.current||submitting)return;
    const scope=modalScope;busyRef.current=true;setSubmitting(true);setErrorMsg('');setPendingReview(true);
    try{
      const updated=await reconcileOriginCheckout(order.id);
      if(modalScopeRef.current===scope){setOriginPending(false);setClaim(null);setInspection(null);setOriginalPayment(null);setReceivedConfirmed(false);setNoMoneyReceived(false);setMoneyReceived(false);setPendingReview(false);if(updated.status==='paid')setPaidSuccessOrder(updated);else setReleaseMessage('Reserva liberada y conciliada. No se registraron ingresos.');}
    }catch(err){if(modalScopeRef.current===scope)setErrorMsg(err instanceof Error?err.message:'No se confirmó la resolución. No repitas el cobro.');}
    finally{busyRef.current=false;if(modalScopeRef.current===scope)setSubmitting(false);}
  };
  const handleInspect=async()=>{
    if(!canInspect||busyRef.current||submitting||releasePending||recoveryPending)return;
    const scope=modalScope;busyRef.current=true;setSubmitting(true);setErrorMsg('');setInspection(null);setPendingReview(true);
    try{const result=await inspectPromotionalCheckout(order.id);const saved=await readCheckoutSettlement(firebaseUser!.uid,order.restaurantId,order.id);if(modalScopeRef.current===scope){setInspection(result);setOriginalPayment(saved?{tip:saved.tip,payments:saved.payments}:null);setRecoveryPayments([]);setRecoveryTip(0);setMoneyReceived(false);setNoMoneyReceived(false);}}
    catch(err){if(modalScopeRef.current===scope)setErrorMsg(err instanceof Error?err.message:'No se pudo revisar el cobro.');}
    finally{busyRef.current=false;if(modalScopeRef.current===scope)setSubmitting(false);}
  };

  const handleRelease=async()=>{
    if(!canInspect||busyRef.current||submitting||recoveryPending||originalPayment||moneyReceived||inspection?.outcome!=='pending_review'||!noMoneyReceived||releaseReason.trim().length<10||releaseReason.trim().length>500)return;
    const scope=modalScope;busyRef.current=true;setSubmitting(true);setErrorMsg('');setReleaseMessage('');setPendingReview(true);
    try{
      await releasePromotionalCheckout(order.id,inspection,releaseReason,true);
      if(modalScopeRef.current===scope){setClaim(null);setInspection(null);setReceivedConfirmed(false);setNoMoneyReceived(false);setReleaseReason('');setReleasePending(false);setPendingReview(false);setReleaseMessage('Reserva liberada y conciliada. No se registraron ingresos.');}
    }catch(err){
      if(modalScopeRef.current===scope){setErrorMsg(err instanceof Error?err.message:'No se confirmó la liberación.');try{const pending=await readCheckoutRelease(firebaseUser!.uid,order.restaurantId,order.id);if(modalScopeRef.current===scope&&pending){setInspection(pending.inspection);setReleaseReason(pending.reason);setReleasePending(true);}}catch{if(modalScopeRef.current===scope)setReleasePending(true);}}
    }finally{busyRef.current=false;if(modalScopeRef.current===scope)setSubmitting(false);}
  };

  const recoveryPayment=originalPayment??{tip:recoveryTip,payments:recoveryPayments};
  const recoveryTotal=inspection?.outcome==='pending_review'?promotionalPaymentTotals(order,recoveryPayment.tip).total-inspection.paidAmount:0;
  const recoveryValid=recoveryPayment.payments.length>0&&recoveryPayment.payments.length<=20&&recoveryTotal>0&&recoveryPayment.payments.reduce((sum,p)=>sum+p.amount,0)===recoveryTotal&&recoveryPayment.payments.every(p=>Number.isSafeInteger(p.amount)&&p.amount>0&&Number.isSafeInteger(p.receivedAmount)&&p.receivedAmount>=p.amount&&!!enabledMethods.find(m=>m.id===p.methodId&&(m.isCash||p.receivedAmount===p.amount)));
  const handleRecover=async()=>{
    if(!canInspect||busyRef.current||submitting||releasePending||noMoneyReceived||inspection?.outcome!=='pending_review'||!moneyReceived||!recoveryValid||recoveryReason.trim().length<10||recoveryReason.trim().length>500)return;
    const scope=modalScope;busyRef.current=true;setSubmitting(true);setErrorMsg('');setPendingReview(true);
    try{
      const updated=await reconcilePromotionalCheckout(order.id,inspection,recoveryReason,recoveryPayment,true);
      if(modalScopeRef.current===scope){setPaidSuccessOrder(updated);setRecoveryPending(false);}
    }catch(err){
      if(modalScopeRef.current===scope){setErrorMsg(err instanceof Error?err.message:'No se confirmó la recuperación.');try{const pending=await readCheckoutRecovery(firebaseUser!.uid,order.restaurantId,order.id);if(modalScopeRef.current===scope&&pending){setInspection(pending.inspection);setRecoveryReason(pending.reason);setOriginalPayment({tip:pending.tip,payments:pending.payments});setRecoveryPending(true);}}catch{if(modalScopeRef.current===scope)setRecoveryPending(true);}}
    }finally{busyRef.current=false;if(modalScopeRef.current===scope)setSubmitting(false);}
  };

  const handleAuthorize=async()=>{
    if(isAlreadyPaid||busyRef.current||submitting||pendingReview||promotionNeedsSync||!activeCashSession||totalDraftPayment!==remainingToPay||remainingToPay<=0)return;
    busyRef.current=true;setSubmitting(true);setErrorMsg('');const scope=modalScope;
    try{const authorized=await authorizePromotionalCheckout(order.id);if(modalScopeRef.current===scope){setClaim(authorized);setOriginPending(true);}}
    catch(err){if(modalScopeRef.current===scope){setPendingReview(true);setErrorMsg(err instanceof Error?err.message:'No se confirmó la autorización.');}}
    finally{busyRef.current=false;if(modalScopeRef.current===scope)setSubmitting(false);}
  };

  const handleConfirmPayment = async () => {
    if (isAlreadyPaid || busyRef.current || submitting || promotionNeedsSync || rows.length === 0 || totalDraftPayment <= 0) return;
    if(securePromotion&&(!claimCurrent||!claim||pendingReview||!receivedConfirmed||totalDraftPayment!==remainingToPay))return;
    if(securePromotion&&rows.some(r=>r.isCash&&roundCOP(r.receivedAmount)<roundCOP(r.amount))) {setErrorMsg('El efectivo recibido no cubre el importe indicado.');return;}

    const payments: Omit<OrderPayment, 'paidAtMs' | 'cashierId' | 'cashierName'>[] = rows
      .filter((r) => roundCOP(r.amount) > 0)
      .map((r) => {
        const amt = roundCOP(r.amount);
        const rec = r.isCash ? Math.max(amt, roundCOP(r.receivedAmount)) : amt;
        return {
          paymentId: securePromotion ? r.id : generateLocalId('pay'),
          methodId: r.methodId,
          methodName: r.methodName,
          amount: amt,
          receivedAmount: rec,
          changeAmount: r.isCash ? Math.max(0, rec - amt) : 0,
          tipAmount: baseTotals.tip,
        };
      });

    if (payments.length === 0) return;
    busyRef.current=true;setSubmitting(true);
    setErrorMsg('');const scope=modalScope;
    try {
      const updated = securePromotion&&claim?await settlePromotionalCheckout(claim,{tip:baseTotals.tip,payments:payments.map(({paymentId,methodId,amount,receivedAmount})=>({paymentId,methodId,amount,receivedAmount}))}):await recordOrderPayment(order.id, payments, baseTotals.tip, baseTotals.discount);
      if(modalScopeRef.current===scope)setPaidSuccessOrder(updated);
    } catch (err) {
      if(modalScopeRef.current===scope){if(securePromotion){setPendingReview(true);setOriginPending(true);}setErrorMsg(err instanceof Error ? err.message : 'No se pudo registrar el pago.');}
    } finally {
      busyRef.current=false;if(modalScopeRef.current===scope)setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="checkout-modal-title"
        className="w-full max-w-xl rounded-2xl bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] shadow-2xl overflow-hidden max-h-[92vh] flex flex-col"
      >
        <div className="px-5 py-4 border-b border-[#EFE9DF] dark:border-[#35302A] flex items-center justify-between">
          <div>
            <h3 id="checkout-modal-title" className="text-base font-bold">
              {paidSuccessOrder ? 'Pago registrado' : `Cobrar Pedido #${order.orderNumber}`}
            </h3>
            <p className="text-xs text-[#6E675F] dark:text-[#A8A095]">
              {order.tableName || 'Atención directa'}
              {!activeCashSession && ' · Aviso: Caja cerrada (el pago igual se registrará)'}
            </p>
          </div>
          <button
            type="button"
            aria-label="Cerrar cobro"
            disabled={submitting}
            onClick={onClose}
            className="w-9 h-9 rounded-xl flex items-center justify-center hover:bg-[#F3EDE2] dark:hover:bg-[#2D2924]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4">
          {isAlreadyPaid&&securePromotion&&<p role="status" className="rounded-xl border border-amber-300 bg-amber-50 dark:bg-amber-950/30 dark:border-amber-800 p-3 text-xs text-amber-900 dark:text-amber-200">Este pedido ya está marcado como pagado en este dispositivo. Esta pantalla es únicamente para consultar y conciliar el cobro original. No se registrará un nuevo pago.</p>}
          {promotionNeedsSync&&!paidSuccessOrder&&<p role="status" className="rounded-xl bg-[#FEF3C7] text-[#92400E] p-3 text-xs">Conecta y sincroniza esta cuenta promocional antes de recibir el pago. No repitas un cobro ya recibido.</p>}
          {errorMsg && (
            <div className="rounded-xl bg-[#FDECEC] border border-[#FCA5A5] text-[#991B1B] px-3.5 py-2.5 text-xs font-medium flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {paidSuccessOrder ? (
            <div className="space-y-4 text-center py-2">
              <div className="w-12 h-12 rounded-2xl bg-[#EBF7EE] text-[#166534] mx-auto flex items-center justify-center">
                <CheckCircle2 className="w-7 h-7" />
              </div>
              <div>
                <div className="text-lg font-bold tabular-nums">{formatCOP(currentOrder.total)}</div>
                <p className="text-xs text-[#6E675F] dark:text-[#A8A095]">
                  {currentOrder.status === 'paid'
                    ? 'Cuenta pagada en su totalidad y mesa liberada.'
                    : `Abono parcial registrado. Saldo restante: ${formatCOP(
                        Math.max(0, currentOrder.total - currentOrder.paidAmount)
                      )}`}
                </p>
              </div>

              {isPendingSync && (
                <div className="rounded-xl bg-[#FEF3C7] dark:bg-amber-950/40 border border-[#F2D388] dark:border-amber-800 px-3.5 py-2.5 text-xs text-[#92400E] dark:text-amber-200 flex items-center justify-center gap-2 font-medium">
                  <Clock className="w-4 h-4 shrink-0" />
                  <span>Guardado en este dispositivo · Pendiente por subir a la nube</span>
                </div>
              )}

              <div className="flex items-center justify-center gap-2">
                {(['58mm', '80mm', 'letter'] as PrintFormat[]).map((fmt) => (
                  <button
                    key={fmt}
                    onClick={() => setPrintFmt(fmt)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium border ${
                      printFmt === fmt
                        ? 'bg-[#F5B82E] border-[#F5B82E] text-[#1E1B18]'
                        : 'border-[#E7DFD1] dark:border-[#35302A]'
                    }`}
                  >
                    {fmt === 'letter' ? 'Carta' : fmt}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-2 gap-3 pt-2">
                <button
                  onClick={async () => {
                    const { generateReceiptPDF } = await import('../utils/receiptPdf');
                    generateReceiptPDF(currentOrder, restaurant, printFmt, false, {
                      pendingSync: isPendingSync,
                    });
                  }}
                  className="inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-[#FAF7F2] dark:bg-[#292521] border border-[#E7DFD1] dark:border-[#35302A] text-sm font-medium"
                >
                  <FileDown className="w-4 h-4" />
                  <span>Descargar PDF</span>
                </button>
                <button
                  onClick={async () => {
                    const { printReceiptBrowser } = await import('../utils/receiptPdf');
                    printReceiptBrowser(currentOrder, restaurant, printFmt, false, {
                      pendingSync: isPendingSync,
                    });
                  }}
                  className="inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-[#F5B82E] hover:bg-[#E5A820] text-[#1E1B18] text-sm font-semibold"
                >
                  <Printer className="w-4 h-4" />
                  <span>Imprimir</span>
                </button>
              </div>
              <p className="text-[11px] text-[#8C847B]">
                Uso interno exclusivamente. No constituye factura electrónica, documento equivalente ni soporte fiscal ante la DIAN.
              </p>
            </div>
          ) : (
            <>
              {securePromotion&&<div role="status" className="rounded-xl border border-[#E7DFD1] dark:border-[#35302A] p-3 text-xs space-y-2">{pendingReview?'Existe una reserva pendiente o se está verificando. No recibas dinero; solicita revisión al propietario.':claimCurrent?'Cobro autorizado. Recibe el dinero y confirma únicamente cuando lo hayas verificado.':'Autoriza el cobro antes de recibir dinero. Los abonos promocionales individuales aún no están habilitados.'}{claimCurrent&&!pendingReview&&<label className="flex items-center gap-2 font-medium"><input type="checkbox" checked={receivedConfirmed} disabled={submitting} onChange={e=>setReceivedConfirmed(e.target.checked)}/>Confirmo que recibí el dinero indicado.</label>}</div>}
              {securePromotion&&pendingReview&&originPending&&<section className="rounded-xl border border-[#E7DFD1] dark:border-[#35302A] p-3 space-y-2 text-xs"><p className="font-semibold">Cobro pendiente en este dispositivo</p><p>Consulta si el propietario o el servidor ya resolvieron este intento. Esta acción no recibe ni registra otro pago.</p><button type="button" disabled={submitting||!canReconcileOrigin} onClick={handleOriginResolution} className="w-full rounded-lg border border-[#E7DFD1] dark:border-[#35302A] py-2 font-medium disabled:opacity-40">Consultar resolución</button></section>}
              {securePromotion&&releaseMessage&&!canInspect&&<p role="status" className="text-xs text-emerald-700 dark:text-emerald-400">{releaseMessage}</p>}
              {securePromotion&&canInspect&&<section className="rounded-xl border border-[#E7DFD1] dark:border-[#35302A] p-3 space-y-2 text-xs">
                <div className="font-semibold">Revisión de cobros · Propietario</div>
                <button type="button" disabled={submitting||releasePending||recoveryPending} onClick={handleInspect} className="px-3 py-2 rounded-lg border border-[#E7DFD1] dark:border-[#35302A] font-medium disabled:opacity-40">Consultar estado en servidor</button>
                {releaseMessage&&<p role="status" className="text-emerald-700 dark:text-emerald-400">{releaseMessage}</p>}
                {inspection&&<div role="status" className="space-y-1">
                  {inspection.outcome==='settled'?<><p className="font-semibold text-emerald-700 dark:text-emerald-400">Pago confirmado en servidor: {formatCOP(inspection.paidAmount)}</p><p>No recibas dinero nuevamente. Falta verificar la conciliación local.</p></>:inspection.outcome==='pending_review'?<><p className="font-semibold text-[#9A6B06] dark:text-[#F5B82E]">Reserva pendiente de revisión</p><p>Saldo de la cuenta registrada: {formatCOP(inspection.total-inspection.paidAmount)}</p><p>Intento: {inspection.attemptId}</p><p>Comprueba los medios de pago y el dinero recibido antes de resolver la reserva.</p></>:<p>Operación sin confirmar. La ausencia de una reserva no demuestra que no se recibió dinero. No repitas el cobro.</p>}
                </div>}
                {inspection?.outcome==='unconfirmed'&&<div className="rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 p-3 space-y-2">
                  <p className="font-semibold text-amber-900 dark:text-amber-200">No hay un intento verificable en el servidor</p>
                  <p>Por seguridad, esta pantalla no permite liberar una reserva ni registrar una conciliación nueva cuando el servidor no conserva el intento original. Que no aparezca allí no demuestra que el dinero no se haya recibido.</p>
                  {originalPayment?<div className="space-y-1 border-t border-amber-200 dark:border-amber-800 pt-2">
                    <p className="font-semibold">Registro local encontrado (no confirmado por el servidor)</p>
                    {originalPayment.payments.map((payment)=><p key={payment.paymentId}>{payment.methodId}: {formatCOP(payment.amount)} · Recibido: {formatCOP(payment.receivedAmount)}</p>)}
                    <p>Propina registrada: {formatCOP(originalPayment.tip)}</p>
                  </div>:<p>No se encontró un registro local de liquidación para este pedido.</p>}
                  <p>Verifica el comprobante y el movimiento real en caja. Si el dinero sí se recibió, conserva este pedido y solicita una conciliación administrativa con el identificador original. No registres otro pago ni elimines los cambios pendientes.</p>
                </div>}
                {inspection?.outcome==='pending_review'&&!originalPayment&&!recoveryPending&&<div className="space-y-2 border-t border-[#E7DFD1] dark:border-[#35302A] pt-3">
                  <p className="font-medium">Liberar reserva sin pago</p>
                  <label className="block">Motivo (mínimo 10 caracteres)<textarea value={releaseReason} maxLength={500} disabled={submitting||releasePending} onChange={e=>setReleaseReason(e.target.value)} className="mt-1 w-full p-2 rounded-lg border border-[#E7DFD1] dark:border-[#35302A] bg-[#FAF7F2] dark:bg-[#26221E]"/></label>
                  <label className="flex items-start gap-2"><input type="checkbox" checked={noMoneyReceived} disabled={submitting||releasePending} onChange={e=>{setNoMoneyReceived(e.target.checked);if(e.target.checked)setMoneyReceived(false);}}/>Confirmo que verifiqué que no se recibió dinero por este intento.</label>
                  <button type="button" disabled={submitting||!noMoneyReceived||releaseReason.trim().length<10} onClick={handleRelease} className="w-full py-2 rounded-lg bg-[#F5B82E] text-[#1E1B18] font-semibold disabled:opacity-40">{releasePending?'Reintentar misma liberación':'Liberar reserva'}</button>
                  {releasePending&&<p>La solicitud original está guardada. Reintenta sin cambiar el motivo; no recibas dinero hasta confirmar.</p>}
                </div>}
                {inspection?.outcome==='pending_review'&&!releasePending&&<div className="space-y-2 border-t border-[#E7DFD1] dark:border-[#35302A] pt-3">
                  <p className="font-medium">Conciliar dinero recibido</p><p>No solicites otro pago. Registra solo lo que ya verificaste.</p>
                  {originalPayment?<p>Se conservarán los importes e identificadores del registro financiero original.</p>:<>
                    <label className="block">Propina recibida (COP)<input type="number" min={0} value={recoveryTip} disabled={submitting||recoveryPending||moneyReceived} onChange={e=>setRecoveryTip(Math.max(0,roundCOP(Number(e.target.value))))} className="w-full rounded-lg border p-2 bg-transparent"/></label>
                    <button type="button" disabled={submitting||recoveryPending||moneyReceived||!enabledMethods.length||recoveryPayments.length>=20} onClick={()=>{const m=enabledMethods[0];setRecoveryPayments(prev=>[...prev,{paymentId:generateLocalId('pay'),methodId:m.id,amount:0,receivedAmount:0}]);}} className="rounded-lg border px-3 py-2">Añadir medio recibido</button>
                  </>}
                  {recoveryPayment.payments.map((p,i)=><div key={p.paymentId} className="space-y-1 rounded-lg border border-[#E7DFD1] dark:border-[#35302A] p-2">
                    {originalPayment?<p>{enabledMethods.find(m=>m.id===p.methodId)?.name??p.methodId} · {formatCOP(p.amount)} · Recibido {formatCOP(p.receivedAmount)}</p>:<>
                    <label className="block">Medio de pago<select value={p.methodId} disabled={submitting||moneyReceived} onChange={e=>setRecoveryPayments(prev=>prev.map((x,k)=>k===i?{...x,methodId:e.target.value,receivedAmount:x.amount}:x))} className="w-full rounded-lg border p-2 bg-transparent">{enabledMethods.map(m=><option key={m.id} value={m.id}>{m.name}</option>)}</select></label>
                    <label className="block">Importe aplicado<input type="number" min={0} value={p.amount} disabled={submitting||moneyReceived} onChange={e=>setRecoveryPayments(prev=>prev.map((x,k)=>k===i?{...x,amount:Math.max(0,roundCOP(Number(e.target.value))),receivedAmount:Math.max(0,roundCOP(Number(e.target.value)))}:x))} className="w-full rounded-lg border p-2 bg-transparent"/></label>
                    {enabledMethods.find(m=>m.id===p.methodId)?.isCash&&<label className="block">Efectivo recibido<input type="number" min={0} value={p.receivedAmount} disabled={submitting||moneyReceived} onChange={e=>setRecoveryPayments(prev=>prev.map((x,k)=>k===i?{...x,receivedAmount:Math.max(0,roundCOP(Number(e.target.value)))}:x))} className="w-full rounded-lg border p-2 bg-transparent"/></label>}
                    <button type="button" disabled={submitting||moneyReceived} onClick={()=>setRecoveryPayments(prev=>prev.filter((_,k)=>k!==i))}>Quitar medio</button></>}
                  </div>)}
                  <p>Propina: {formatCOP(recoveryPayment.tip)} · Saldo a conciliar: {formatCOP(recoveryTotal)}</p>
                  <label className="block">Motivo (mínimo 10 caracteres)<textarea value={recoveryReason} maxLength={500} disabled={submitting||recoveryPending} onChange={e=>setRecoveryReason(e.target.value)} className="mt-1 w-full rounded-lg border p-2 bg-transparent"/></label>
                  <label className="flex items-start gap-2"><input type="checkbox" checked={moneyReceived} disabled={submitting||recoveryPending||!recoveryValid} onChange={e=>{setMoneyReceived(e.target.checked);if(e.target.checked)setNoMoneyReceived(false);}}/>Confirmo que verifiqué el dinero recibido y los medios indicados.</label>
                  <button type="button" disabled={submitting||!moneyReceived||!recoveryValid||recoveryReason.trim().length<10} onClick={handleRecover} className="w-full py-2 rounded-lg bg-[#F5B82E] text-[#1E1B18] font-semibold disabled:opacity-40">{recoveryPending?'Reintentar misma conciliación':'Conciliar dinero recibido'}</button>
                  {recoveryPending&&<p>La solicitud original está guardada. No vuelvas a recibir dinero.</p>}
                </div>}
              </section>}
              <fieldset disabled={isAlreadyPaid||submitting||(securePromotion&&(pendingReview||receivedConfirmed))} className="space-y-4 min-w-0">
              {/* Bill Summary */}
              <div className="rounded-xl bg-[#FAF7F2] dark:bg-[#26221E] border border-[#E7DFD1] dark:border-[#35302A] p-4 space-y-2 text-sm">
                <div className="flex justify-between">
                  <span className="text-[#6E675F] dark:text-[#A8A095]">Subtotal</span>
                  <span className="tabular-nums font-medium">{formatCOP(baseTotals.subtotal)}</span>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <span className="text-[#6E675F] dark:text-[#A8A095]">Descuento (COP)</span>
                  <input
                    type="number"
                    min={0}
                    max={baseTotals.subtotal}
                    value={order.appliedMenuOffer?order.discount:discount}
                    disabled={!!order.appliedMenuOffer}
                    onChange={(e) =>
                      setDiscount(
                        Math.min(baseTotals.subtotal, Math.max(0, roundCOP(Number(e.target.value))))
                      )
                    }
                    className="w-28 text-right px-2 py-1 rounded-lg bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] text-xs tabular-nums"
                  />
                </div>
                {baseTotals.ivaTax > 0 && (
                  <div className="flex justify-between">
                    <span className="text-[#6E675F] dark:text-[#A8A095]">
                      IVA {order.appliedMenuOffer?'confirmado':`(${restaurant.taxRate}%)`}
                    </span>
                    <span className="tabular-nums">{formatCOP(baseTotals.ivaTax)}</span>
                  </div>
                )}
                {baseTotals.incTax > 0 && (
                  <div className="flex justify-between">
                    <span className="text-[#6E675F] dark:text-[#A8A095]">
                      Impoconsumo INC {order.appliedMenuOffer?'confirmado':`(${restaurant.incRate}%)`}
                    </span>
                    <span className="tabular-nums">{formatCOP(baseTotals.incTax)}</span>
                  </div>
                )}

                {/* Voluntary Tip */}
                <div className="flex items-center justify-between gap-2 pt-1">
                  <label className="flex items-center gap-2 text-xs font-medium">
                    <input
                      type="checkbox"
                      checked={includeTip}
                      onChange={(e) => {
                        setIncludeTip(e.target.checked);
                        if (!e.target.checked) setCustomTip(0);
                        else setCustomTip(null);
                      }}
                      className="accent-[#F5B82E]"
                    />
                    <span>Propina voluntaria ({restaurant.suggestedTipRate}%)</span>
                  </label>
                  {includeTip && (
                    <input
                      type="number"
                      min={0}
                      value={customTip !== null ? customTip : baseTotals.tip}
                      onChange={(e) => setCustomTip(Math.max(0, roundCOP(Number(e.target.value))))}
                      className="w-28 text-right px-2 py-1 rounded-lg bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] text-xs tabular-nums"
                    />
                  )}
                </div>

                <div className="flex justify-between text-base font-bold pt-2 border-t border-[#E7DFD1] dark:border-[#35302A]">
                  <span>Total cuenta</span>
                  <span className="tabular-nums">{formatCOP(baseTotals.total)}</span>
                </div>
                {order.paidAmount > 0 && (
                  <div className="flex justify-between text-xs text-emerald-700 dark:text-emerald-400">
                    <span>Ya abonado</span>
                    <span className="tabular-nums">-{formatCOP(order.paidAmount)}</span>
                  </div>
                )}
                <div className="flex justify-between text-sm font-bold text-[#9A6B06] dark:text-[#F5B82E]">
                  <span>Saldo por cobrar</span>
                  <span className="tabular-nums">{formatCOP(remainingToPay)}</span>
                </div>
              </div>

              {/* Split by People Calculator */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E7DFD1] dark:border-[#35302A] px-3.5 py-2.5 text-xs">
                <span className="flex items-center gap-2 font-medium">
                  <Users className="w-4 h-4 text-[#D99B16] shrink-0" />
                  <span>Dividir en partes iguales</span>
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="number"
                    min={1}
                    max={30}
                    value={splitPeople}
                    onChange={(e) => setSplitPeople(Math.max(1, Math.round(Number(e.target.value))))}
                    className="w-14 text-center py-1 rounded-lg border border-[#E7DFD1] dark:border-[#35302A] bg-[#FAF7F2] dark:bg-[#161412] tabular-nums"
                  />
                  {splitPeople > 1 && (
                    <button
                      onClick={() =>
                        setRows((prev) =>
                          prev.map((r, i) =>
                            i === 0 ? { ...r, amount: perPersonAmount, receivedAmount: perPersonAmount } : r
                          )
                        )
                      }
                      className="px-2.5 py-1 rounded-lg bg-[#FEF3C7] text-[#92400E] font-semibold tabular-nums whitespace-nowrap"
                    >
                      Cobrar 1 cuota ({formatCOP(perPersonAmount)})
                    </button>
                  )}
                </div>
              </div>

              {/* Payment Methods */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold">Medios de pago</span>
                  <button
                    onClick={addPaymentRow}
                    className="inline-flex items-center gap-1 text-xs font-medium text-[#9A6B06] dark:text-[#F5B82E] shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Agregar otro medio</span>
                  </button>
                </div>

                {rows.map((row) => {
                  const change = row.isCash ? Math.max(0, roundCOP(row.receivedAmount) - roundCOP(row.amount)) : 0;
                  return (
                    <div
                      key={row.id}
                      className="rounded-xl border border-[#E7DFD1] dark:border-[#35302A] p-3 space-y-2"
                    >
                      <div className="flex items-center gap-2">
                        <select
                          value={row.methodId}
                          onChange={(e) => {
                            const m = enabledMethods.find((x) => x.id === e.target.value);
                            if (!m) return;
                            setRows((prev) =>
                              prev.map((r) =>
                                r.id === row.id
                                  ? { ...r, methodId: m.id, methodName: m.name, isCash: m.isCash }
                                  : r
                              )
                            );
                          }}
                          className="min-w-0 flex-1 px-2.5 py-2 rounded-xl bg-[#FAF7F2] dark:bg-[#26221E] border border-[#E7DFD1] dark:border-[#35302A] text-sm"
                        >
                          {enabledMethods.map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.name}
                            </option>
                          ))}
                        </select>
                        <input
                          type="number"
                          min={0}
                          value={row.amount}
                          onChange={(e) => {
                            const val = Math.max(0, roundCOP(Number(e.target.value)));
                            setRows((prev) =>
                              prev.map((r) => (r.id === row.id ? { ...r, amount: val } : r))
                            );
                          }}
                          className="w-24 sm:w-32 shrink-0 text-right px-2.5 py-2 rounded-xl bg-[#FAF7F2] dark:bg-[#26221E] border border-[#E7DFD1] dark:border-[#35302A] text-sm font-semibold tabular-nums"
                        />
                        {rows.length > 1 && (
                          <button
                            type="button"
                            aria-label="Quitar medio de pago"
                            onClick={() => setRows((prev) => prev.filter((r) => r.id !== row.id))}
                            className="w-9 h-9 rounded-xl flex items-center justify-center text-[#991B1B] hover:bg-[#FDECEC] shrink-0"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>

                      {row.isCash && (
                        <div className="space-y-2 pt-1">
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                            <span className="text-[#6E675F] dark:text-[#A8A095]">Dinero recibido:</span>
                            <div className="flex flex-wrap items-center gap-2">
                              <input
                                type="number"
                                min={0}
                                aria-label="Dinero recibido en efectivo"
                                value={row.receivedAmount}
                                onChange={(e) => {
                                  const val = Math.max(0, roundCOP(Number(e.target.value)));
                                  setRows((prev) =>
                                    prev.map((r) => (r.id === row.id ? { ...r, receivedAmount: val } : r))
                                  );
                                }}
                                className="w-28 text-right px-2.5 py-1.5 rounded-lg border border-[#E7DFD1] dark:border-[#35302A] bg-white dark:bg-[#161412] tabular-nums font-medium"
                              />
                              <span className="font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums whitespace-nowrap">
                                Cambio: {formatCOP(change)}
                              </span>
                            </div>
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                setRows((prev) =>
                                  prev.map((r) =>
                                    r.id === row.id ? { ...r, receivedAmount: r.amount } : r
                                  )
                                )
                              }
                              className="px-2.5 py-1 rounded-lg bg-[#FEF3C7] text-[#92400E] text-[11px] font-semibold"
                            >
                              Exacto
                            </button>
                            {[10000, 20000, 50000, 100000].map((bill) => (
                              <button
                                key={bill}
                                type="button"
                                onClick={() =>
                                  setRows((prev) =>
                                    prev.map((r) =>
                                      r.id === row.id ? { ...r, receivedAmount: bill } : r
                                    )
                                  )
                                }
                                className="px-2.5 py-1 rounded-lg bg-[#FAF7F2] dark:bg-[#26221E] border border-[#E7DFD1] dark:border-[#35302A] text-[11px] font-medium tabular-nums hover:border-[#F5B82E]"
                              >
                                {formatCOP(bill)}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Coverage Indicator */}
              {remainingToPay > 0 && (
                <div
                  className={`rounded-xl px-3.5 py-2 text-xs font-semibold flex items-center justify-between ${
                    totalDraftPayment >= remainingToPay
                      ? 'bg-[#EBF7EE] text-[#166534] dark:bg-emerald-950/35 dark:text-emerald-300'
                      : 'bg-[#FEF3C7] text-[#92400E] dark:bg-amber-950/40 dark:text-amber-300'
                  }`}
                >
                  <span>
                    {totalDraftPayment >= remainingToPay
                      ? 'Saldo cubierto por completo'
                      : `Falta por cubrir (se registrará como abono): ${formatCOP(
                          remainingToPay - totalDraftPayment
                        )}`}
                  </span>
                </div>
              )}

              </fieldset>
              {/* Actions */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2">
                <button
                  onClick={async () => {
                    const { generateReceiptPDF } = await import('../utils/receiptPdf');
                    generateReceiptPDF(
                      { ...order, ...baseTotals },
                      restaurant,
                      restaurant.printFormat,
                      true,
                      { pendingSync: !isOnline && isCloudLinked }
                    );
                  }}
                  className="inline-flex items-center justify-center gap-2 py-3 px-3 sm:px-4 rounded-xl border border-[#E7DFD1] dark:border-[#35302A] bg-[#FAF7F2] dark:bg-[#26221E] text-xs font-medium"
                >
                  <FileDown className="w-4 h-4 shrink-0" />
                  <span>Pre-cuenta PDF</span>
                </button>
                <button
                  disabled={isAlreadyPaid || promotionNeedsSync || submitting || totalDraftPayment <= 0 || (securePromotion&&(pendingReview||!activeCashSession||totalDraftPayment!==remainingToPay||(!!claim&&(!claimCurrent||!receivedConfirmed))))}
                  onClick={securePromotion&&!claim?handleAuthorize:handleConfirmPayment}
                  className="inline-flex items-center justify-center gap-2 py-3 px-3 sm:px-4 rounded-xl bg-[#F5B82E] hover:bg-[#E5A820] text-[#1E1B18] text-xs sm:text-sm font-semibold disabled:opacity-40"
                >
                  <span className="truncate">
                    {submitting
                      ? 'Registrando...'
                      : securePromotion&&!claim?'Autorizar cobro':`Registrar pago (${formatCOP(totalDraftPayment)})`}
                  </span>
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
