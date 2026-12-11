import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  CloudDownload,
  RotateCcw,
  Send,
  ShieldAlert,
  Sparkles,
  User,
} from 'lucide-react';
import { useComandero } from '../context/ComanderoContext';
import {
  canAccessProAnalytics,
  computeAdvancedRestaurantAnalytics,
  resolveBogotaPeriodRange,
  type AdvancedPeriodPreset,
} from '../utils/advancedAnalytics';
import {
  createWelcomeChatMessage,
  INITIAL_CONVERSATION_CONTEXT,
  interpretAndAnswerChatQuery,
  SUGGESTED_CHAT_QUESTIONS,
  type AssistantChatMessage,
  type ConversationContext,
} from '../utils/assistantChatEngine';
import type { SharedProReportPeriodProps } from './AdvancedReportsView';

const PRESET_OPTIONS: readonly { id: AdvancedPeriodPreset; label: string }[] = [
  { id: 'today', label: 'Hoy' },
  { id: 'yesterday', label: 'Ayer' },
  { id: 'last_7_days', label: 'Últimos 7 días' },
  { id: 'last_30_days', label: 'Últimos 30 días' },
  { id: 'current_month', label: 'Mes actual' },
  { id: 'previous_month', label: 'Mes anterior' },
  { id: 'custom', label: 'Rango personalizado' },
];

export const SmartAssistantView: React.FC<SharedProReportPeriodProps> = (props) => {
  const {
    role,
    entitlement,
    restaurant,
    orders,
    products,
    tables,
    cashSessions,
    isCloudLinked,
    isOnline,
    firebaseUser,
    accountSession,
  } = useComandero();

  // All hooks MUST run before any conditional return
  const scopeKey = `${firebaseUser?.uid || 'local'}::${restaurant.id}`;
  const access =
    firebaseUser?.emailVerified && accountSession.mode === 'active'
      ? canAccessProAnalytics(role, entitlement)
      : {
          allowed: false,
          reason: 'Se requiere una sesión autorizada y vigente en este dispositivo.',
        };

  const { preset, customStart, customEnd, nowMs, historyLoadedForRange } = props;
  const setPreset = props.onPresetChange;
  const setCustomStart = props.onCustomStartChange;
  const setCustomEnd = props.onCustomEndChange;

  const range = useMemo(
    () => resolveBogotaPeriodRange(preset, customStart, customEnd, nowMs),
    [preset, customStart, customEnd, nowMs]
  );

  const deferredOrders = useDeferredValue(orders);
  const deferredProducts = useDeferredValue(products);
  const deferredTables = useDeferredValue(tables);
  const deferredCashSessions = useDeferredValue(cashSessions);

  const [messages, setMessages] = useState<AssistantChatMessage[]>(() => [
    createWelcomeChatMessage(restaurant.name, nowMs),
  ]);
  const [chatContext, setChatContext] = useState<ConversationContext>(
    INITIAL_CONVERSATION_CONTEXT
  );
  const [draft, setDraft] = useState('');
  const [isResponding, setIsResponding] = useState(false);

  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const replyTimerRef = useRef<number | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const analytics = useMemo(() => {
    if (!access.allowed) return null;
    return computeAdvancedRestaurantAnalytics({
      restaurantId: restaurant.id,
      restaurantName: restaurant.name,
      orders: deferredOrders,
      products: deferredProducts,
      categories: restaurant.categories,
      tables: deferredTables,
      cashSessions: deferredCashSessions,
      range,
      nowMs,
      isCloudLinked,
      historyLoadedForRange,
    });
  }, [
    access.allowed,
    restaurant.id,
    restaurant.name,
    restaurant.categories,
    deferredOrders,
    deferredProducts,
    deferredTables,
    deferredCashSessions,
    range,
    nowMs,
    isCloudLinked,
    historyLoadedForRange,
  ]);

  // Strictly isolate and reset conversation whenever user/restaurant scope or authorization changes
  useEffect(() => {
    if (replyTimerRef.current !== null) {
      window.clearTimeout(replyTimerRef.current);
      replyTimerRef.current = null;
    }
    setIsResponding(false);
    setDraft('');
    setChatContext(INITIAL_CONVERSATION_CONTEXT);
    setMessages([createWelcomeChatMessage(restaurant.name, Date.now())]);
  }, [scopeKey, access.allowed, restaurant.name]);

  // Clean up any pending timer on unmount
  useEffect(() => {
    return () => {
      if (replyTimerRef.current !== null) {
        window.clearTimeout(replyTimerRef.current);
        replyTimerRef.current = null;
      }
    };
  }, []);

  // Auto-scroll to latest message or typing indicator
  useEffect(() => {
    if (typeof scrollEndRef.current?.scrollIntoView === 'function') {
      scrollEndRef.current.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [messages.length, isResponding]);

  if (!access.allowed || !analytics) {
    return (
      <section className="rounded-2xl bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] p-6 space-y-3">
        <div className="flex items-start gap-3">
          <div className="p-2.5 rounded-xl bg-[#FDF6E7] dark:bg-[#2B2518] text-[#92400E] dark:text-amber-300">
            <ShieldAlert className="w-5 h-5" />
          </div>
          <div className="space-y-1">
            <h2 className="text-base font-bold">Asistente inteligente · Pro</h2>
            <p className="text-sm text-[#57534E] dark:text-[#D6D3D1]">{access.reason}</p>
            <p className="text-xs text-[#78716C] dark:text-[#A8A29E]">
              Motor local de consultas sobre tus registros en Comandero: no envía datos a terceros y funciona sin conexión cuando tu Plan Pro está validado en este dispositivo.
            </p>
          </div>
        </div>
      </section>
    );
  }

  const cloudBusy = props.cloudLoading;
  const feedbackMsg = props.cloudFeedback;
  const showLoadMore = props.historyHasMore;
  const hasConversationStarted = messages.some((m) => m.role === 'user');

  const handlePullCloud = async (loadMore = false) => {
    await props.onPullHistoryForRange(range.startMs, range.endMs, loadMore);
  };

  const handleNewConversation = () => {
    if (replyTimerRef.current !== null) {
      window.clearTimeout(replyTimerRef.current);
      replyTimerRef.current = null;
    }
    setIsResponding(false);
    setDraft('');
    setChatContext(INITIAL_CONVERSATION_CONTEXT);
    setMessages([createWelcomeChatMessage(restaurant.name, Date.now())]);
    inputRef.current?.focus();
  };

  const submitQuestion = (rawText: string) => {
    const trimmed = rawText.trim().slice(0, 500);
    if (!trimmed || isResponding) return;

    const ts = Date.now();
    const userMsg: AssistantChatMessage = {
      id: `usr_${ts}_${Math.random().toString(36).slice(2, 6)}`,
      role: 'user',
      text: trimmed,
      createdAtMs: ts,
    };

    setMessages((prev) => [...prev.slice(-98), userMsg]);
    setDraft('');
    setIsResponding(true);

    const capturedContext = chatContext;
    if (replyTimerRef.current !== null) {
      window.clearTimeout(replyTimerRef.current);
    }

    replyTimerRef.current = window.setTimeout(() => {
      replyTimerRef.current = null;
      try {
      const reply = interpretAndAnswerChatQuery({
        question: trimmed,
        context: capturedContext,
        defaultRange: range,
        restaurantId: restaurant.id,
        restaurantName: restaurant.name,
        orders: deferredOrders,
        products: deferredProducts,
        categories: restaurant.categories,
        tables: deferredTables,
        cashSessions: deferredCashSessions,
        nowMs: Date.now(),
        isCloudLinked,
        historyLoadedForRange,
      });
      setChatContext(reply.nextContext);
      setMessages((prev) => [...prev, reply.message]);
      } catch {
        setMessages((prev) => [...prev, { id: `ast_error_${Date.now()}`, role: 'assistant', text: 'No pude analizar esos registros. Prueba una pregunta más concreta o revisa el período.', createdAtMs: Date.now() }]);
      } finally {
        setIsResponding(false);
      }
    }, 120);
  };

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    submitQuestion(draft);
  };

  return (
    <div className="space-y-4">
      {/* Header & Period Base Context */}
      <section className="rounded-2xl bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] p-4 sm:p-5 space-y-3.5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Sparkles className="w-5 h-5 text-[#D99B16]" />
              <h2 className="text-lg font-bold text-[#1C1917] dark:text-[#F4EFE6]">
                Asistente inteligente · Pro
              </h2>
            </div>
            <p className="text-xs text-[#6E675F] dark:text-[#A8A29E] mt-1">
              Consulta tus ventas, platos, horarios, mesas y meseros en español con datos locales de Comandero (solo lectura).
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 no-print">
            {isCloudLinked && isOnline && (
              <>
                <button
                  type="button"
                  disabled={cloudBusy}
                  onClick={() => void handlePullCloud(false)}
                  className="inline-flex items-center gap-1.5 min-h-[40px] px-3 py-2 rounded-xl bg-[#FAF7F2] dark:bg-[#292521] border border-[#E6E0D4] dark:border-[#35302A] text-xs font-semibold disabled:opacity-50"
                >
                  <CloudDownload className="w-4 h-4 text-[#D99B16]" />
                  <span>{cloudBusy ? 'Consultando...' : 'Traer historial guardado'}</span>
                </button>
                {showLoadMore && (
                  <button
                    type="button"
                    disabled={cloudBusy}
                    onClick={() => void handlePullCloud(true)}
                    className="inline-flex items-center gap-1.5 min-h-[40px] px-3 py-2 rounded-xl bg-[#FDF6E7] text-[#92400E] border border-[#F2E2BA] text-xs font-semibold disabled:opacity-50"
                  >
                    <span>{cloudBusy ? 'Cargando...' : 'Cargar más'}</span>
                  </button>
                )}
              </>
            )}
            <button
              type="button"
              onClick={handleNewConversation}
              className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-2 rounded-xl bg-[#FAF7F2] dark:bg-[#292521] border border-[#E6E0D4] dark:border-[#35302A] text-xs font-semibold text-[#1C1917] dark:text-[#F4EFE6]"
            >
              <RotateCcw className="w-3.5 h-3.5 text-[#D99B16]" />
              <span>Nueva conversación</span>
            </button>
          </div>
        </div>

        {/* Base period used when a chat question doesn't specify dates */}
        <div className="flex flex-wrap items-center gap-2.5 text-xs no-print">
          <span className="text-[#6E675F] dark:text-[#A8A29E] font-medium">
            Período base:
          </span>
          <div className="inline-flex flex-wrap max-w-full p-1 rounded-xl bg-[#F3EDE2] dark:bg-[#24201C] gap-1">
            {PRESET_OPTIONS.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setPreset(p.id)}
                className={`min-h-[34px] px-2.5 py-1 rounded-lg text-xs font-semibold transition-colors ${
                  preset === p.id
                    ? 'bg-white dark:bg-[#201D1A] text-[#1C1917] dark:text-[#F4EFE6] shadow-xs'
                    : 'text-[#6E675F] dark:text-[#A8A29E]'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>

          {preset === 'custom' && (
            <div className="flex flex-wrap items-center gap-2">
              <label className="sr-only" htmlFor="ast-custom-start">
                Fecha inicial
              </label>
              <input
                id="ast-custom-start"
                type="date"
                value={customStart}
                onChange={(e) => setCustomStart(e.target.value)}
                className="px-2.5 py-1.5 rounded-xl bg-white dark:bg-[#161412] border border-[#E7DFD1] dark:border-[#35302A]"
              />
              <span>a</span>
              <label className="sr-only" htmlFor="ast-custom-end">
                Fecha final
              </label>
              <input
                id="ast-custom-end"
                type="date"
                value={customEnd}
                onChange={(e) => setCustomEnd(e.target.value)}
                className="px-2.5 py-1.5 rounded-xl bg-white dark:bg-[#161412] border border-[#E7DFD1] dark:border-[#35302A]"
              />
            </div>
          )}
        </div>

        {feedbackMsg && (
          <div
            role="status"
            className="rounded-xl bg-[#E8F4FD] dark:bg-sky-950/40 text-[#1E40AF] dark:text-sky-200 px-4 py-2 text-xs font-medium"
          >
            {feedbackMsg}
          </div>
        )}

        {analytics.dataCompleteness.isPotentiallyIncompleteHistory && (
          <div className="flex items-start gap-2 rounded-xl bg-[#FDF6E7] dark:bg-[#2B2518] border border-[#F2E2BA] dark:border-[#493D22] px-3.5 py-2.5 text-xs text-[#7C5B10] dark:text-amber-300">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>
              Respuestas calculadas con los pedidos guardados en este dispositivo. Si necesitas confirmar fechas anteriores sincronizadas en la nube, presiona &quot;Traer historial guardado&quot;.
            </span>
          </div>
        )}
      </section>

      {/* Conversational Chat Workspace */}
      <section className="rounded-2xl bg-[#FAF7F2] dark:bg-[#181512] border border-[#E7DFD1] dark:border-[#35302A] flex flex-col overflow-hidden">
        {/* Scrollable Message Timeline */}
        <div
          aria-live="polite"
          className="p-4 sm:p-5 space-y-4 max-h-[540px] min-h-[300px] overflow-y-auto"
        >
          {messages.map((msg) => {
            const isUser = msg.role === 'user';
            return (
              <div
                key={msg.id}
                className={`flex items-end gap-2.5 ${
                  isUser ? 'justify-end' : 'justify-start'
                }`}
              >
                {!isUser && (
                  <div
                    aria-hidden="true"
                    className="w-8 h-8 rounded-xl bg-[#FDF6E7] dark:bg-[#2B2518] border border-[#F2E2BA] dark:border-[#493D22] text-[#92400E] dark:text-amber-300 flex items-center justify-center shrink-0"
                  >
                    <Bot className="w-4 h-4" />
                  </div>
                )}

                <div
                  className={`max-w-[88%] sm:max-w-[78%] rounded-2xl px-4 py-3 text-xs sm:text-sm space-y-2.5 ${
                    isUser
                      ? 'bg-[#FFD768] text-[#1C1917] rounded-br-sm font-medium'
                      : 'bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] text-[#1C1917] dark:text-[#F4EFE6] rounded-bl-sm'
                  }`}
                >
                  {!isUser && (msg.headline || msg.resolvedPeriodLabel) && (
                    <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[#F3EDE2] dark:border-[#2E2924] pb-1.5">
                      {msg.headline && (
                        <div className="font-bold text-xs sm:text-sm text-[#1C1917] dark:text-[#F4EFE6]">
                          {msg.headline}
                        </div>
                      )}
                      {msg.resolvedPeriodLabel && (
                        <span className="text-[11px] text-[#78716C] dark:text-[#A8A29E]">
                          {msg.resolvedPeriodLabel}
                        </span>
                      )}
                    </div>
                  )}

                  <p className="leading-relaxed whitespace-pre-line">{msg.text}</p>

                  {!isUser && msg.metrics && msg.metrics.length > 0 && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-0.5">
                      {msg.metrics.map((m) => (
                        <div
                          key={m.label}
                          className="rounded-xl bg-[#FAF7F2] dark:bg-[#292521] border border-[#EFE7DA] dark:border-[#35302A] px-3 py-2"
                        >
                          <div className="text-[11px] text-[#6E675F] dark:text-[#A8A29E]">
                            {m.label}
                          </div>
                          <div className="text-xs font-bold tabular-nums text-[#1C1917] dark:text-[#F4EFE6]">
                            {m.value}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {!isUser && msg.id === messages.at(-1)?.id && !isResponding && msg.clarificationOptions && msg.clarificationOptions.length > 0 && (
                    <div className="flex flex-wrap gap-2 pt-1">
                      {msg.clarificationOptions.map((opt) => (
                        <button
                          key={opt}
                          type="button"
                          onClick={() => submitQuestion(opt)}
                          className="min-h-[36px] px-3 py-1.5 rounded-xl bg-[#FDF6E7] dark:bg-[#2B2518] border border-[#F2E2BA] dark:border-[#493D22] text-xs font-semibold text-[#7C5B10] dark:text-amber-300 hover:bg-[#FCEFC7] transition-colors"
                        >
                          {opt}
                        </button>
                      ))}
                    </div>
                  )}

                  {!isUser && msg.limitations && msg.limitations.length > 0 && (
                    <div className="pt-1.5 border-t border-[#F3EDE2] dark:border-[#2E2924] text-[11px] text-[#78716C] dark:text-[#A8A29E] space-y-0.5">
                      {msg.limitations.map((lim, idx) => (
                        <div key={idx}>• {lim}</div>
                      ))}
                    </div>
                  )}
                </div>

                {isUser && (
                  <div
                    aria-hidden="true"
                    className="w-8 h-8 rounded-xl bg-[#1C1917] dark:bg-[#FFD768] text-white dark:text-[#1C1917] flex items-center justify-center shrink-0"
                  >
                    <User className="w-4 h-4" />
                  </div>
                )}
              </div>
            );
          })}

          {/* Suggested starter questions — visible ONLY before user starts conversation */}
          {!hasConversationStarted && !isResponding && (
            <div className="pt-2 pl-10 space-y-2">
              <div className="text-xs font-semibold text-[#6E675F] dark:text-[#A8A29E]">
                Algunas preguntas para empezar (o escribe la tuya abajo):
              </div>
              <div className="flex flex-wrap gap-2">
                {SUGGESTED_CHAT_QUESTIONS.map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => submitQuestion(q)}
                    className="min-h-[40px] px-3.5 py-2 rounded-xl bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] text-xs font-medium text-[#3F3A34] dark:text-[#E7DFD1] hover:border-[#D99B16] transition-colors text-left"
                  >
                    {q}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Processing indicator */}
          {isResponding && (
            <div className="flex items-end gap-2.5 justify-start">
              <div
                aria-hidden="true"
                className="w-8 h-8 rounded-xl bg-[#FDF6E7] dark:bg-[#2B2518] border border-[#F2E2BA] dark:border-[#493D22] text-[#92400E] dark:text-amber-300 flex items-center justify-center shrink-0"
              >
                <Bot className="w-4 h-4" />
              </div>
              <div
                role="status"
                className="rounded-2xl rounded-bl-sm bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] px-4 py-3 text-xs text-[#6E675F] dark:text-[#A8A29E]"
              >
                Analizando tus datos locales…
              </div>
            </div>
          )}

          <div ref={scrollEndRef} />
        </div>

        {/* Free-Text Input Bar */}
        <form
          onSubmit={handleFormSubmit}
          className="p-3 sm:p-4 bg-white dark:bg-[#201D1A] border-t border-[#E7DFD1] dark:border-[#35302A] flex items-center gap-2.5 no-print"
        >
          <label htmlFor="assistant-chat-input" className="sr-only">
            Escribe tu consulta sobre el restaurante
          </label>
          <input
            ref={inputRef}
            id="assistant-chat-input"
            type="text"
            maxLength={500}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            disabled={isResponding}
            placeholder="Escribe tu pregunta, ej: ¿Cuántas hamburguesas vendí el sábado?"
            className="flex-1 min-w-0 min-h-[44px] px-4 py-2.5 rounded-xl bg-[#FAF7F2] dark:bg-[#161412] border border-[#E7DFD1] dark:border-[#35302A] text-sm text-[#1C1917] dark:text-[#F4EFE6] placeholder:text-[#8C847B] focus:outline-none focus:border-[#D99B16] disabled:opacity-60"
          />
          <button
            type="submit"
            disabled={!draft.trim() || isResponding}
            className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-4 sm:px-5 rounded-xl bg-[#FFD768] text-[#1C1917] text-xs sm:text-sm font-bold disabled:opacity-50 shrink-0"
          >
            <Send className="w-4 h-4" />
            <span>Enviar</span>
          </button>
        </form>
      </section>
    </div>
  );
};
