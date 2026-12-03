export type SettingsSectionId =
  | 'mi_restaurante'
  | 'preferencias'
  | 'dispositivos_equipo'
  | 'sincronizacion'
  | 'pagos_comprobantes'
  | 'copias_seguridad'
  | 'plan_publicidad'
  | 'ayuda';

export interface SettingsSectionMeta {
  id: SettingsSectionId;
  label: string;
}

export const SETTINGS_SECTIONS: SettingsSectionMeta[] = [
  { id: 'mi_restaurante', label: 'Mi restaurante' },
  { id: 'preferencias', label: 'Preferencias' },
  { id: 'dispositivos_equipo', label: 'Dispositivos y equipo' },
  { id: 'sincronizacion', label: 'Sincronización' },
  { id: 'pagos_comprobantes', label: 'Pagos y comprobantes' },
  { id: 'copias_seguridad', label: 'Copias de seguridad' },
  { id: 'plan_publicidad', label: 'Plan y publicidad' },
  { id: 'ayuda', label: 'Ayuda' },
];
