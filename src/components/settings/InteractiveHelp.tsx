import React,{useMemo,useState} from 'react';
import {ArrowRight,BookOpen,CheckCircle2,ChevronDown,Search,X} from 'lucide-react';
import type {UserRole} from '../../types/models';
import {getAllowedTabsForRole,type AppNavTab} from '../../utils/rbac';
import type {SettingsSectionId} from './settingsSections';
import {HELP_CATEGORIES,HELP_TOPICS,START_CHECKLIST,filterHelpTopics,type HelpCategory,type HelpTopic} from './helpContent';

type Props={role:UserRole;isOwner:boolean;onNavigate?:(tab:AppNavTab)=>void;onSectionChange:(section:SettingsSectionId)=>void};
const ROLE_NAMES:Record<UserRole,string>={admin:'Administrador',mesero:'Mesero',cocina:'Cocina',cajero:'Cajero'};
export function InteractiveHelp({role,isOwner,onNavigate,onSectionChange}:Props){
 const [search,setSearch]=useState('');
 const [category,setCategory]=useState<HelpCategory|'all'>('all');
 const [ownRoleOnly,setOwnRoleOnly]=useState(false);
 const [expanded,setExpanded]=useState<string[]>([]);
 const [completed,setCompleted]=useState<string[]>([]);
 const [showChecklist,setShowChecklist]=useState(false);
 const topics=useMemo(()=>filterHelpTopics(search,category,role,ownRoleOnly,isOwner),[search,category,role,ownRoleOnly,isOwner]);
 const toggle=(id:string)=>setExpanded(prev=>prev.includes(id)?prev.filter(x=>x!==id):[...prev,id]);
 const showTopic=(id:string)=>{
   setSearch('');setCategory('all');setOwnRoleOnly(false);setExpanded(prev=>prev.includes(id)?prev:[...prev,id]);
   requestAnimationFrame(()=>document.getElementById('help-topic-'+id)?.scrollIntoView({block:'start',behavior:'auto'}));
 };
 const allowed=(t:HelpTopic)=>t.roles.includes(role)&&(!t.ownerOnly||isOwner)&&
   (!t.target||getAllowedTabsForRole(role).includes(t.target))&&
   (t.section!=='dispositivos_equipo'||role==='admin');
 const checklist=START_CHECKLIST.filter(item=>HELP_TOPICS.find(t=>t.id===item.id)?.roles.includes(role));
 const count=checklist.filter(i=>completed.includes(i.id)).length;
 return <section aria-label="Manual interactivo de Comandero" className="min-w-0 space-y-4">
   <div className="rounded-2xl bg-[#FDF6E7] dark:bg-[#30271B] border border-[#EADBC4] dark:border-[#493C2E] p-4 space-y-2">
     <div className="flex items-center gap-2"><BookOpen className="w-5 h-5 shrink-0 text-[#9A6B06] dark:text-[#FFD768]"/><h3 className="font-bold text-base">Aprende a usar Comandero</h3></div>
     <p className="text-xs text-[#625B53] dark:text-[#BFB7AC]">Encuentra instrucciones paso a paso, desde preparar tu negocio hasta cerrar caja. Consulta cualquier tema sin salir de la aplicación.</p>
     {checklist.length>0&&<div className="pt-2 space-y-2">
       <button type="button" aria-expanded={showChecklist} onClick={()=>setShowChecklist(v=>!v)} className="w-full flex items-center justify-between gap-2 text-left font-semibold text-xs min-h-[44px]">
        <span>Configuración inicial · {count} de {checklist.length}</span><ChevronDown className={'w-4 h-4 shrink-0 transition-transform '+(showChecklist?'rotate-180':'')}/>
       </button>
       <progress aria-label="Progreso de la lista inicial" value={count} max={checklist.length} className="w-full h-2 accent-[#B98716]"/>
       {showChecklist&&<div className="space-y-2">
         {checklist.map(item=><div key={item.id} className="flex items-center gap-2 min-w-0">
           <input type="checkbox" id={'help-check-'+item.id} checked={completed.includes(item.id)} onChange={()=>setCompleted(prev=>prev.includes(item.id)?prev.filter(x=>x!==item.id):[...prev,item.id])} className="w-5 h-5 accent-[#B98716] shrink-0"/>
           <label htmlFor={'help-check-'+item.id} className={'flex-1 text-xs min-w-0 break-words '+(completed.includes(item.id)?'line-through opacity-70':'')}>{item.label}</label>
           <button type="button" onClick={()=>showTopic(item.id)} className="min-h-[44px] px-2 text-xs underline font-semibold">Ver guía</button>
         </div>)}
         <p className="text-[11px] text-[#625B53] dark:text-[#BFB7AC]">Lista de repaso temporal; no crea pedidos ni modifica tu negocio.</p>
       </div>}
     </div>}
   </div>
   <div className="space-y-3">
     <label htmlFor="help-search" className="block text-xs font-semibold">¿Qué necesitas aprender?</label>
     <div className="flex items-center gap-2 border border-[#E7DFD1] dark:border-[#35302A] rounded-xl bg-white dark:bg-[#161412] px-3 min-w-0">
       <Search className="w-4 h-4 shrink-0 text-[#78716C]"/>
       <input id="help-search" type="search" value={search} onChange={e=>setSearch(e.target.value)} placeholder="Ej. mesa, propina, QR, caja..." className="min-w-0 flex-1 w-full bg-transparent min-h-[44px] text-sm outline-none"/>
       {search&&<button type="button" aria-label="Limpiar búsqueda del manual" onClick={()=>setSearch('')} className="min-w-[44px] min-h-[44px] grid place-items-center"><X className="w-4 h-4"/></button>}
     </div>
     <label className="flex items-center gap-2 text-xs font-medium min-h-[44px]"><input type="checkbox" checked={ownRoleOnly} onChange={e=>setOwnRoleOnly(e.target.checked)} className="w-5 h-5 accent-[#B98716] shrink-0"/> Solo funciones de mi perfil ({ROLE_NAMES[role]})</label>
     <div className="flex flex-wrap gap-2" aria-label="Temas del manual">
       {(['all',...Object.keys(HELP_CATEGORIES)] as (HelpCategory|'all')[]).map(cat=><button key={cat} type="button" aria-pressed={category===cat} onClick={()=>setCategory(cat)} className={'min-h-[44px] px-3 py-2 rounded-xl text-xs font-semibold border '+(category===cat?'bg-[#FFD768] border-[#FFD768] text-[#1C1917]':'bg-white dark:bg-[#26221E] border-[#E7DFD1] dark:border-[#35302A]')}>{cat==='all'?'Todos':HELP_CATEGORIES[cat]}</button>)}
     </div>
     <p role="status" className="text-xs text-[#625B53] dark:text-[#BFB7AC]">{topics.length} {topics.length===1?'guía disponible':'guías disponibles'}</p>
   </div>
   <div className="space-y-3">
    {(Object.keys(HELP_CATEGORIES) as HelpCategory[]).map(cat=>{
      const group=topics.filter(t=>t.category===cat);if(!group.length)return null;
      return <section key={cat} className="space-y-2">
        <h4 className="text-xs font-bold uppercase tracking-wide text-[#625B53] dark:text-[#BFB7AC]">{HELP_CATEGORIES[cat]}</h4>
        {group.map(topic=>{
          const open=expanded.includes(topic.id);
          const access=allowed(topic);
          return <article key={topic.id} id={'help-topic-'+topic.id} className="scroll-mt-4 rounded-xl border border-[#E7DFD1] dark:border-[#35302A] bg-white dark:bg-[#26221E] min-w-0">
            <button type="button" aria-expanded={open} aria-controls={'help-body-'+topic.id} onClick={()=>toggle(topic.id)} className="w-full text-left flex items-start gap-3 p-3 min-h-[44px]">
              <span className="flex-1 min-w-0 break-words"><span className="block text-sm font-semibold">{topic.title}</span><span className="block text-xs mt-1 text-[#625B53] dark:text-[#BFB7AC]">{topic.summary}</span></span>
              <ChevronDown className={'w-5 h-5 shrink-0 mt-1 transition-transform '+(open?'rotate-180':'')}/>
            </button>
            {open&&<div id={'help-body-'+topic.id} className="px-3 pb-4 space-y-3">
              <p className="text-[11px] text-[#625B53] dark:text-[#BFB7AC]">Perfiles: {topic.ownerOnly?'Propietario':topic.roles.map(r=>ROLE_NAMES[r]).join(', ')}</p>
              <ol className="space-y-2.5">{topic.steps.map((step,i)=><li key={i} className="flex items-start gap-2 text-xs leading-relaxed"><span aria-hidden="true" className="w-6 h-6 rounded-full bg-[#FDF0CF] text-[#775307] font-bold grid place-items-center shrink-0">{i+1}</span><span className="pt-0.5 min-w-0 break-words">{step}</span></li>)}</ol>
              {topic.tip&&<div className="flex items-start gap-2 rounded-lg bg-[#FDF6E7] dark:bg-[#30271B] p-3 text-xs leading-relaxed"><CheckCircle2 className="w-4 h-4 shrink-0 text-[#9A6B06] dark:text-[#FFD768]"/><p><strong>Ten en cuenta:</strong> {topic.tip}</p></div>}
              {!access&&<p className="text-xs text-[#625B53] dark:text-[#BFB7AC]">Esta función requiere otro perfil o permiso. Puedes consultar la guía, pero no acceder directamente.</p>}
              {access&&(topic.section||(topic.target&&onNavigate))&&<button type="button" onClick={()=>topic.section?onSectionChange(topic.section):topic.target&&onNavigate?.(topic.target)} className="w-full min-h-[44px] flex items-center justify-center gap-2 rounded-xl bg-[#FFD768] text-[#1C1917] text-xs font-bold px-3 py-2">Ir a la función <ArrowRight className="w-4 h-4 shrink-0"/></button>}
            </div>}
          </article>;
        })}
      </section>;
    })}
    {!topics.length&&<div className="rounded-xl border border-[#E7DFD1] dark:border-[#35302A] p-4 text-center text-xs"><p>No encontramos guías con estos filtros.</p><button type="button" className="underline min-h-[44px] font-semibold" onClick={()=>{setSearch('');setCategory('all');setOwnRoleOnly(false);}}>Mostrar todas las guías</button></div>}
   </div>
 </section>;
}
