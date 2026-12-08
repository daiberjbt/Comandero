import React, { useState } from 'react';
import {
  BarChart3,
  CheckCircle2,
  ChefHat,
  ClipboardList,
  Cloud,
  Coins,
  Eye,
  EyeOff,
  Info,
  LayoutGrid,
  LogOut,
  MailCheck,
  Moon,
  ReceiptText,
  RefreshCw,
  ShieldCheck,
  Sun,
  UtensilsCrossed,
  WifiOff,
  X,
} from 'lucide-react';
import { APP_CONFIG } from '../config/appConfig';
import { useComandero } from '../context/ComanderoContext';

import { friendlyError } from '../utils/userFeedback';

function translateFirebaseAuthError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  if (raw.includes('operation-not-allowed')) {
    return 'El ingreso con correo y contraseña no está disponible por el momento. Intenta ingresar con Google.';
  }
  if (raw.includes('invalid-credential') || raw.includes('wrong-password') || raw.includes('user-not-found')) {
    return 'Correo o contraseña incorrectos. Verifica tus datos e intenta de nuevo.';
  }
  if (raw.includes('email-already-in-use')) {
    return 'Este correo ya está registrado. Cambia a "Iniciar sesión" para ingresar.';
  }
  if (raw.includes('weak-password')) {
    return 'La contraseña debe tener al menos 6 caracteres.';
  }
  if (raw.includes('invalid-email')) {
    return 'Ingresa un correo electrónico válido.';
  }
  if (raw.includes('unauthorized-domain')) {
    return 'No pudimos habilitar el acceso desde esta página. Contacta con soporte de Comandero.';
  }
  if (raw.includes('account-exists-with-different-credential')) {
    return 'Este correo ya tiene otro método de acceso. Ingresa con el método original; no crees otra cuenta.';
  }
  if (raw.includes('popup-closed-by-user')) {
    return 'Se cerró la ventana de Google antes de completar el ingreso.';
  }
  if (raw.includes('popup-blocked')) {
    return 'El navegador bloqueó la ventana emergente de Google. Permite ventanas emergentes e intenta nuevamente.';
  }
  if (raw.includes('too-many-requests')) {
    return 'Demasiados intentos seguidos. Espera un momento antes de intentar de nuevo.';
  }
  return friendlyError(err, 'No pudimos completar el acceso. Inténtalo nuevamente.');
}

export const AuthScreen: React.FC = () => {
  const {
    firebaseUser,
    emailVerified,
    isOnline,
    theme,
    setTheme,
    signInWithGoogle,
    registerWithEmail,
    loginWithEmail,
    resetPassword,
    resendVerificationEmail,
    refreshEmailVerification,
    signOutCloud,
  } = useComandero();

  const [mode, setMode] = useState<'login' | 'register' | 'reset'>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [moreInfoOpen, setMoreInfoOpen] = useState(false);

  const handleGoogleSignIn = async () => {
    setError('');
    setMessage('');
    setLoading(true);
    try {
      await signInWithGoogle();
    } catch (err) {
      setError(translateFirebaseAuthError(err));
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setMessage('');
    setLoading(true);
    try {
      if (mode === 'login') {
        await loginWithEmail(email.trim(), password);
      } else if (mode === 'register') {
        const res = await registerWithEmail(name.trim(), email.trim(), password);
        if (res.needsVerification) {
          setMessage(
            'Cuenta creada. Enviamos un enlace de verificación a tu correo para activar el acceso.'
          );
        }
      } else {
        await resetPassword(email.trim());
        setMessage('Enviamos un enlace de recuperación a tu correo electrónico.');
      }
    } catch (err) {
      setError(translateFirebaseAuthError(err));
    } finally {
      setLoading(false);
    }
  };

  const handleCheckVerification = async () => {
    setError('');
    setMessage('');
    setLoading(true);
    try {
      const ok = await refreshEmailVerification();
      if (!ok) {
        setError(
          'Tu correo aún aparece sin verificar. Abre el enlace que enviamos a tu bandeja o revisa Spam y vuelve a intentar.'
        );
      }
    } catch (err) {
      setError(translateFirebaseAuthError(err));
    } finally {
      setLoading(false);
    }
  };

  const handleResendVerification = async () => {
    setError('');
    setMessage('');
    setLoading(true);
    try {
      await resendVerificationEmail();
      setMessage('Reenviamos el correo de verificación. Revisa tu bandeja de entrada.');
    } catch (err) {
      setError(translateFirebaseAuthError(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F6F2EA] dark:bg-[#161412] text-[#1C1917] dark:text-[#F4EFE6] flex flex-col justify-center px-4 py-6 sm:px-6 sm:py-10 relative">
      {/* Subtle Top-Right Controls */}
      <div className="w-full max-w-[960px] mx-auto flex items-center justify-end gap-2 mb-3">
        {!isOnline && (
          <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#EAE5DA] dark:bg-[#292521] text-[#575049] dark:text-[#BFB7AC] text-xs font-medium">
            <WifiOff className="w-3.5 h-3.5" />
            <span>Sin conexión</span>
          </span>
        )}
        <button
          type="button"
          onClick={() => setTheme(theme === 'light' ? 'dark' : 'light')}
          aria-label="Cambiar tema"
          className="p-2 rounded-xl bg-white dark:bg-[#201D1A] border border-[#E4DEC9] dark:border-[#35302A] text-[#575049] dark:text-[#BFB7AC] shadow-xs"
        >
          {theme === 'light' ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />}
        </button>
      </div>

      {/* Unified Reference-Style Split Card */}
      <div className="w-full max-w-[960px] mx-auto rounded-[28px] bg-white dark:bg-[#201D1A] border border-[#EBE6DC] dark:border-[#35302A] shadow-xl p-3 sm:p-4">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-4 md:gap-2 items-stretch">
          {/* Left Panel: Warm Yellow Showcase Card (Concise Info + "Más información") */}
          <div className="md:col-span-6 rounded-[22px] bg-[#FFD768] dark:bg-[#3B2E10] text-[#1C1917] dark:text-[#FFF8E7] p-6 sm:p-8 flex flex-col justify-between gap-6 order-2 md:order-1">
            <div className="space-y-3">
              <h1 className="text-2xl sm:text-[30px] font-bold tracking-tight leading-[1.15]">
                Simplifica la gestión de tu restaurante
              </h1>
              <p className="text-xs sm:text-sm text-[#4A3B10] dark:text-amber-100/85 leading-relaxed max-w-sm">
                Administra mesas, pedidos en cocina y caja desde un solo panel, incluso sin internet.
              </p>
              <div className="pt-1">
                <button
                  type="button"
                  onClick={() => setMoreInfoOpen(true)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white/90 hover:bg-white dark:bg-[#201D1A]/90 dark:hover:bg-[#201D1A] text-[#1C1917] dark:text-[#F4EFE6] text-xs font-semibold shadow-xs transition-colors"
                >
                  <Info className="w-3.5 h-3.5" />
                  <span>Más información</span>
                </button>
              </div>
            </div>

            {/* Clean Miniature Comandero Visual Illustration */}
            <div className="rounded-2xl bg-white/85 dark:bg-[#1C1917]/85 border border-white/70 dark:border-[#493D22] p-4 shadow-xs space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rounded-full bg-[#2E5938]" />
                  <span className="text-[11px] font-bold text-[#1C1917] dark:text-[#F4EFE6]">
                    Plano y servicio en vivo
                  </span>
                </div>
                <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-[#DCEAD8] text-[#2A3D29]">
                  Offline + Nube
                </span>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div className="rounded-xl bg-[#FAF7F2] dark:bg-[#26221E] border border-[#E7DFD1] dark:border-[#35302A] p-2.5 text-center">
                  <div className="text-[10px] text-[#78716C] font-medium">Mesa 01</div>
                  <div className="text-xs font-bold text-[#1C1917] dark:text-[#F4EFE6] mt-0.5">
                    Libre
                  </div>
                </div>
                <div className="rounded-xl bg-[#DCEAD8] dark:bg-[#1E3325] p-2.5 text-center">
                  <div className="text-[10px] text-[#2A3D29] dark:text-emerald-200 font-medium">
                    Mesa 02
                  </div>
                  <div className="text-xs font-bold text-[#1C1917] dark:text-emerald-50 mt-0.5">
                    $80.000
                  </div>
                </div>
                <div className="rounded-xl bg-[#E7DEFA] dark:bg-[#2B233D] p-2.5 text-center">
                  <div className="text-[10px] text-[#312847] dark:text-purple-200 font-medium">
                    Cocina
                  </div>
                  <div className="text-xs font-bold text-[#1C1917] dark:text-purple-50 mt-0.5">
                    3 listas
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Right Panel: Centered Login / Register Form */}
          <div className="md:col-span-6 px-4 py-6 sm:px-8 sm:py-8 flex flex-col justify-center order-1 md:order-2">
            <div className="w-full max-w-[360px] mx-auto space-y-5">
              {/* Centered Brand */}
              <div className="flex flex-col items-center text-center space-y-2">
                <div className="inline-flex items-center gap-2">
                  <div className="w-8 h-8 rounded-xl bg-[#FFD768] flex items-center justify-center text-[#1C1917] font-bold text-base">
                    C
                  </div>
                  <span className="text-base font-bold tracking-tight">{APP_CONFIG.appName}</span>
                </div>

                {firebaseUser && !emailVerified ? (
                  <>
                    <h2 className="text-2xl font-bold tracking-tight pt-1">Verifica tu correo</h2>
                    <p className="text-xs text-[#78716C] dark:text-[#A8A095]">
                      {firebaseUser.email}
                    </p>
                  </>
                ) : (
                  <>
                    <h2 className="text-2xl font-bold tracking-tight pt-1">
                      {mode === 'login'
                        ? 'Bienvenido de nuevo'
                        : mode === 'register'
                        ? 'Crea tu cuenta'
                        : 'Recuperar contraseña'}
                    </h2>
                    <p className="text-xs text-[#78716C] dark:text-[#A8A095]">
                      {mode === 'login'
                        ? 'Inicia sesión para entrar a tu restaurante'
                        : mode === 'register'
                        ? 'Regístrate gratis para comenzar'
                        : 'Ingresa tu correo para restablecer tu clave'}
                    </p>
                  </>
                )}
              </div>

              {firebaseUser && !emailVerified ? (
                <div className="space-y-4">
                  <div className="rounded-2xl bg-[#FAF7F2] dark:bg-[#26221E] border border-[#E7DFD1] dark:border-[#35302A] p-4 flex items-start gap-3 text-xs text-[#575049] dark:text-[#BFB7AC]">
                    <MailCheck className="w-4 h-4 text-[#B78103] shrink-0 mt-0.5" />
                    <p className="leading-relaxed">
                      Abre el enlace de verificación enviado a tu correo y luego pulsa{' '}
                      <strong>Ya verifiqué mi correo</strong>.
                    </p>
                  </div>

                  {error && (
                    <div className="rounded-xl bg-[#FDECEC] dark:bg-rose-950/40 border border-[#F8C7C7] dark:border-rose-900 px-3.5 py-2.5 text-xs text-[#991B1B] dark:text-rose-200">
                      {error}
                    </div>
                  )}
                  {message && (
                    <div className="rounded-xl bg-[#EBF7EE] dark:bg-emerald-950/40 border border-[#B7E1C4] dark:border-emerald-900 px-3.5 py-2.5 text-xs text-[#166534] dark:text-emerald-200">
                      {message}
                    </div>
                  )}

                  <div className="space-y-2.5">
                    <button
                      type="button"
                      disabled={loading || !isOnline}
                      onClick={handleCheckVerification}
                      className="w-full py-3 px-4 rounded-xl bg-[#FFD768] hover:bg-[#F5C64A] disabled:opacity-40 text-[#1C1917] text-sm font-bold flex items-center justify-center gap-2 transition-colors"
                    >
                      <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
                      <span>Ya verifiqué mi correo</span>
                    </button>

                    <button
                      type="button"
                      disabled={loading || !isOnline}
                      onClick={handleResendVerification}
                      className="w-full py-2.5 px-4 rounded-xl bg-[#FAF7F2] dark:bg-[#292521] border border-[#E7DFD1] dark:border-[#35302A] disabled:opacity-40 text-xs font-semibold"
                    >
                      Reenviar correo de verificación
                    </button>

                    <button
                      type="button"
                      disabled={loading}
                      onClick={() => signOutCloud()}
                      className="w-full py-2 px-4 rounded-xl text-xs font-medium text-[#78716C] hover:text-[#1C1917] dark:hover:text-[#F4EFE6] flex items-center justify-center gap-1.5"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      <span>Usar otra cuenta</span>
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  {!isOnline && (
                    <div className="rounded-xl bg-[#FAF7F2] dark:bg-[#26221E] border border-[#E7DFD1] dark:border-[#35302A] px-3.5 py-2.5 text-xs text-[#6E675F] dark:text-[#A8A095] flex items-center gap-2">
                      <WifiOff className="w-4 h-4 shrink-0" />
                      <span>Conéctate a internet para iniciar sesión o registrarte.</span>
                    </div>
                  )}

                  <form onSubmit={handleSubmit} className="space-y-3 text-xs">
                    {mode === 'register' && (
                      <input
                        type="text"
                        required
                        maxLength={100}
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        placeholder="Nombre completo"
                        className="w-full min-w-0 px-3.5 py-3 rounded-xl border border-[#E7DFD1] dark:border-[#35302A] bg-[#FAF7F2] dark:bg-[#161412] text-sm placeholder:text-[#9A9288]"
                      />
                    )}

                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="Correo electrónico"
                      className="w-full min-w-0 px-3.5 py-3 rounded-xl border border-[#E7DFD1] dark:border-[#35302A] bg-[#FAF7F2] dark:bg-[#161412] text-sm placeholder:text-[#9A9288]"
                    />

                    {mode !== 'reset' && (
                      <div className="space-y-1.5">
                        <div className="relative">
                          <input
                            type={showPassword ? 'text' : 'password'}
                            required
                            minLength={6}
                            value={password}
                            onChange={(e) => setPassword(e.target.value)}
                            placeholder="Contraseña"
                            className="w-full min-w-0 pl-3.5 pr-10 py-3 rounded-xl border border-[#E7DFD1] dark:border-[#35302A] bg-[#FAF7F2] dark:bg-[#161412] text-sm placeholder:text-[#9A9288]"
                          />
                          <button
                            type="button"
                            onClick={() => setShowPassword(!showPassword)}
                            aria-label="Mostrar u ocultar contraseña"
                            className="absolute right-3 top-1/2 -translate-y-1/2 text-[#78716C]"
                          >
                            {showPassword ? (
                              <EyeOff className="w-4 h-4" />
                            ) : (
                              <Eye className="w-4 h-4" />
                            )}
                          </button>
                        </div>

                        {mode === 'login' && (
                          <div className="flex justify-end">
                            <button
                              type="button"
                              onClick={() => {
                                setMode('reset');
                                setError('');
                                setMessage('');
                              }}
                              className="text-[11px] text-[#78716C] hover:text-[#1C1917] dark:hover:text-[#F4EFE6] font-medium"
                            >
                              ¿Olvidaste tu contraseña?
                            </button>
                          </div>
                        )}
                      </div>
                    )}

                    {error && (
                      <div className="rounded-xl bg-[#FDECEC] dark:bg-rose-950/40 border border-[#F8C7C7] dark:border-rose-900 px-3.5 py-2.5 text-xs text-[#991B1B] dark:text-rose-200 leading-relaxed">
                        {error}
                      </div>
                    )}

                    {message && (
                      <div className="rounded-xl bg-[#EBF7EE] dark:bg-emerald-950/40 border border-[#B7E1C4] dark:border-emerald-900 px-3.5 py-2.5 text-xs text-[#166534] dark:text-emerald-200 leading-relaxed">
                        {message}
                      </div>
                    )}

                    <button
                      type="submit"
                      disabled={loading || !isOnline}
                      className="w-full py-3 px-4 rounded-xl bg-[#FFD768] hover:bg-[#F5C64A] disabled:opacity-40 text-[#1C1917] text-sm font-bold transition-colors"
                    >
                      {loading
                        ? 'Procesando...'
                        : mode === 'login'
                        ? 'Iniciar sesión'
                        : mode === 'register'
                        ? 'Registrarse'
                        : 'Enviar enlace'}
                    </button>
                  </form>

                  <div className="flex items-center gap-3">
                    <div className="flex-1 h-px bg-[#EFE9DF] dark:bg-[#35302A]" />
                    <span className="text-[11px] font-medium text-[#8C847B]">o ingresa con</span>
                    <div className="flex-1 h-px bg-[#EFE9DF] dark:bg-[#35302A]" />
                  </div>

                  <button
                    type="button"
                    disabled={loading || !isOnline}
                    onClick={handleGoogleSignIn}
                    className="w-full py-2.5 px-4 rounded-xl bg-white dark:bg-[#26221E] border border-[#E7DFD1] dark:border-[#35302A] hover:bg-[#FAF7F2] dark:hover:bg-[#2D2924] disabled:opacity-40 text-[#1C1917] dark:text-[#F4EFE6] text-xs font-semibold flex items-center justify-center gap-2.5 transition-colors"
                  >
                    <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                      <path
                        fill="#EA4335"
                        d="M12 10.2v3.9h5.5c-.24 1.25-.96 2.31-2.04 3.02l3.3 2.56c1.92-1.77 3.04-4.38 3.04-7.48 0-.72-.06-1.41-.19-2.08H12z"
                      />
                      <path
                        fill="#34A853"
                        d="M12 22c2.7 0 4.96-.89 6.62-2.42l-3.3-2.56c-.9.6-2.05.96-3.32.96-2.55 0-4.71-1.72-5.48-4.04H3.11v2.64C4.76 19.86 8.12 22 12 22z"
                      />
                      <path
                        fill="#FBBC05"
                        d="M6.52 13.94A5.99 5.99 0 0 1 6.2 12c0-.67.12-1.32.32-1.94V7.42H3.11A9.98 9.98 0 0 0 2 12c0 1.61.39 3.13 1.11 4.58l3.41-2.64z"
                      />
                      <path
                        fill="#4285F4"
                        d="M12 6.02c1.47 0 2.79.51 3.83 1.5l2.87-2.87C16.95 3.02 14.7 2 12 2 8.12 2 4.76 4.14 3.11 7.42l3.41 2.64C7.29 7.74 9.45 6.02 12 6.02z"
                      />
                    </svg>
                    <span>Continuar con Google</span>
                  </button>

                  <div className="text-center text-xs text-[#6E675F] dark:text-[#A8A095]">
                    {mode === 'login' ? (
                      <>
                        ¿No tienes cuenta?{' '}
                        <button
                          type="button"
                          onClick={() => {
                            setMode('register');
                            setError('');
                            setMessage('');
                          }}
                          className="font-bold text-[#1C1917] dark:text-[#FFD768] hover:underline"
                        >
                          Regístrate
                        </button>
                      </>
                    ) : (
                      <>
                        ¿Ya tienes cuenta?{' '}
                        <button
                          type="button"
                          onClick={() => {
                            setMode('login');
                            setError('');
                            setMessage('');
                          }}
                          className="font-bold text-[#1C1917] dark:text-[#FFD768] hover:underline"
                        >
                          Inicia sesión
                        </button>
                      </>
                    )}
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      </div>

      <p className="text-center text-xs text-[#8C847B] dark:text-[#8E867D] mt-4">
        Comandero · Hecho para restaurantes independientes
      </p>

      {/* "Más información" Expanded Details Modal */}
      {moreInfoOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-[24px] bg-white dark:bg-[#201D1A] border border-[#EBE6DC] dark:border-[#35302A] p-5 sm:p-6 shadow-2xl space-y-5">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-[#FFD768] flex items-center justify-center text-[#1C1917] font-bold text-lg shrink-0">
                  C
                </div>
                <div>
                  <h3 className="text-lg font-bold">¿Qué es Comandero y qué incluye?</h3>
                  <p className="text-xs text-[#6E675F] dark:text-[#A8A095]">
                    Sistema integral para restaurantes, cafeterías y bares en Colombia.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setMoreInfoOpen(false)}
                aria-label="Cerrar"
                className="p-1.5 rounded-lg hover:bg-[#F3EDE2] dark:hover:bg-[#2D2924] shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="rounded-[20px] bg-[#FFD768] dark:bg-[#493A15] p-4 space-y-1.5">
                <LayoutGrid className="w-5 h-5 text-[#1C1917] dark:text-[#FFF8E7]" />
                <div className="text-sm font-bold text-[#1C1917] dark:text-[#FFF8E7]">
                  Plano de mesas
                </div>
                <p className="text-xs text-[#4B3C12] dark:text-amber-200/85 leading-relaxed">
                  Crea zonas como Salón o Terraza y organiza mesas libres, ocupadas o por cobrar a tu gusto.
                </p>
              </div>

              <div className="rounded-[20px] bg-[#DCEAD8] dark:bg-[#1E3325] p-4 space-y-1.5">
                <ChefHat className="w-5 h-5 text-[#2A3D29] dark:text-emerald-100" />
                <div className="text-sm font-bold text-[#1C1917] dark:text-emerald-50">
                  Pedidos y cocina
                </div>
                <p className="text-xs text-[#3C523B] dark:text-emerald-200/85 leading-relaxed">
                  Envía comandas desde la mesa a cocina en tiempo real y controla el estado de cada plato.
                </p>
              </div>

              <div className="rounded-[20px] bg-[#E7DEFA] dark:bg-[#2B233D] p-4 space-y-1.5">
                <ReceiptText className="w-5 h-5 text-[#312847] dark:text-purple-100" />
                <div className="text-sm font-bold text-[#1C1917] dark:text-purple-50">
                  Caja y facturas
                </div>
                <p className="text-xs text-[#4C4166] dark:text-purple-200/85 leading-relaxed">
                  Divide cuentas, cobra con múltiples métodos de pago, genera tirillas PDF 58/80 mm y cuadra caja.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 text-xs">
              <div className="rounded-2xl bg-[#FAF7F2] dark:bg-[#26221E] border border-[#E7DFD1] dark:border-[#35302A] p-3.5 flex items-start gap-3">
                <UtensilsCrossed className="w-4 h-4 text-[#B78103] shrink-0 mt-0.5" />
                <div>
                  <div className="font-semibold">Carta, variantes y adicionales</div>
                  <p className="text-[#6E675F] dark:text-[#A8A095] mt-0.5">
                    Configura platos, precios en COP, categorías, tamaños y extras con búsqueda rápida.
                  </p>
                </div>
              </div>

              <div className="rounded-2xl bg-[#FAF7F2] dark:bg-[#26221E] border border-[#E7DFD1] dark:border-[#35302A] p-3.5 flex items-start gap-3">
                <ClipboardList className="w-4 h-4 text-[#2E5938] shrink-0 mt-0.5" />
                <div>
                  <div className="font-semibold">Para llevar y venta directa</div>
                  <p className="text-[#6E675F] dark:text-[#A8A095] mt-0.5">
                    Transfiere o une mesas, divide cuentas por ítems y atiende pedidos rápidos sin mesa.
                  </p>
                </div>
              </div>

              <div className="rounded-2xl bg-[#FAF7F2] dark:bg-[#26221E] border border-[#E7DFD1] dark:border-[#35302A] p-3.5 flex items-start gap-3">
                <Coins className="w-4 h-4 text-[#5B4B8A] shrink-0 mt-0.5" />
                <div>
                  <div className="font-semibold">Turnos de caja y reportes</div>
                  <p className="text-[#6E675F] dark:text-[#A8A095] mt-0.5">
                    Registra base inicial, ingresos, egresos, cierres de turno y productos más vendidos.
                  </p>
                </div>
              </div>

              <div className="rounded-2xl bg-[#FAF7F2] dark:bg-[#26221E] border border-[#E7DFD1] dark:border-[#35302A] p-3.5 flex items-start gap-3">
                <Cloud className="w-4 h-4 text-[#1C1917] dark:text-[#F4EFE6] shrink-0 mt-0.5" />
                <div>
                  <div className="font-semibold">Modo offline y roles de equipo</div>
                  <p className="text-[#6E675F] dark:text-[#A8A095] mt-0.5">
                    Funciona sin internet en local y sincroniza meseros, cocina y caja en la nube al reconectar.
                  </p>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#EFE9DF] dark:border-[#35302A] text-[11px] text-[#6E675F] dark:text-[#A8A095]">
              <div className="flex flex-wrap gap-3">
                <span className="inline-flex items-center gap-1">
                  <CheckCircle2 className="w-3.5 h-3.5 text-[#2E5938]" />
                  Uso gratuito
                </span>
                <span className="inline-flex items-center gap-1">
                  <BarChart3 className="w-3.5 h-3.5 text-[#B78103]" />
                  PWA instalable
                </span>
                <span className="inline-flex items-center gap-1">
                  <ShieldCheck className="w-3.5 h-3.5 text-[#5B4B8A]" />
                  Respaldos JSON
                </span>
              </div>

              <button
                type="button"
                onClick={() => setMoreInfoOpen(false)}
                className="px-4 py-2 rounded-xl bg-[#FFD768] hover:bg-[#F5C64A] text-[#1C1917] text-xs font-bold"
              >
                Entendido
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
