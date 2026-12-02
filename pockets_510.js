/* PFC/PPC 5.0.10 — Cofrinhos. Reserva e resgate nao mexem no saldo bancario total. */
(()=>{'use strict';
const sb=window.PFC_SB,cfg=window.PFC_CONFIG,$=id=>document.getElementById(id);
const fmt=n=>Number(n||0).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const today=()=>{const d=new Date();return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');};
let pockets=[],accounts=[],events=[],balances=new Map(),pocketBalances=new Map(),owner=null,seq=0,busy=false;
const historyPageSize=100;
let historyPage=0,historyCount=0,historySeq=0,historyReversed=new Set();
function currentYear(){return new Date().getFullYear();}
function setupHistoryFilters(){
 const month=$('p510HistoryMonth'),year=$('p510HistoryYear');if(!month||!year)return;
 month.value=String(new Date().getMonth()+1).padStart(2,'0');
 const y=currentYear();year.replaceChildren();for(let n=y+1;n>=y-15;n--)year.add(new Option(String(n),String(n)));year.value=String(y);
}
function historyPeriod(){
 const month=$('p510HistoryMonth')?.value||String(new Date().getMonth()+1).padStart(2,'0');
 const year=Number($('p510HistoryYear')?.value||currentYear());
 const start=month==='all'?`${year}-01-01`:`${year}-${month}-01`;
 const end=month==='all'?`${year+1}-01-01`:new Date(Date.UTC(year,Number(month),1)).toISOString().slice(0,10);
 return {start,end};
}
function updatePocketFilter(){
 const el=$('p510HistoryPocket');if(!el)return;const chosen=el.value;
 el.replaceChildren(new Option('Todos os cofrinhos',''));pockets.forEach(p=>el.add(new Option(p.name,p.id)));if([...el.options].some(x=>x.value===chosen))el.value=chosen;
}
function showHistory(){
 const body=$('p510Events');if(!body)return;const pocketMap=new Map(pockets.map(p=>[p.id,p]));
 body.innerHTML=events.map(e=>{const p=pocketMap.get(e.pocket_id);const eligible=e.created_by===owner&&e.kind!=='reversal'&&!historyReversed.has(e.id);
 const label=({deposit:'Aporte',withdrawal:'Resgate',yield:'Rendimento',reversal:'Estorno'})[e.kind]||'Operação';
 const date=String(e.occurred_on||'');const dateBr=/^\d{4}-\d{2}-\d{2}$/.test(date)?date.slice(8,10)+'/'+date.slice(5,7)+'/'+date.slice(0,4):date;
 return `<tr><td>${esc(dateBr)}</td><td>${esc(p?.name||'Cofrinho')}</td><td>${esc(label)}</td><td class="right">${Number(e.amount_delta)>0?'+':'−'} ${fmt(Math.abs(Number(e.amount_delta)))}</td><td>${eligible?`<button class="outline-btn bank509-mini" data-p510-reverse="${esc(e.id)}" type="button">Estornar</button>`:''}</td></tr>`;}).join('')||'<tr><td colspan="5">Nenhuma movimentação encontrada para os filtros selecionados.</td></tr>';
 const pages=Math.max(1,Math.ceil(historyCount/historyPageSize));
 if($('p510HistorySummary'))$('p510HistorySummary').textContent=`${historyCount} movimentação(ões) no período selecionado.`;
 if($('p510HistoryPage'))$('p510HistoryPage').textContent=`Página ${historyPage+1} de ${pages}`;
 if($('p510HistoryPrev'))$('p510HistoryPrev').disabled=historyPage===0;
 if($('p510HistoryNext'))$('p510HistoryNext').disabled=historyPage+1>=pages;
}
async function loadHistory(){
 const token=++historySeq;const requestOwner=owner;
 if(!requestOwner||!cfg?.householdId)return;
 const {start,end}=historyPeriod();const kind=$('p510HistoryKind')?.value||'';const pocket=$('p510HistoryPocket')?.value||'';
 if($('p510HistorySummary'))$('p510HistorySummary').textContent='Consultando movimentações…';
 try{
  let query=sb.from('pfc510_pocket_events').select('id,pocket_id,kind,amount_delta,occurred_on,note,created_by,reverses_event_id,created_at',{count:'exact'})
   .eq('household_id',cfg.householdId).gte('occurred_on',start).lt('occurred_on',end);
  if(kind)query=query.eq('kind',kind);if(pocket)query=query.eq('pocket_id',pocket);
  const result=await query.order('occurred_on',{ascending:false}).order('created_at',{ascending:false}).range(historyPage*historyPageSize,(historyPage+1)*historyPageSize-1);
  if(result.error)throw result.error;if(token!==historySeq||requestOwner!==owner)return;
  historyCount=result.count||0;
  if(historyPage>0&&historyPage*historyPageSize>=historyCount){historyPage=Math.max(0,Math.ceil(historyCount/historyPageSize)-1);return void loadHistory();}
  const rows=result.data||[];const ids=rows.filter(x=>x.kind!=='reversal').map(x=>x.id);
  let reversed=new Set();
  if(ids.length){const found=await sb.from('pfc510_pocket_events').select('reverses_event_id').eq('household_id',cfg.householdId).in('reverses_event_id',ids);
    if(found.error)throw found.error;if(token!==historySeq||requestOwner!==owner)return;reversed=new Set((found.data||[]).map(x=>x.reverses_event_id));}
  events=rows;historyReversed=reversed;showHistory();
 }catch(error){if(token===historySeq){events=[];historyCount=0;showHistory();if($('p510HistorySummary'))$('p510HistorySummary').textContent='Erro ao consultar histórico: '+(error.message||String(error));}}
}

function info(msg,error=false){const e=$('p510Status');if(e){e.textContent=msg;e.classList.toggle('bank509-error',error);}}
// Mostra a recusa perto do formulario de operacao, sem depender da mensagem no topo da pagina.
function operationFeedback(msg){const form=$('p510Operation');if(!form)return;let el=$('p510OperationFeedback');if(!el){el=document.createElement('p');el.id='p510OperationFeedback';el.setAttribute('role','alert');el.setAttribute('aria-live','assertive');el.style.cssText='margin:6px 0 0;font-weight:600;white-space:normal;';form.appendChild(el);}el.textContent=msg||'';el.classList.toggle('bank509-error',Boolean(msg));el.hidden=!msg;}

function name(a){return `${a.bank_name} · ${a.account_label}`;}
function wallet(p){return Number(pocketBalances.get(p.id)||0);}
function renderOptions(id,rows,placeholder){const el=$(id);if(!el)return;const old=el.value;el.replaceChildren(new Option(placeholder,''));rows.forEach(r=>el.add(new Option(r.display,r.id)));if([...el.options].some(o=>o.value===old))el.value=old;}
function reset(){++seq;++historySeq;historyPage=0;historyCount=0;historyReversed=new Set();owner=null;pockets=[];events=[];accounts=[];balances=new Map();pocketBalances=new Map();if($('p510List'))$('p510List').innerHTML='';if($('p510Events'))$('p510Events').innerHTML='';info('Entre para consultar os cofrinhos.');}
async function load(){const user=window.PFC_CURRENT_USER;if(!user?.id||!cfg?.householdId)return;const token=++seq;owner=user.id;info('Atualizando reservas…');try{
const [a,p,b,pb]=await Promise.all([
 sb.from('pfc_financial_accounts').select('id,bank_name,account_label,scope,active,opening_date').eq('household_id',cfg.householdId),
 sb.from('pfc510_pockets').select('id,account_id,name,goal_amount,active,created_by,created_at').eq('household_id',cfg.householdId).order('created_at',{ascending:true}),
 sb.rpc('pfc510_balances',{p_household:cfg.householdId}),
 sb.rpc('pfc510_pocket_balances',{p_household:cfg.householdId})
]);for(const x of [a,p,b,pb])if(x.error)throw x.error;if(token!==seq||owner!==user.id)return;
accounts=a.data||[];pockets=p.data||[];balances=new Map((b.data||[]).map(x=>[x.account_id,x]));pocketBalances=new Map((pb.data||[]).map(x=>[x.pocket_id,Number(x.reserved_amount)]));render();await loadHistory();if(token===seq)info('Cofrinhos atualizados.');
}catch(error){if(token===seq)info('Falha ao carregar: '+(error.message||String(error)),true);}}
function render(){const visible=accounts.filter(a=>a.active);renderOptions('p510Account',visible.map(a=>({id:a.id,display:name(a)})),'Selecione a conta');renderOptions('p510Pocket',pockets.filter(p=>p.active).map(p=>({id:p.id,display:`${p.name} · ${name(accounts.find(a=>a.id===p.account_id)||{bank_name:'Conta',account_label:''})}`})),'Selecione o cofrinho');
updatePocketFilter();const vals=[...balances.values()];$('p510BankTotal').textContent=fmt(vals.reduce((s,b)=>s+Number(b.bank_balance),0));$('p510ReservedTotal').textContent=fmt(vals.reduce((s,b)=>s+Number(b.reserved_balance),0));$('p510AvailableTotal').textContent=fmt(vals.reduce((s,b)=>s+Number(b.available_balance),0));
$('p510List').innerHTML=pockets.length?pockets.map(p=>{const a=accounts.find(a=>a.id===p.account_id);const v=wallet(p),goal=Number(p.goal_amount||0),pct=goal?Math.min(100,Math.max(0,100*v/goal)):0;
return `<div class="p510-pocket"><div class="p510-pocket-top"><div><strong>${esc(p.name)}</strong><small>${esc(a?name(a):'Conta')} · ${a?.scope==='family'?'Familiar':'Privado'}</small></div><b>${fmt(v)}</b></div>${goal?`<div class="p510-meter"><i style="width:${pct}%"></i></div><small>${Math.round(pct)}% da meta de ${fmt(goal)}</small>`:'<small>Reserva sem meta definida</small>'}</div>`;}).join(''):'<p class="muted">Nenhum cofrinho cadastrado.</p>';

}
async function rpc(fn,args,msg){if(busy)return false;busy=true;if(fn==='pfc510_pocket_operation')operationFeedback('');info('Registrando operação…');try{const {error}=await sb.rpc(fn,args);if(error)throw error;await load();info(msg);window.dispatchEvent(new CustomEvent('pfc:bank-change'));return true;}catch(error){const detail=error?.message||String(error);const message='Operação não concluída: '+detail;info(message,true);if(fn==='pfc510_pocket_operation')operationFeedback(message);return false;}finally{busy=false;}}
$('p510Create')?.addEventListener('submit',async evt=>{evt.preventDefault();const f=evt.currentTarget,d=new FormData(f),account=accounts.find(a=>a.id===d.get('account_id'));if(!account)return info('Selecione uma conta.',true);const goal=d.get('goal_amount')?Number(d.get('goal_amount')):null;if(!confirm(`Criar cofrinho “${d.get('name')}” em ${name(account)}? O saldo inicial nao sera alterado.`))return;
const success=await rpc('pfc510_create_pocket',{p_account:account.id,p_name:d.get('name'),p_goal:goal},'Cofrinho cadastrado.');if(success)f.reset();});
$('p510Operation')?.addEventListener('submit',async evt=>{evt.preventDefault();const d=new FormData(evt.currentTarget),p=pockets.find(p=>p.id===d.get('pocket_id'));if(!p)return info('Selecione um cofrinho.',true);const op=d.get('kind'),amount=Number(d.get('amount'));const label=({deposit:'guardar',withdrawal:'resgatar',yield:'creditar rendimento de'})[op];if(!confirm(`Confirmar ${label} ${fmt(amount)} no cofrinho “${p.name}”? ${op==='yield'?'Este rendimento AUMENTA o saldo bancario.':'Aporte ou resgate nao altera o patrimonio total.'}`))return;
await rpc('pfc510_pocket_operation',{p_pocket:p.id,p_kind:op,p_amount:amount,p_date:d.get('occurred_on'),p_note:d.get('note')||''},'Operação registrada e auditada.');});
$('p510Events')?.addEventListener('click',evt=>{const el=evt.target.closest('[data-p510-reverse]');if(!el)return;const why=prompt('Motivo do estorno (5 a 250 caracteres):');if(!why)return;void rpc('pfc510_reverse_event',{p_event:el.dataset.p510Reverse,p_reason:why},'Estorno auditado concluído.');});
$('p510Refresh')?.addEventListener('click',()=>void load());
for(const id of ['p510HistoryMonth','p510HistoryYear','p510HistoryKind','p510HistoryPocket'])$(id)?.addEventListener('change',()=>{historyPage=0;void loadHistory();});
$('p510HistoryPrev')?.addEventListener('click',()=>{if(historyPage>0){historyPage--;void loadHistory();}});
$('p510HistoryNext')?.addEventListener('click',()=>{if((historyPage+1)*historyPageSize<historyCount){historyPage++;void loadHistory();}});

window.addEventListener('pfc:ready',()=>{setupHistoryFilters();if($('p510Date'))$('p510Date').value=today();void load();});
window.addEventListener('pfc:navigate',evt=>{if(evt.detail?.view==='pockets')void load();});
window.addEventListener('pfc:bank-change',()=>{if(document.getElementById('view-pockets')?.classList.contains('active'))void load();});
sb?.auth?.onAuthStateChange(event=>{if(event==='SIGNED_OUT')reset();});
})();
