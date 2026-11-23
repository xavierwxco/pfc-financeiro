/* PFC/PPC 5.0.9 — contas digitais (modulo isolado). SQL via RPCs auditadas. */
(()=>{'use strict';
const sb=window.PFC_SB, config=window.PFC_CONFIG, $=id=>document.getElementById(id);
const brl=n=>Number(n||0).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const localDate=()=>{const d=new Date();return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;};
let accounts=[],movements=[],transfers=[],audit=[],serverBalances=new Map(),requestId=0,sessionUser=null,busy=false;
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
function clear(){requestId++;sessionUser=null;accounts=[];movements=[];transfers=[];audit=[];serverBalances=new Map();if($('bank509Accounts'))$('bank509Accounts').innerHTML='';if($('bank509Movements'))$('bank509Movements').innerHTML='';status('Entre para consultar suas contas.');}
async function load(){const user=window.PFC_CURRENT_USER;if(!user?.id||!config?.householdId)return;const req=++requestId;sessionUser=user.id;status('Consultando contas e extratos…');try{
const [a,m,t,h,b]=await Promise.all([
 sb.from('pfc_financial_accounts').select('id,household_id,scope,owner_user_id,manager_user_id,bank_name,account_label,opening_balance,opening_date,active').eq('household_id',config.householdId).order('created_at'),
 sb.from('pfc_account_movements').select('id,account_id,movement_date,kind,amount_delta,description,category,transfer_id,reverses_movement_id,created_by').eq('household_id',config.householdId).order('movement_date',{ascending:false}).limit(1500),
 sb.from('pfc_account_transfers').select('id,from_account_id,to_account_id,amount,transferred_on,note,reversed_at').eq('household_id',config.householdId).order('transferred_on',{ascending:false}).limit(200),
 sb.from('pfc_account_audit').select('id,action,created_at').eq('household_id',config.householdId).order('created_at',{ascending:false}).limit(12),
 sb.rpc('pfc509_account_balances',{p_household:config.householdId})
]);for(const v of [a,m,t,h,b])if(v.error)throw v.error;if(req!==requestId||sessionUser!==user.id)return;
accounts=a.data||[];movements=m.data||[];transfers=t.data||[];audit=h.data||[];serverBalances=new Map((b.data||[]).map(x=>[x.account_id,Number(x.current_balance)]));render();status('Dados atualizados.');
}catch(e){if(req===requestId)status('Erro ao consultar contas: '+(e.message||String(e)),true);}}
function optionList(sel,opts,placeholder){if(!sel)return;const prev=sel.value;sel.replaceChildren();if(placeholder){const op=new Option(placeholder,'');sel.add(op);}opts.forEach(a=>sel.add(new Option(acctName(a),a.id)));if([...sel.options].some(x=>x.value===prev))sel.value=prev;}
function render(){const family=accounts.filter(a=>a.scope==='family'),personal=accounts.filter(a=>a.scope==='personal');$('bank509FamilyTotal').textContent=brl(family.reduce((s,a)=>s+balance(a),0));$('bank509PersonalTotal').textContent=brl(personal.reduce((s,a)=>s+balance(a),0));$('bank509AccountCount').textContent=String(accounts.length);
$('bank509Accounts').innerHTML=accounts.length?accounts.map(a=>`<div class="bank509-account"><div><strong>${esc(acctName(a))}</strong><small>${a.scope==='family'?'Família':'Pessoal'} · ${a.manager_user_id===sessionUser?'Você é responsável':'Responsável: outro membro'} · Saldo inicial em ${esc(a.opening_date)}</small></div><div class="bank509-amount">${brl(balance(a))}</div></div>`).join(''):'<p class="muted">Nenhuma conta cadastrada. Inicie pelo saldo real de abertura.</p>';
const eligible=accounts.filter(a=>a.active);for(const id of ['bank509MovementAccount','bank509From','bank509To','bank509Filter'])optionList($(id),eligible,id==='bank509Filter'?'Todas as contas':id==='bank509To'?'Selecione destino':'Selecione conta');
const filter=$('bank509Filter')?.value||'';const visible=movements.filter(m=>!filter||m.account_id===filter);
$('bank509Movements').innerHTML=visible.length?visible.slice(0,100).map(m=>{const a=accounts.find(a=>a.id===m.account_id);const own=m.created_by===sessionUser;const reversible=own&&(m.kind==='credit'||m.kind==='debit')&&!movements.some(x=>x.reverses_movement_id===m.id);const signed=Number(m.amount_delta)>=0;return `<tr><td>${esc(m.movement_date)}</td><td>${esc(a?acctName(a):'Conta')}</td><td>${esc(m.description)}<small>${esc(m.category||m.kind)}</small></td><td class="right ${signed?'amount-in':'amount-out'}">${signed?'+':'−'} ${brl(Math.abs(Number(m.amount_delta)))}</td><td>${reversible?`<button type="button" class="outline-btn bank509-mini" data-bank-reverse="${m.id}">Estornar</button>`:''}</td></tr>`;}).join(''):'<tr><td colspan="5">Nenhuma movimentação.</td></tr>';
$('bank509Transfers').innerHTML=transfers.length?transfers.slice(0,50).map(t=>{const f=accounts.find(a=>a.id===t.from_account_id),to=accounts.find(a=>a.id===t.to_account_id);return `<tr><td>${esc(t.transferred_on)}</td><td>${esc(f?acctName(f):'Conta de origem')}</td><td>${esc(to?acctName(to):'Conta de destino')}</td><td class="right">${brl(t.amount)}</td><td>${t.reversed_at?'Estornado':`<button class="outline-btn bank509-mini" type="button" data-bank-transfer-reverse="${t.id}">Estornar</button>`}</td></tr>`;}).join(''):'<tr><td colspan="5">Nenhum PIX registrado por você.</td></tr>';
$('bank509Audit').textContent=audit.length?audit.map(a=>`${a.action} · ${new Date(a.created_at).toLocaleString('pt-BR')}`).join(' | '):'Nenhuma operação auditada nesta sessão.';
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
$('bank509Filter')?.addEventListener('change',render);$('bank509Refresh')?.addEventListener('click',()=>void load());
window.addEventListener('pfc:ready',()=>{for(const id of ['bank509OpeningDate','bank509MovementDate','bank509TransferDate'])if($(id))$(id).value=localDate();void load();});
window.addEventListener('pfc:navigate',e=>{if(e.detail?.view==='bank-accounts')void load();});
sb?.auth?.onAuthStateChange(event=>{if(event==='SIGNED_OUT')clear();});
})();
