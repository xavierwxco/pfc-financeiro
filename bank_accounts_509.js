/* PFC/PPC 5.0.9 — contas digitais (modulo isolado). SQL via RPCs auditadas. */
(()=>{'use strict';
const sb=window.PFC_SB, config=window.PFC_CONFIG, $=id=>document.getElementById(id);
const brl=n=>Number(n||0).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const localDate=()=>{const d=new Date();return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;};
let accounts=[],movements=[],transfers=[],audit=[],auditTotal=0,statementTotal=0,reversedIds=new Set(),serverBalances=new Map(),requestId=0,auditRequestId=0,sessionUser=null,busy=false;
const dateNow=new Date();
const auditFilter={year:dateNow.getFullYear(),month:String(dateNow.getMonth()+1).padStart(2,'0'),action:'',page:0};
const AUDIT_PAGE_SIZE=100;
const STATEMENT_PAGE_SIZE=100;
const statementFilter={year:dateNow.getFullYear(),month:String(dateNow.getMonth()+1).padStart(2,'0'),page:0};
function statementQuery(){
 const y=statementFilter.year,m=statementFilter.month;
 const from=m==='all'?`${y}-01-01`:`${y}-${m}-01`;
 const end=m==='all'?`${y+1}-01-01`:(Number(m)===12?`${y+1}-01-01`:`${y}-${String(Number(m)+1).padStart(2,'0')}-01`);
 let q=sb.from('pfc_account_movements')
  .select('id,account_id,movement_date,kind,amount_delta,description,category,transfer_id,reverses_movement_id,created_by',{count:'exact'})
  .eq('household_id',config.householdId).gte('movement_date',from).lt('movement_date',end);
 const acct=$('bank509Filter')?.value||'';
 if(acct)q=q.eq('account_id',acct);
 return q.order('movement_date',{ascending:false}).order('id',{ascending:false})
  .range(statementFilter.page*STATEMENT_PAGE_SIZE,(statementFilter.page+1)*STATEMENT_PAGE_SIZE-1);
}
function initializeStatementFilters(){
 const y=$('bank509StatementYear'),m=$('bank509StatementMonth');if(!y||!m)return;
 const current=new Date().getFullYear();
 y.innerHTML=Array.from({length:Math.max(1,current-2016+1)},(_,i)=>current-i)
   .map(v=>`<option value="${v}">${v}</option>`).join('');
 y.value=String(statementFilter.year);m.value=statementFilter.month;
}
function statementSummary(){
 const summary=$('bank509StatementSummary');
 if(summary)summary.textContent=`${statementTotal} movimentação(ões) no período · ${movements.length} exibida(s)`;
 const prev=$('bank509StatementPrev'),next=$('bank509StatementNext'),page=$('bank509StatementPage');
 if(prev)prev.disabled=statementFilter.page===0;
 if(next)next.disabled=(statementFilter.page+1)*STATEMENT_PAGE_SIZE>=statementTotal;
 if(page)page.textContent=`Página ${statementFilter.page+1} de ${Math.max(1,Math.ceil(statementTotal/STATEMENT_PAGE_SIZE))}`;
}
const auditLabels={
 pocket_yield:'Rendimento creditado',pocket_deposit:'Depósito no cofrinho',
 pocket_created:'Cofrinho criado',pocket_reversed:'Operação de cofrinho estornada',
 pocket_withdraw:'Resgate do cofrinho',pocket_withdrawal:'Resgate do cofrinho',
 movement_created:'Movimentação registrada',movement_reversed:'Movimentação estornada',
 account_created:'Conta digital cadastrada',transfer_created:'Transferência registrada',
 transfer_reversed:'Transferência estornada',pocket_closed:'Cofrinho encerrado'
};
function auditBounds(){
 const y=auditFilter.year,m=auditFilter.month;
 const start=m==='all'?new Date(y,0,1):new Date(y,Number(m)-1,1);
 const end=m==='all'?new Date(y+1,0,1):new Date(y,Number(m),1);
 return [start.toISOString(),end.toISOString()];
}
function auditQuery(){
 const [start,end]=auditBounds();
 let query=sb.from('pfc_account_audit')
  .select('id,action,created_at',{count:'exact'})
  .eq('household_id',config.householdId)
  .gte('created_at',start).lt('created_at',end);
 if(auditFilter.action)query=query.eq('action',auditFilter.action);
 return query.order('created_at',{ascending:false})
  .range(auditFilter.page*AUDIT_PAGE_SIZE,(auditFilter.page+1)*AUDIT_PAGE_SIZE-1);
}
function renderAudit(){
 const root=$('bank509Audit');if(!root)return;
 if(!audit.length){root.innerHTML='<p class="muted">Nenhuma operação encontrada neste período.</p>';}else{
  root.innerHTML=audit.map(a=>{
   const dt=new Date(a.created_at);
   const valid=!Number.isNaN(dt.getTime());
   const d=valid?dt.toLocaleDateString('pt-BR'):'Data indisponível';
   const t=valid?dt.toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit',second:'2-digit'}):'';
   // Exibir descricoes em portugues; o codigo interno continua no banco, nunca no historico visivel.
   const action=String(a.action||'').trim().toLowerCase();
   const label=auditLabels[action]||'Operação registrada';
   return `<div class="bank518-event"><span class="bank518-dot" aria-hidden="true"></span><div class="bank518-description"><strong>${esc(label)}</strong></div><div class="bank518-datetime"><time>${esc(d)}<br>${esc(t)}</time></div></div>`;
  }).join('');
 }
 const summary=$('bank509AuditSummary');
 if(summary)summary.textContent=`${auditTotal} operação(ões) encontrada(s) · ${audit.length} exibida(s) nesta página`;
 const prev=$('bank509AuditPrev'),next=$('bank509AuditNext'),p=$('bank509AuditPage');
 if(prev)prev.disabled=auditFilter.page===0;
 if(next)next.disabled=(auditFilter.page+1)*AUDIT_PAGE_SIZE>=auditTotal;
 if(p)p.textContent=`Página ${auditFilter.page+1} de ${Math.max(1,Math.ceil(auditTotal/AUDIT_PAGE_SIZE))}`;
}
async function refreshAudit(){
 const user=window.PFC_CURRENT_USER?.id;if(!user||!config?.householdId)return;
 const req=++auditRequestId;const bankReq=requestId;
 const msg=$('bank509AuditSummary');if(msg)msg.textContent='Consultando histórico…';
 try{
  const res=await auditQuery();if(res.error)throw res.error;
  if(req!==auditRequestId||bankReq!==requestId||sessionUser!==user)return;
  audit=res.data||[];auditTotal=res.count||0;renderAudit();
 }catch(e){if(req===auditRequestId&&bankReq===requestId&&sessionUser===user){
  if(msg)msg.textContent='Não foi possível consultar o histórico: '+(e.message||String(e));
 }}
}
function initializeAuditFilters(){
 const y=$('bank509AuditYear'),m=$('bank509AuditMonth');
 if(!y||!m)return;
 y.innerHTML=Array.from({length:Math.max(1,dateNow.getFullYear()-2016+1)},(_,i)=>dateNow.getFullYear()-i)
  .map(v=>`<option value="${v}">${v}</option>`).join('');
 y.value=String(auditFilter.year);m.value=auditFilter.month;
}

function status(msg,bad=false){
 const el=$('bank509Status');
 if(el){el.textContent=msg;el.classList.toggle('bank509-error',bad);}
 const near=$('bank509MovementFeedback');
 if(near && movementFeedbackActive){
  near.textContent=msg;
  near.style.color=bad?'#b42318':'#155e36';
  near.style.background=bad?'#fff1f0':'#effaf2';
  near.style.border='1px solid '+(bad?'#f5b8b4':'#b7e2c4');
  near.hidden=false;
 }
}
function ensureMovementFeedback(){
 const form=$('bank509NewMovement');
 if(!form||$('bank509MovementFeedback'))return;
 const p=document.createElement('p');
 p.id='bank509MovementFeedback';
 p.setAttribute('role','alert');
 p.setAttribute('aria-live','assertive');
 p.hidden=true;
 p.style.cssText='margin:10px 0 0;padding:12px;border-radius:8px;font-weight:600;overflow-wrap:anywhere;';
 form.appendChild(p);
}
let movementFeedbackActive=false;
function acctName(a){return `${a.bank_name} · ${a.account_label}`;}
function balance(a){return Number(serverBalances.get(a.id)??a.opening_balance);}
function clear(){requestId++;auditRequestId++;sessionUser=null;accounts=[];movements=[];transfers=[];audit=[];auditTotal=0;statementTotal=0;reversedIds=new Set();serverBalances=new Map();if($('bank509Accounts'))$('bank509Accounts').innerHTML='';if($('bank509Movements'))$('bank509Movements').innerHTML='';if($('bank509StatementSummary'))$('bank509StatementSummary').textContent='';if($('bank509Audit'))$('bank509Audit').replaceChildren();status('Entre para consultar suas contas.');}
async function load(){const user=window.PFC_CURRENT_USER;if(!user?.id||!config?.householdId)return;const req=++requestId;sessionUser=user.id;status('Consultando contas e extratos…');try{
const [a,m,t,h,b]=await Promise.all([
 sb.from('pfc_financial_accounts').select('id,household_id,scope,owner_user_id,manager_user_id,bank_name,account_label,opening_balance,opening_date,active').eq('household_id',config.householdId).order('created_at'),
 statementQuery(),
 sb.from('pfc_account_transfers').select('id,from_account_id,to_account_id,amount,transferred_on,note,reversed_at').eq('household_id',config.householdId).order('transferred_on',{ascending:false}).limit(200),
 auditQuery(),
 sb.rpc('pfc509_account_balances',{p_household:config.householdId})
]);for(const v of [a,m,t,h,b])if(v.error)throw v.error;if(req!==requestId||sessionUser!==user.id)return;
accounts=a.data||[];movements=m.data||[];statementTotal=m.count||0;transfers=t.data||[];audit=h.data||[];auditTotal=h.count||0;
// Consulta qualquer estorno relacionado às operações da página, mesmo que tenha ocorrido em outro mês.
reversedIds=new Set(movements.filter(x=>x.reverses_movement_id).map(x=>x.reverses_movement_id));
const ids=movements.filter(x=>x.kind==='credit'||x.kind==='debit').map(x=>x.id);
if(ids.length){const reversals=await sb.from('pfc_account_movements').select('reverses_movement_id')
 .eq('household_id',config.householdId).in('reverses_movement_id',ids);
 if(reversals.error)throw reversals.error;
 if(req!==requestId||sessionUser!==user.id)return;
 for(const row of reversals.data||[])if(row.reverses_movement_id)reversedIds.add(row.reverses_movement_id);
}
serverBalances=new Map((b.data||[]).map(x=>[x.account_id,Number(x.current_balance)]));render();status('Dados atualizados.');
}catch(e){if(req===requestId)status('Erro ao consultar contas: '+(e.message||String(e)),true);}}
function optionList(sel,opts,placeholder){if(!sel)return;const prev=sel.value;sel.replaceChildren();if(placeholder){const op=new Option(placeholder,'');sel.add(op);}opts.forEach(a=>sel.add(new Option(acctName(a),a.id)));if([...sel.options].some(x=>x.value===prev))sel.value=prev;}
function render(){const family=accounts.filter(a=>a.scope==='family'),personal=accounts.filter(a=>a.scope==='personal');$('bank509FamilyTotal').textContent=brl(family.reduce((s,a)=>s+balance(a),0));$('bank509PersonalTotal').textContent=brl(personal.reduce((s,a)=>s+balance(a),0));$('bank509AccountCount').textContent=String(accounts.length);
$('bank509Accounts').innerHTML=accounts.length?accounts.map(a=>`<div class="bank509-account"><div><strong>${esc(acctName(a))}</strong><small>${a.scope==='family'?'Família':'Pessoal'} · ${a.manager_user_id===sessionUser?'Você é responsável':'Responsável: outro membro'} · Saldo inicial em ${esc(a.opening_date)}</small></div><div class="bank509-amount">${brl(balance(a))}</div></div>`).join(''):'<p class="muted">Nenhuma conta cadastrada. Inicie pelo saldo real de abertura.</p>';
const eligible=accounts.filter(a=>a.active);for(const id of ['bank509MovementAccount','bank509From','bank509To','bank509Filter'])optionList($(id),eligible,id==='bank509Filter'?'Todas as contas':id==='bank509To'?'Selecione destino':'Selecione conta');
const visible=movements; // Filtragem por conta e competência realizada no Supabase.
$('bank509Movements').innerHTML=visible.length?visible.map(m=>{const a=accounts.find(a=>a.id===m.account_id);const own=m.created_by===sessionUser;const reversible=own&&(m.kind==='credit'||m.kind==='debit')&&!reversedIds.has(m.id);const signed=Number(m.amount_delta)>=0;return `<tr><td>${esc(m.movement_date)}</td><td>${esc(a?acctName(a):'Conta')}</td><td>${esc(m.description)}<small>${esc(m.category||m.kind)}</small></td><td class="right ${signed?'amount-in':'amount-out'}">${signed?'+':'−'} ${brl(Math.abs(Number(m.amount_delta)))}</td><td>${reversible?`<button type="button" class="outline-btn bank509-mini" data-bank-reverse="${m.id}">Estornar</button>`:''}</td></tr>`;}).join(''):'<tr><td colspan="5">Nenhuma movimentação.</td></tr>';
$('bank509Transfers').innerHTML=transfers.length?transfers.slice(0,50).map(t=>{const f=accounts.find(a=>a.id===t.from_account_id),to=accounts.find(a=>a.id===t.to_account_id);return `<tr><td>${esc(t.transferred_on)}</td><td>${esc(f?acctName(f):'Conta de origem')}</td><td>${esc(to?acctName(to):'Conta de destino')}</td><td class="right">${brl(t.amount)}</td><td>${t.reversed_at?'Estornado':`<button class="outline-btn bank509-mini" type="button" data-bank-transfer-reverse="${t.id}">Estornar</button>`}</td></tr>`;}).join(''):'<tr><td colspan="5">Nenhum PIX registrado por você.</td></tr>';
statementSummary();renderAudit();
}
async function rpc(fn,args,success){if(busy)return;busy=true;status('Salvando operação…');try{const {error}=await sb.rpc(fn,args);if(error)throw error;await load();status(success);}catch(e){status('Não foi possível concluir: '+(e.message||String(e)),true);}finally{busy=false;}}
function syncCustomBankField(){
 const select=$('bank509BankSelect'),wrap=$('bank509CustomBankWrap'),input=$('bank509CustomBank');
 if(!select||!wrap||!input)return;
 const custom=select.value==='Outro banco';
 wrap.hidden=!custom;
 wrap.style.display=custom?'flex':'none';
 input.disabled=!custom;
 input.required=custom;
 if(!custom){input.setCustomValidity('');input.value='';}
}
$('bank509BankSelect')?.addEventListener('change',syncCustomBankField);
syncCustomBankField();
$('bank509NewAccount')?.addEventListener('submit',async e=>{
 e.preventDefault();
 const f=e.currentTarget, form=new FormData(f);
 const scope=String(form.get('scope'));
 const selected=String(form.get('bank_name')||'').trim();
 const customInput=$('bank509CustomBank');
 const bank=selected==='Outro banco'?String(customInput?.value||'').trim():selected;
 const label=String(form.get('account_label')||'').trim();
 const opening=Number(form.get('opening_balance'));
 const date=String(form.get('opening_date'));
 if(bank.length<2||bank.length>80){
  if(selected==='Outro banco'&&customInput){customInput.setCustomValidity('Informe um nome de banco entre 2 e 80 caracteres.');customInput.reportValidity();customInput.addEventListener('input',()=>customInput.setCustomValidity(''),{once:true});}
  else status('Nome do banco inválido: utilize entre 2 e 80 caracteres.',true);
  return;
 }
 if(!confirm(`Criar conta ${bank} (${scope==='family'?'familiar':'pessoal'}) com saldo inicial ${brl(opening)} em ${date}? O saldo inicial será histórico, não receita.`))return;
await rpc('pfc509_create_account',{p_household:config.householdId,p_scope:scope,p_bank:bank,p_label:label,p_opening:opening,p_open_date:date},'Conta cadastrada com saldo inicial.');if(!$('bank509Status')?.classList.contains('bank509-error')){f.reset();syncCustomBankField();}});
$('bank509NewMovement')?.addEventListener('submit',async e=>{e.preventDefault();ensureMovementFeedback();movementFeedbackActive=true;const f=e.currentTarget,d=new FormData(f);const amount=Number(d.get('amount'));if(!confirm(`${d.get('kind')==='credit'?'Creditar':'Debitar'} ${brl(amount)}? Não criará lançamento automático no PFC ou PPC.`))return;
await rpc('pfc509_post_movement',{p_account:d.get('account_id'),p_date:d.get('movement_date'),p_kind:d.get('kind'),p_amount:amount,p_description:d.get('description'),p_category:d.get('category')||null},'Movimentação registrada e auditada.');});
$('bank509TransferForm')?.addEventListener('submit',async e=>{e.preventDefault();const d=new FormData(e.currentTarget),amount=Number(d.get('amount'));if(d.get('from_account_id')===d.get('to_account_id')){status('Escolha contas diferentes.',true);return;}if(!confirm(`Transferir ${brl(amount)} entre as contas selecionadas? Não é receita ou despesa.`))return;
await rpc('pfc509_transfer',{p_from:d.get('from_account_id'),p_to:d.get('to_account_id'),p_date:d.get('transferred_on'),p_amount:amount,p_note:d.get('note')||''},'PIX interno registrado nas duas contas.');});
$('bank509Movements')?.addEventListener('click',e=>{const btn=e.target.closest('[data-bank-reverse]');if(!btn)return;const reason=prompt('Motivo do estorno (mínimo de 5 caracteres):');if(!reason)return;void rpc('pfc509_reverse_movement',{p_movement:btn.dataset.bankReverse,p_reason:reason},'Movimentação estornada com registro de auditoria.');});
$('bank509Transfers')?.addEventListener('click',e=>{const btn=e.target.closest('[data-bank-transfer-reverse]');if(!btn)return;const reason=prompt('Motivo do estorno do PIX (mínimo de 5 caracteres):');if(!reason)return;void rpc('pfc509_reverse_transfer',{p_transfer:btn.dataset.bankTransferReverse,p_reason:reason},'PIX estornado nas duas contas.');});
$('bank509Filter')?.addEventListener('change',()=>{statementFilter.page=0;void load();});
for(const [id,key] of [['bank509StatementMonth','month'],['bank509StatementYear','year']]){
 $(id)?.addEventListener('change',()=>{statementFilter[key]=key==='year'?Number($(id).value):$(id).value;statementFilter.page=0;void load();});
}
$('bank509StatementPrev')?.addEventListener('click',()=>{if(statementFilter.page===0)return;statementFilter.page--;void load();});
$('bank509StatementNext')?.addEventListener('click',()=>{if((statementFilter.page+1)*STATEMENT_PAGE_SIZE>=statementTotal)return;statementFilter.page++;void load();});
$('bank509Refresh')?.addEventListener('click',()=>void load());
for(const [id,key] of [['bank509AuditMonth','month'],['bank509AuditYear','year'],['bank509AuditAction','action']]){
 $(id)?.addEventListener('change',()=>{
  auditFilter[key]=key==='year'?Number($(id).value):$(id).value;
  auditFilter.page=0;void refreshAudit();
 });
}
$('bank509AuditPrev')?.addEventListener('click',()=>{
 if(auditFilter.page===0)return;auditFilter.page--;void refreshAudit();
});
$('bank509AuditNext')?.addEventListener('click',()=>{
 if((auditFilter.page+1)*AUDIT_PAGE_SIZE>=auditTotal)return;auditFilter.page++;void refreshAudit();
});
initializeAuditFilters();
initializeStatementFilters();
window.addEventListener('pfc:ready',()=>{for(const id of ['bank509OpeningDate','bank509MovementDate','bank509TransferDate'])if($(id))$(id).value=localDate();void load();});
window.addEventListener('pfc:navigate',e=>{if(e.detail?.view==='bank-accounts')void load();});
sb?.auth?.onAuthStateChange(event=>{if(event==='SIGNED_OUT')clear();});
})();
