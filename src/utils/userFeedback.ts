// Never display raw SDK exceptions, internal paths or credentials to restaurant staff.
export function friendlyError(error: unknown, fallback = 'No pudimos completar esta acción. Inténtalo nuevamente.'): string {
  const raw = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  const code = typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : '';
  const msg = (code + ' ' + raw).toLowerCase();
  if (/undefined|unsupported field|invalid data|writebatch|invalid document|invalid-argument/.test(msg)) return fallback;
  if (/permission.denied|insufficient permissions|permission-denied|not authorized|permisos insuficientes|solo un administrador|solo el administrador/.test(msg)) return 'Tu perfil no tiene permiso para esta acción. Consulta al administrador de tu restaurante.';
  if (/network|offline|sin conexión|failed to fetch|unavailable|sin internet/.test(msg)) return 'No pudimos conectarnos. Revisa tu internet e inténtalo de nuevo.';
  if (/quota|resource.exhausted|too.many.requests|demasiados intentos/.test(msg)) return 'El servicio está ocupado. Inténtalo nuevamente en unos minutos.';
  if (/ya fue canjeado|ya fue utilizado/.test(msg)) return 'Este código ya fue utilizado. Revisa el estado de tu licencia.';
  if (/código.*(revocado|venció|vencido|expirado)/.test(msg)) return 'Este código ya no está vigente. Solicita uno nuevo.';
  if (/código.*(inválido|no existe|no es válido|no encontrado)/.test(msg)) return 'El código no es válido. Verifica que esté escrito correctamente.';
  if (/código.*otro restaurante/.test(msg)) return 'Este código pertenece a otro restaurante.';
  if (/límite de dispositivos|device_limit_reached/.test(msg)) return 'Alcanzaste el máximo de dispositivos de tu plan.';
  if (/correo verificado|verifica tu correo/.test(msg)) return 'Verifica tu correo electrónico antes de continuar.';
  return fallback;
}

export function purchaseOptions(input: {
  role: string; isOnline: boolean; adFreePermanent: boolean; proSyncActive: boolean; basicActive?: boolean;
  proExpiresAtMs?: number | null; inGracePeriod: boolean; nowMs?: number;
}) {
  const canManage = input.role === 'admin';
  const proCurrent = input.proSyncActive || input.inGracePeriod ||
    (typeof input.proExpiresAtMs === 'number' && input.proExpiresAtMs > (input.nowMs ?? Date.now()));
  const basicCurrent = Boolean(input.basicActive) && !proCurrent && !input.adFreePermanent;
  return {
    canManage, proCurrent, basicCurrent,
    canBuyBasic: canManage && input.isOnline && !basicCurrent && !proCurrent && !input.adFreePermanent,
    canBuyLocal: canManage && input.isOnline && !input.adFreePermanent && !proCurrent,
    canBuyPro: canManage && input.isOnline && !proCurrent,
  };
}
