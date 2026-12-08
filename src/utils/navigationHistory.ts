import { getAllowedTabsForRole,getDefaultTabForRole,type AppNavTab } from './rbac';
import type { UserRole } from '../types/models';
import { SETTINGS_SECTIONS,type SettingsSectionId } from '../components/settings/settingsSections';
export type NavigationSection='all'|SettingsSectionId;
export type NavigationEntry={comandero:true;uid:string;tab:AppNavTab;section:NavigationSection};
export function normalizeNavigation(value:unknown,uid:string,role:UserRole,platformAdmin:boolean,preferred?:AppNavTab):NavigationEntry{
 const raw=value && typeof value==='object'?value as Partial<NavigationEntry>:null;
 const same=raw?.comandero===true&&raw.uid===uid;
 const candidate=same?raw.tab:preferred;
 const tab=candidate&&((candidate==='platform_admin'&&platformAdmin)||getAllowedTabsForRole(role).includes(candidate))?candidate:getDefaultTabForRole(role);
 const section=tab==='settings'&&same&&raw.section&&SETTINGS_SECTIONS.some(s=>s.id===raw.section)&&(raw.section!=='plan_publicidad'||role==='admin')?raw.section:'all';
 return {comandero:true,uid,tab,section};
}
export function navigationPath(entry:NavigationEntry):string{return entry.tab==='platform_admin'?'/platform-admin':'/';}
export function sameNavigation(a:NavigationEntry,b:NavigationEntry):boolean{return a.uid===b.uid&&a.tab===b.tab&&a.section===b.section;}
