import { updateTools, useTools } from '@/app/deviceTools';
import { useUI } from '@/app/ui';

const badges=['☕','🍕','🛒','🏠','🚊','🚙','✈️','🎬','💊','📦','💳','💼'];
export function MerchantBadge({name}:{name:string}){
  const {merchantBadges}=useTools();
  const {toast}=useUI();
  const key=name.trim().toLowerCase();
  function save(icon:string){
    const next={...merchantBadges};
    if(icon) next[key]=icon;
    else delete next[key];
    try {updateTools({merchantBadges:next});}
    catch {toast('Could not save icon on this device.',{tone:'error'});}
  }
  return <details className="merchant-editor">
    <summary>Icon for {name}</summary>
    <div className="flex flex-wrap">
      {badges.map(icon=><button key={icon} className="chip" aria-pressed={merchantBadges?.[key]===icon} onClick={()=>save(icon)}>{icon}</button>)}
      <button className="chip" onClick={()=>save('')}>Initials</button>
    </div>
    <p className="muted">Applies to this name on this device.</p>
  </details>;
}
