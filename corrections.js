(()=>{'use strict';
const C=window.PFC_CONFIG, sb=window.PFC_SB;
if(!C||!sb){console.error('PFC Correções: dependências ausentes');return;}
const $=id=>document.getElementById(id);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const brl=n=>new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(Number(n||0));
const users=C.members||{};
// Filtro exclusivo da lista de correcoes: nao altera os filtros do Dashboard/Extrato.
const now=new Date();
const selection={year:now.getFullYear(),month:String(now.getMonth()+1).padStart(2,'0'),type:'all'};
let manual=[], currentUserId=null, busy=false, protectedRecurringIds=new Set();
const container=$('view-transactions');if(!container){console.error('PFC Correções: área de lançamentos ausente');return;}
const existing=$('editPanel');if(existing)existing.remove();
const panel=document.createElement('article');panel.className='panel';panel.id='editPanel';panel.style.marginTop='16px';
panel.innerHTML=`<div class="panel-head"><div><h2>Corrigir lançamentos manuais</h2><p>Os dois veem os lançamentos, mas cada pessoa edita somente os que cadastrou. Pagamentos de cartões não são editáveis aqui.</p></div><button type="button" class="outline-btn" id="editRefresh">Atualizar lista</button></div><div class="pfc-correction-filters" style="display:flex;gap:12px;flex-wrap:wrap;align-items:end;margin:16px 0 12px"><label style="min-width:165px;flex:1 1 165px">Mês<select id="editMonthFilter" aria-label="Filtrar correções por mês"><option value="all">Ano inteiro</option>${Array.from({length:12},(_,i)=>{const m=String(i+1).padStart(2,'0');return `<option value="${m}">${new Intl.DateTimeFormat('pt-BR',{month:'long'}).format(new Date(2020,i,1))}</option>`}).join('')}</select></label><label style="min-width:110px;flex:0 1 150px">Ano<select id="editYearFilter" aria-label="Filtrar correções por ano">${Array.from({length:Math.max(1,now.getFullYear()-2017+2)},(_,i)=>now.getFullYear()+1-i).map(y=>`<option value="${y}">${y}</option>`).join('')}</select></label><label style="min-width:155px;flex:1 1 155px">Tipo<select id="editTypeFilter" aria-label="Filtrar correções por tipo"><option value="all">Todos</option><option value="income">Receitas</option><option value="expense">Despesas</option></select></label></div><p id="editMessage" role="status" aria-live="polite"></p><div class="table-scroll"><table><thead><tr><th>DATA</th><th>DESCRIÇÃO</th><th>CADASTRADO POR</th><th>QUEM PAGOU</th><th class="right">VALOR</th><th>SITUAÇÃO / AÇÃO</th></tr></thead><tbody id="editRows"></tbody></table></div><details style="margin-top:18px"><summary>Histórico das alterações</summary><div id="editHistory"></div></details>`;
container.appendChild(panel);
$('editMonthFilter').value=selection.month;
$('editYearFilter').value=String(selection.year);
$('editTypeFilter').value=selection.type;
const prevModal=$('editModal');if(prevModal)prevModal.remove();
const overlay=document.createElement('div');overlay.className='modal-backdrop';overlay.id='editModal';
overlay.innerHTML=`<form class="modal" id="editForm"><div class="modal-head"><h2>Corrigir lançamento manual</h2><button type="button" id="editClose" class="close-btn">×</button></div><input name="id" type="hidden"><label>Descrição<input name="description" required maxlength="200"></label><div class="form-row"><label>Valor (R$)<input name="amount" type="number" min="0.01" step="0.01" required></label><label>Data<input name="transaction_date" type="date" required></label></div><div class="form-row"><label>Tipo<select name="type"><option value="expense">Despesa</option><option value="income">Receita</option></select></label><label>Classificação<select name="expense_scope"><option value="common">Comum (50/50)</option><option value="individual">Individual</option></select></label></div><div class="form-row"><label>Categoria<input name="category" required maxlength="100"></label><label>Quem pagou<select name="person_user_id"></select></label></div><p role="alert" id="editError" style="color:#b42318;white-space:pre-wrap"></p><div class="modal-actions"><button type="button" class="outline-btn" id="editCancel">Cancelar</button><button type="submit" class="primary-btn" id="editSave">Salvar correção</button></div></form>`;
document.body.appendChild(overlay);
const form=$('editForm');
form.elements.namedItem('person_user_id').innerHTML=Object.entries(users).map(([id,name])=>`<option value="${esc(id)}">${esc(name)}</option>`).join('');
const val=name=>form.elements.namedItem(name);
const close=()=>overlay.classList.remove('open');
$('editClose').onclick=close;$('editCancel').onclick=close;
overlay.addEventListener('click',e=>{if(e.target===overlay)close();});
val('type').addEventListener('change',()=>{if(val('type').value==='income')val('expense_scope').value='individual';});
async function refresh(){
 if(busy)return;
 busy=true;const button=$('editRefresh');button.disabled=true;
 $('editMessage').textContent='Atualizando lançamentos...';
 try{
  const auth=await sb.auth.getUser();if(auth.error)throw auth.error;
  currentUserId=auth.data.user?.id||null;
  if(!currentUserId){manual=[];$('editRows').innerHTML='';$('editMessage').textContent='Entre na sua conta para visualizar os lançamentos.';return;}
  const start=selection.month==='all'
   ? `${selection.year}-01-01` : `${selection.year}-${selection.month}-01`;
  const end=selection.month==='all'
   ? `${selection.year+1}-01-01`
   : selection.month==='12' ? `${selection.year+1}-01-01`
   : `${selection.year}-${String(Number(selection.month)+1).padStart(2,'0')}-01`;
  // Filtragem no Supabase antes do limite: meses antigos nao ficam ocultos
  // por um limite global dos 300 lancamentos mais recentes.
  let query=sb.from('transactions')
   .select('id,created_by,description,category,transaction_date,type,amount,person_user_id,expense_scope,card_installment_id,invoice_payment_allocation_id,updated_at,cancelled_at,cancelled_by,cancel_reason',{count:'exact'})
   .eq('household_id',C.householdId).is('card_installment_id',null)
   .is('invoice_payment_allocation_id',null)
   .gte('transaction_date',start).lt('transaction_date',end);
  if(selection.type!=='all')query=query.eq('type',selection.type);
  const response=await query.order('transaction_date',{ascending:false}).limit(300);
  if(response.error)throw response.error;
  // Os pagamentos recorrentes sao identificados por FK, nao pelos campos de fatura.
  // Se a consulta de protecao falhar, nao exibir operacoes de edicao/cancelamento.
  const [payments, reversals]=await Promise.all([
   sb.from('recurring_payments').select('transaction_id').eq('household_id',C.householdId),
   sb.from('recurring_payment_reversals').select('transaction_id').eq('household_id',C.householdId)
  ]);
  if(payments.error||reversals.error){
   manual=[];protectedRecurringIds=new Set();
   $('editRows').innerHTML='';
   throw new Error('Nao foi possivel verificar a protecao das recorrencias. Acoes bloqueadas por seguranca: '+(payments.error?.message||reversals.error?.message));
  }
  protectedRecurringIds=new Set([...(payments.data||[]),...(reversals.data||[])].map(r=>r.transaction_id).filter(Boolean));
  manual=response.data||[];
  $('editRows').innerHTML=manual.map(t=>{
   const own=t.created_by===currentUserId;
   const isRecurring=protectedRecurringIds.has(t.id);
   return `<tr><td>${esc(t.transaction_date)}</td><td>${esc(t.description)}</td><td>${esc(users[t.created_by]||'Outro integrante')}</td><td>${esc(users[t.person_user_id]||'Membro')}</td><td class="right">${brl(t.amount)}</td><td>${t.cancelled_at?`<small>Cancelado em ${esc(new Date(t.cancelled_at).toLocaleString('pt-BR'))} · ${esc(t.cancel_reason||'')}</small>`:isRecurring?'<small>Recorrencia protegida: use a rotina propria</small>':own?`<button type="button" class="outline-btn" data-edit-id="${esc(t.id)}">Editar</button> <button type="button" class="outline-btn" data-cancel-id="${esc(t.id)}">Cancelar lançamento</button>`:'<small>Somente quem cadastrou</small>'}</td></tr>`;
  }).join('')||'<tr><td colspan="6">Nenhum lançamento manual encontrado.</td></tr>';
  $('editMessage').textContent=`${manual.length} lançamento(s) exibido(s)${response.count>300?` de ${response.count} encontrados (mostrando os 300 mais recentes do período)`:''}. Você só pode editar os que cadastrou.`;
  const history=await sb.from('transaction_edit_history')
   .select('edited_at,edited_by,previous_data,updated_data')
   .eq('household_id',C.householdId).order('edited_at',{ascending:false}).limit(30);
  if(history.error)throw new Error('Falha ao carregar histórico: '+history.error.message);
  $('editHistory').innerHTML=(history.data||[]).map(e=>`<p><small>${new Date(e.edited_at).toLocaleString('pt-BR')} — ${esc(users[e.edited_by]||'Integrante')}:</small> ${esc(e.previous_data?.description||'')} (${brl(e.previous_data?.amount)}) → ${esc(e.updated_data?.description||'')} (${brl(e.updated_data?.amount)})</p>`).join('')||'<p>Nenhuma alteração registrada.</p>';
 }catch(err){console.error('PFC: erro ao atualizar edições',err);$('editMessage').textContent='Não foi possível atualizar a lista: '+(err.message||String(err));}
 finally{busy=false;button.disabled=false;}
}
$('editRefresh').addEventListener('click',()=>{void refresh();});
for(const [id,field] of [['editMonthFilter','month'],['editYearFilter','year'],['editTypeFilter','type']]){
 $(id).addEventListener('change',()=>{
  selection[field]=field==='year'?Number($(id).value):$(id).value;
  void refresh();
 });
}
panel.addEventListener('click',e=>{
 const id=e.target.closest('[data-edit-id]')?.dataset.editId;if(!id)return;
 const t=manual.find(x=>x.id===id);if(!t||t.cancelled_at||t.created_by!==currentUserId||protectedRecurringIds.has(t.id))return;
 for(const k of ['id','description','category','transaction_date','type','amount','person_user_id','expense_scope'])val(k).value=t[k]??'';
 $('editError').textContent='';overlay.classList.add('open');
});
// Cancelamento logico: a regra de autoria e imutabilidade e validada no banco.
const cancelOverlay=document.createElement('div');
cancelOverlay.className='modal-backdrop';cancelOverlay.id='transactionCancelModal';
cancelOverlay.innerHTML=`<form class="modal" id="transactionCancelForm"><div class="modal-head"><h2>Cancelar lançamento manual</h2><button type="button" class="close-btn" id="transactionCancelClose">×</button></div><p id="transactionCancelDescription"></p><label>Motivo obrigatório<textarea name="reason" rows="3" minlength="3" maxlength="500" required placeholder="Explique por que este lançamento deve ser cancelado"></textarea></label><p role="alert" id="transactionCancelError" style="color:#b42318;white-space:pre-wrap"></p><div class="modal-actions"><button type="button" class="outline-btn" id="transactionCancelBack">Voltar</button><button type="submit" class="primary-btn" id="transactionCancelConfirm">Confirmar cancelamento</button></div></form>`;
document.body.appendChild(cancelOverlay);
let pendingCancelId=null;
function closeCancel(){cancelOverlay.classList.remove('open');pendingCancelId=null;}
$('transactionCancelClose').onclick=closeCancel;$('transactionCancelBack').onclick=closeCancel;
cancelOverlay.addEventListener('click',e=>{if(e.target===cancelOverlay)closeCancel();});
panel.addEventListener('click',e=>{
 const id=e.target.closest('[data-cancel-id]')?.dataset.cancelId;
 if(!id)return;
 const t=manual.find(x=>x.id===id);
 if(!t||t.created_by!==currentUserId||t.cancelled_at||protectedRecurringIds.has(t.id))return;
 pendingCancelId=id;
 $('transactionCancelDescription').textContent=`${t.description} · ${brl(t.amount)}. Esta ação preserva o histórico e retira o lançamento dos cálculos financeiros.`;
 $('transactionCancelForm').reset();$('transactionCancelError').textContent='';
 cancelOverlay.classList.add('open');
});
$('transactionCancelForm').addEventListener('submit',async e=>{
 e.preventDefault();const button=$('transactionCancelConfirm');button.disabled=true;
 $('transactionCancelError').textContent='';
 try{
  const reason=String(new FormData(e.target).get('reason')||'').trim();
  if(reason.length<3||reason.length>500)throw new Error('Informe um motivo entre 3 e 500 caracteres.');
  const auth=await sb.auth.getUser();if(auth.error)throw auth.error;
  const uid=auth.data.user?.id;
  const entry=manual.find(t=>t.id===pendingCancelId);
  if(!uid||!entry||entry.created_by!==uid||entry.cancelled_at||protectedRecurringIds.has(entry.id))throw new Error('O lançamento não está disponível para cancelamento.');
  const result=await sb.from('transactions').update({
    cancelled_at:new Date().toISOString(),cancelled_by:uid,cancel_reason:reason
  }).eq('id',entry.id).eq('household_id',C.householdId).eq('created_by',uid)
    .is('cancelled_at',null).is('card_installment_id',null).is('invoice_payment_allocation_id',null)
    .select('id,cancelled_at,cancelled_by,cancel_reason');
  if(result.error)throw result.error;
  if(result.data?.length!==1||!result.data[0].cancelled_at||result.data[0].cancelled_by!==uid)
    throw new Error('O banco não confirmou o cancelamento. Confira o histórico antes de repetir.');
  const cancelledId=entry.id;
  closeCancel();
  // Recarregar o extrato, dashboard, acerto e relatorios com a mesma fonte filtrada.
  window.dispatchEvent(new Event('pfc:invoicePaid'));
  await refresh();
  const audit=await sb.from('transaction_edit_history').select('id,updated_data')
    .eq('household_id',C.householdId).eq('transaction_id',cancelledId)
    .order('edited_at',{ascending:false}).limit(1);
  $('editMessage').textContent=audit.error
    ? 'Cancelamento confirmado, mas não foi possível consultar a auditoria: '+audit.error.message
    :(!audit.data?.length||!audit.data[0].updated_data?.cancelled_at)
      ? 'Cancelamento confirmado. ATENÇÃO: a auditoria não foi encontrada; verifique o trigger.'
      : 'Lançamento cancelado e auditoria confirmada. Totais em atualização.';
 }catch(err){console.error('PFC: falha no cancelamento',err);$('transactionCancelError').textContent=err.message||String(err);}
 finally{button.disabled=false;}
});
form.addEventListener('submit',async e=>{
 e.preventDefault();const button=$('editSave');button.disabled=true;$('editError').textContent='';
 try{
  const id=val('id').value,old=manual.find(x=>x.id===id);
  if(!old)throw new Error('Lançamento não encontrado. Atualize a lista.');
  const auth=await sb.auth.getUser();if(auth.error)throw auth.error;
  const uid=auth.data.user?.id;
  if(!uid||old.created_by!==uid)throw new Error('Somente quem cadastrou o lançamento pode editá-lo.');
  if(old.cancelled_at)throw new Error('Lançamentos cancelados não podem ser editados.');
  if(protectedRecurringIds.has(old.id))throw new Error('Lançamentos de recorrência exigem rotina própria.');
  const update={description:val('description').value.trim(),amount:Number(val('amount').value),transaction_date:val('transaction_date').value,type:val('type').value,expense_scope:val('type').value==='income'?'individual':val('expense_scope').value,category:val('category').value.trim(),person_user_id:val('person_user_id').value};
  if(!update.description||!update.category||!Number.isFinite(update.amount)||update.amount<=0)throw new Error('Confira os campos antes de salvar.');
  const fields=['description','amount','transaction_date','type','expense_scope','category','person_user_id'];
  const changed=fields.some(k=>k==='amount'?Math.round(Number(old[k])*100)!==Math.round(Number(update[k])*100):String(old[k]??'')!==String(update[k]??''));
  if(!changed)throw new Error('Nenhum campo foi alterado. Modifique algum valor antes de salvar.');
  // A permissão de autoria continua sendo validada pelo RLS do Supabase.
  // Não fazer uma segunda leitura como condição para considerar o UPDATE salvo:
  // a resposta do UPDATE ... RETURNING já comprova a escrita realizada.
  // Evitar comparar timestamps serializados por JavaScript/REST em precisões diferentes.
  // Identidade, autoria e proteção de faturas seguem validadas pelo banco (RLS + triggers).
  const saved=await sb.from('transactions').update(update)
   .eq('id',id).eq('household_id',C.householdId).eq('created_by',uid)
   .is('card_installment_id',null).is('invoice_payment_allocation_id',null).is('cancelled_at',null)
   .select('id,description,amount,transaction_date,person_user_id,updated_at');
  if(saved.error)throw saved.error;
  if(saved.data?.length!==1)throw new Error('Nenhuma linha atualizada. Atualize a lista antes de tentar uma nova alteração.');
  const row=saved.data[0];
  // Verifique apenas os dados que o próprio UPDATE retornou, sem uma segunda requisição.
  const cents=n=>Math.round(Number(n)*100);
  if(row.description!==update.description||cents(row.amount)!==cents(update.amount)||row.transaction_date!==update.transaction_date)
   throw new Error('Resposta inconsistente do UPDATE. Confira o lançamento no banco antes de tentar novamente.');
  // Reflete imediatamente a resposta confirmada do banco na linha editada.
  const ix=manual.findIndex(t=>t.id===id);
  if(ix>=0)manual[ix]={...manual[ix],...update,...row};
  const tr=$('editRows').querySelector(`[data-edit-id="${id}"]`)?.closest('tr');
  if(tr){
   const cells=tr.querySelectorAll('td');
   if(cells.length>=5){
    cells[0].textContent=row.transaction_date;
    cells[1].textContent=row.description;
    cells[3].textContent=users[row.person_user_id]||'Membro';
    cells[4].textContent=brl(row.amount);
   }
  }
  close();
  // Atualiza dashboard, extrato e acerto independentemente do histórico.
  window.dispatchEvent(new Event('pfc:invoicePaid'));
  // Histórico é conferido separadamente: sua ausência não desfaz um UPDATE confirmado.
  await refresh();
  const audit=await sb.from('transaction_edit_history')
   .select('id').eq('household_id',C.householdId).eq('transaction_id',id)
   .order('edited_at',{ascending:false}).limit(1);
  if(audit.error){
   $('editMessage').textContent='Valor salvo no Supabase, mas não foi possível conferir a auditoria: '+audit.error.message;
  }else if(!audit.data?.length){
   $('editMessage').textContent='Valor salvo no Supabase. ATENÇÃO: não foi encontrado registro de auditoria para este lançamento. Não faça outra edição antes de verificar o gatilho.';
  }else{
   $('editMessage').textContent='Valor salvo no Supabase e auditoria encontrada. Lista atualizada.';
  }
 }catch(err){console.error('PFC: falha ao salvar correção',err);$('editError').textContent='Não foi possível salvar: '+(err.message||String(err));}
 finally{button.disabled=false;}
});
window.addEventListener('pfc:ready',()=>{void refresh();});
// Também carrega quando a aba é aberta, mesmo que o evento inicial já tenha ocorrido.
document.querySelectorAll('[data-view="transactions"]').forEach(button=>button.addEventListener('click',()=>{void refresh();}));
sb.auth.onAuthStateChange(event=>{if(event==='SIGNED_OUT'){manual=[];protectedRecurringIds=new Set();currentUserId=null;$('editRows').innerHTML='';$('editHistory').innerHTML='';}});
// Cobre o caso em que app.js terminou o login antes de este script ser carregado.
sb.auth.getSession().then(({data})=>{if(data.session)void refresh();}).catch(console.error);
})();
