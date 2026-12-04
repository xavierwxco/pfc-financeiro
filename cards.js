// PFC: cartões, compras parceladas e faturas.
// Compras previstas não entram no acerto; pagamentos confirmados são registrados pelo Supabase.
(()=>{'use strict';
const C=window.PFC_CONFIG, sb=window.PFC_SB, el=id=>document.getElementById(id);
const fmtMoney=n=>new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(Number(n||0));
const escape=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const asDate=s=>new Date(`${s}T12:00:00`);
const brDate=s=>asDate(s).toLocaleDateString('pt-BR');
const two=n=>String(n).padStart(2,'0');
const iso=(y,m,d)=>`${y}-${two(m+1)}-${two(d)}`;
const monthEnd=(y,m)=>new Date(y,m+1,0).getDate();
const safeDay=(y,m,day)=>Math.min(day,monthEnd(y,m));
const shiftMonth=(y,m,count)=>{const d=new Date(y,m+count,1);return [d.getFullYear(),d.getMonth()]};
let cards=[], purchases=[], installments=[], invoicePayments=[], paymentReversals=[], invoiceAdjustments=[], adjustmentReversals=[], currentUser=null;
// PFC 5.0.22 - os filtros se aplicam APENAS ao cadastro de compras,
// pela data em que a compra foi feita. Nunca filtram faturas, limite ou alertas.
const purchasePeriod={month:two(new Date().getMonth()+1),year:String(new Date().getFullYear()),card:'all'};
function purchasePeriodMatches(p){
 const date=String(p.purchased_on||'');
 return date.slice(0,4)===purchasePeriod.year
  &&(purchasePeriod.month==='all'||date.slice(5,7)===purchasePeriod.month)
  &&(purchasePeriod.card==='all'||p.card_id===purchasePeriod.card);
}
function syncPurchaseFilterControls(){
 const year=el('cardPurchaseYear'),month=el('cardPurchaseMonth'),card=el('cardPurchaseCard');
 if(!year||!month||!card)return;
 const current=String(new Date().getFullYear());
 const years=[...new Set([current,...purchases.map(p=>String(p.purchased_on||'').slice(0,4)).filter(y=>/^\d{4}$/.test(y))])].sort((a,b)=>Number(b)-Number(a));
 year.innerHTML=years.map(y=>`<option value="${escape(y)}">${escape(y)}</option>`).join('');
 if(!years.includes(purchasePeriod.year))purchasePeriod.year=current;
 year.value=purchasePeriod.year;
 month.value=purchasePeriod.month;
 const validCards=cards.map(c=>c.id);
 if(purchasePeriod.card!=='all'&&!validCards.includes(purchasePeriod.card))purchasePeriod.card='all';
 card.innerHTML='<option value="all">Todos os cartões</option>'+cards.map(c=>`<option value="${escape(c.id)}">${escape(c.label)}</option>`).join('');
 card.value=purchasePeriod.card;
}
function updatePurchaseCounter(visible,total){
 const counter=el('cardPurchaseCount');if(!counter)return;
 const period=purchasePeriod.month==='all'?'ano inteiro':new Date(Number(purchasePeriod.year),Number(purchasePeriod.month)-1,1).toLocaleDateString('pt-BR',{month:'long'});
 counter.textContent=`${visible} ${visible===1?'compra encontrada':'compras encontradas'} em ${period} de ${purchasePeriod.year}${purchasePeriod.card==='all'?'':' no cartão selecionado'} · ${total} no histórico`;
}

// Limite usado = parcelas registradas ainda não quitadas (inclusive futuras).
function usedCentsByCard(){
 const purchaseToCard=new Map(purchases.map(p=>[p.id,p.card_id]));
 const debts=new Map(cards.map(c=>[c.id,0]));
 const voidIds=new Set(paymentReversals.map(r=>r.invoice_payment_id));
 for(const i of installments){const cardId=purchaseToCard.get(i.purchase_id);if(cardId&&debts.has(cardId)) debts.set(cardId,debts.get(cardId)+Math.round(Number(i.amount)*100));}
 for(const p of invoicePayments){if(!voidIds.has(p.id)&&debts.has(p.card_id))debts.set(p.card_id,debts.get(p.card_id)-Math.round(Number(p.amount)*100));}
 for(const adj of invoiceAdjustments){if(!adjustmentReversals.some(r=>r.adjustment_id===adj.id)&&debts.has(adj.card_id))debts.set(adj.card_id,debts.get(adj.card_id)-Math.round(Number(adj.amount)*100));}
 for(const [id,value] of debts)debts.set(id,Math.max(0,value));
 return debts;
}
async function loadExpenseCategories(){
 const r=await sb.from('pfc_categories').select('id,name,kind,active,sort_order').eq('household_id',C.householdId).eq('kind','expense').eq('active',true).order('sort_order').order('name');
 if(r.error)throw Error('Não foi possível carregar as categorias de despesas: '+r.error.message);
 return (r.data||[]).map(c=>c.name);
}

// Primeiro fechamento igual ou posterior à compra. A data de vencimento será
// a primeira ocorrência do dia escolhido estritamente após o fechamento.
function firstInvoiceDue(purchasedOn,closingDay,dueDay){
 const d=asDate(purchasedOn);let y=d.getFullYear(),m=d.getMonth();
 let close=safeDay(y,m,closingDay);
 if(d.getDate()>close){[y,m]=shiftMonth(y,m,1);close=safeDay(y,m,closingDay)}
 let dy=y,dm=m,dd=safeDay(dy,dm,dueDay);
 if(dd<=close){[dy,dm]=shiftMonth(dy,dm,1);dd=safeDay(dy,dm,dueDay)}
 return [dy,dm];
}
// Nunca acrescentar parcelas a competencias que ja possuem historico de pagamento.
// Uma fatura quitada ou parcialmente paga nao deve ser reaberta por nova compra.
// O historico inclui estornos: alterar a composicao da fatura invalidaria alocacoes antigas.
function firstAvailableInvoiceDue(purchasedOn,card,count,paidMonths){
 let [y,m]=firstInvoiceDue(purchasedOn,card.closing_day,card.due_day);
 for(let tries=0;tries<600;tries++){
  const conflicts=Array.from({length:count},(_,i)=>{
   const [yy,mm]=shiftMonth(y,m,i);
   return paidMonths.has(`${yy}-${two(mm+1)}`);
  }).some(Boolean);
  if(!conflicts)return [y,m];
  [y,m]=shiftMonth(y,m,1);
 }
 throw Error('Nao foi possivel encontrar competencias livres para esta compra.');
}
function installmentDraft(purchaseId,householdId,total,count,purchasedOn,card,paidMonths=new Set()){
 const cents=Math.round(Number(total)*100),base=Math.floor(cents/count),remainder=cents%count;
 let [y,m]=firstAvailableInvoiceDue(purchasedOn,card,count,paidMonths);
 return Array.from({length:count},(_,i)=>{
  const [yy,mm]=shiftMonth(y,m,i);
  return {purchase_id:purchaseId,household_id:householdId,installment_number:i+1,amount:(base+(i<remainder?1:0))/100,invoice_due_on:iso(yy,mm,safeDay(yy,mm,card.due_day))};
 });
}
function setStatus(s){el('cardsStatus').textContent=s||''}
function labelOwner(id){return C.members?.[id]||'Usuário'}
function activeAdjustmentCents(cardId,month){
 const reversed=new Set(adjustmentReversals.map(r=>r.adjustment_id));
 return invoiceAdjustments.filter(a=>a.card_id===cardId&&String(a.invoice_month).slice(0,7)===month&&!reversed.has(a.id)).reduce((sum,a)=>sum+Math.round(Number(a.amount)*100),0);
}
function invoiceHasPaymentHistory(cardId,month){return invoicePayments.some(p=>p.card_id===cardId&&String(p.invoice_month).slice(0,7)===month);}

async function fetchAll(){
 const results=await Promise.all([
  sb.from('credit_cards').select('id,label,owner_user_id,closing_day,due_day,credit_limit,active').eq('household_id',C.householdId).order('label'),
  sb.from('card_purchases').select('id,card_id,created_by,description,category,purchased_on,total_amount,installment_count,expense_scope,responsible_user_id').eq('household_id',C.householdId).order('purchased_on',{ascending:false}),
  sb.from('card_installments').select('id,purchase_id,installment_number,amount,invoice_due_on').eq('household_id',C.householdId).order('invoice_due_on'),
  sb.from('invoice_payments').select('id,card_id,invoice_month,amount,paid_on,paid_by,created_by').eq('household_id',C.householdId),
  sb.from('invoice_payment_reversals').select('id,invoice_payment_id,reason,reversed_at,reversed_by').eq('household_id',C.householdId),
  sb.from('invoice_adjustments').select('id,card_id,invoice_month,purchase_id,adjustment_type,description,amount,expense_scope,created_by,created_at').eq('household_id',C.householdId),
  sb.from('invoice_adjustment_reversals').select('id,adjustment_id,reason,reversed_at,reversed_by').eq('household_id',C.householdId)
 ]);
 for(const r of results) if(r.error) throw r.error;
 [cards,purchases,installments,invoicePayments,paymentReversals,invoiceAdjustments,adjustmentReversals]=results.map(r=>r.data||[]);
 render();
}
function render(){
 // Cartões: informações em blocos separados para melhor leitura.
 const list=el('cardsList');
 const usedByCard=usedCentsByCard();
 list.innerHTML=cards.map(c=>{
  const usedCents=usedByCard.get(c.id)||0;
  const limitCents=c.credit_limit==null?null:Math.round(Number(c.credit_limit)*100);
  const freeCents=limitCents==null?null:limitCents-usedCents;
  const usedPct=limitCents==null?0:limitCents===0?(usedCents>0?100:0):Math.min(100,Math.max(0,100*usedCents/limitCents));
  return `
  <article class="pfc-card-tile pfc-card-compact ${c.active?'':'is-inactive'}">
    <div class="pfc-card-topline">
      <span class="pfc-card-symbol" aria-hidden="true">▣</span>
      <div class="pfc-card-ident"><div class="pfc-card-name">${escape(c.label)}</div><div class="pfc-card-owner">Titular: <b>${escape(labelOwner(c.owner_user_id))}</b></div></div>
      <span class="pfc-card-state ${c.active?'state-active':'state-inactive'}">${c.active?'Ativo':'Inativo'}</span>
    </div>
    <div class="pfc-card-dates"><span><b>Fechamento</b> Dia ${Number(c.closing_day)}</span><span><b>Vencimento</b> Dia ${Number(c.due_day)}</span></div>
    <div class="pfc-card-limits">
      <div><small>LIMITE</small><strong>${limitCents==null?'Não informado':fmtMoney(limitCents/100)}</strong></div>
      <div><small>USADO</small><strong>${fmtMoney(usedCents/100)}</strong></div>
      <div><small>DISPONÍVEL</small><strong class="${freeCents!=null&&freeCents<0?'pfc-over-limit':''}">${freeCents==null?'—':fmtMoney(Math.max(0,freeCents)/100)}</strong></div>
    </div>
    ${limitCents!=null?`<div class="pfc-card-limit-meter" role="progressbar" aria-label="Limite utilizado de ${escape(c.label)}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(usedPct)}"><i style="width:${usedPct.toFixed(1)}%"></i></div>${freeCents<0?'<small class="pfc-limit-alert">Limite excedido em '+fmtMoney(-freeCents/100)+'</small>':''}`:'<div class="pfc-card-no-limit">Defina um limite para visualizar a disponibilidade.</div>'}
    <div class="pfc-card-actions">
      <button type="button" class="outline-btn pfc-edit-btn" data-edit-card="${escape(c.id)}">Editar</button>
      <button type="button" class="outline-btn pfc-toggle-btn" data-toggle-card="${escape(c.id)}">${c.active?'Desativar':'Reativar'}</button>
      <button type="button" class="outline-btn pfc-delete-btn" data-delete-card="${escape(c.id)}" ${purchases.some(p=>p.card_id===c.id)||invoicePayments.some(p=>p.card_id===c.id)?'disabled title="Cartão com histórico: use Desativar"':''}>Excluir</button>
    </div>
  </article>`;}).join('')||'<div class="card-empty">Nenhum cartão cadastrado.</div>';
 for(const button of list.querySelectorAll('[data-toggle-card]'))button.addEventListener('click',async()=>{
  const c=cards.find(x=>x.id===button.dataset.toggleCard);if(!c)return;
  button.disabled=true;
  try{const {error}=await sb.from('credit_cards').update({active:!c.active}).eq('id',c.id).eq('household_id',C.householdId);if(error)throw error;await fetchAll();setStatus('Cartão atualizado.');}catch(e){setStatus('Não foi possível atualizar: '+e.message)}finally{button.disabled=false}
 });
 for(const button of list.querySelectorAll('[data-edit-card]')) button.addEventListener('click',()=>editCard(button.dataset.editCard));
 for(const button of list.querySelectorAll('[data-delete-card]')) button.addEventListener('click',()=>deleteUnusedCard(button.dataset.deleteCard));
 const cardMap=new Map(cards.map(c=>[c.id,c]));
 syncPurchaseFilterControls();
 // Filtro visual por data da COMPRA; demais cálculos usam todos os registros.
 const visiblePurchases=purchases.filter(purchasePeriodMatches);
 updatePurchaseCounter(visiblePurchases.length,purchases.length);
 // Compras agrupadas pelo cartão, sem alterar registros no banco.
 const groupedPurchases=new Map();
 for(const p of visiblePurchases){const key=p.card_id;if(!groupedPurchases.has(key))groupedPurchases.set(key,[]);groupedPurchases.get(key).push(p)}
 const cardIds=[...groupedPurchases.keys()].sort((a,b)=>String(cardMap.get(a)?.label||'').localeCompare(String(cardMap.get(b)?.label||''),'pt-BR'));
 el('cardPurchaseRows').innerHTML=cardIds.map(cardId=>{
  const group=groupedPurchases.get(cardId),card=cardMap.get(cardId);
  const subtotal=group.reduce((s,p)=>s+Math.round(Number(p.total_amount)*100),0)/100;
  const header=`<tr class="purchase-group-row"><td colspan="7"><div class="purchase-group-head"><span class="purchase-group-icon" aria-hidden="true">▣</span><b>${escape(card?.label||'Cartão')}</b><span class="purchase-group-count">${group.length} ${group.length===1?'compra':'compras'}</span><span class="purchase-group-total">${fmtMoney(subtotal)}</span></div></td></tr>`;
  const rows=group.map(p=>{
   const isAuthor=p.created_by===currentUser?.id;
   const historyMonths=new Set(installments.filter(i=>i.purchase_id===p.id).map(i=>i.invoice_due_on.slice(0,7)));
   const hasPaymentHistory=invoicePayments.some(ip=>ip.card_id===p.card_id&&historyMonths.has(String(ip.invoice_month).slice(0,7)));
   const hasAdjustmentHistory=invoiceAdjustments.some(a=>a.card_id===p.card_id&&(historyMonths.has(String(a.invoice_month).slice(0,7))||a.purchase_id===p.id));
   const action=!isAuthor
    ? '<span style="font-size:.82rem;opacity:.7" title="Somente o autor pode editar ou excluir">Somente autor</span>'
    : hasPaymentHistory||hasAdjustmentHistory
      ? '<span title="Compra protegida por historico de pagamento ou ajuste" style="font-size:.82rem;opacity:.75">Protegida</span>'
      : `<div style="display:flex;gap:6px;flex-wrap:wrap"><button type="button" class="outline-btn pfc-edit-purchase-btn" data-edit-purchase="${escape(p.id)}">Editar</button><button type="button" class="outline-btn pfc-delete-purchase-btn" data-delete-purchase="${escape(p.id)}">Excluir</button></div>`;
   return `<tr><td><strong class="pfc-purchase-name">${escape(p.description)}</strong></td><td>${escape(card?.label||'Cartão')}</td><td>${brDate(p.purchased_on)}</td><td><span class="pfc-installment-badge">${Number(p.installment_count)}x</span></td><td><span class="pfc-scope ${p.expense_scope==='common'?'is-common':'is-individual'}">${p.expense_scope==='common'?'Comum':'Individual'}</span></td><td class="right pfc-purchase-amount">${fmtMoney(p.total_amount)}</td><td>${action}</td></tr>`;
  }).join('');
  return header+rows;
 }).join('')||'<tr><td colspan="7" class="pfc522-empty">Nenhuma compra encontrada no período selecionado. Escolha outro mês ou Ano inteiro.</td></tr>';
 for(const btn of el('cardPurchaseRows').querySelectorAll('[data-delete-purchase]')){
  btn.addEventListener('click',()=>deletePurchaseSafe(btn.dataset.deletePurchase,btn));
 }
 for(const btn of el('cardPurchaseRows').querySelectorAll('[data-edit-purchase]')){
  btn.addEventListener('click',()=>editPurchaseSafe(btn.dataset.editPurchase));
 }
 // A coluna "Parcelas" mostra 1/3, 2/3 etc. Não confundir com
 // a quantidade de compras/parcelas presentes naquela fatura.
 const purchaseMap=new Map(purchases.map(p=>[p.id,p]));const grouped=new Map();
 for(const inst of installments){
  const purchase=purchaseMap.get(inst.purchase_id);if(!purchase)continue;
  const card=cardMap.get(purchase.card_id);if(!card)continue;
  const key=card.id+'|'+inst.invoice_due_on.slice(0,7);
  let v=grouped.get(key);if(!v){v={label:card.label,due:inst.invoice_due_on,amount:0,items:[]};grouped.set(key,v)}
  v.amount+=Number(inst.amount);
  v.items.push({description:purchase.description,number:Number(inst.installment_number),count:Number(purchase.installment_count),amount:Number(inst.amount)});
  if(inst.invoice_due_on<v.due)v.due=inst.invoice_due_on;
 }
 const reversedByPayment=new Map(paymentReversals.map(r=>[r.invoice_payment_id,r]));
 const paidMap=new Map();
 for(const p of invoicePayments){const key=p.card_id+'|'+p.invoice_month.slice(0,7);
  const entry=paidMap.get(key)||{amount:0,rows:[]};
  if(!reversedByPayment.has(p.id))entry.amount+=Number(p.amount);
  entry.rows.push(p);paidMap.set(key,entry)}
 const invoiceEntries=[...grouped.entries()].sort((a,b)=>a[1].due.localeCompare(b[1].due)||a[1].label.localeCompare(b[1].label,'pt-BR'));
 const now=new Date(),today=iso(now.getFullYear(),now.getMonth(),now.getDate());
 const alerts=[];
 for(const [key,v] of invoiceEntries){
  const [cardId,month]=key.split('|');
  const pending=Math.round(v.amount*100)-activeAdjustmentCents(cardId,month)-Math.round((paidMap.get(key)?.amount||0)*100);
  if(pending<=0)continue;
  const days=Math.round((asDate(v.due)-asDate(today))/86400000);
  if(days<0)alerts.push({label:v.label,due:v.due,pending,days});
  else if(days<=5)alerts.push({label:v.label,due:v.due,pending,days});
 }
 const dashAlert=el('pfcInvoiceDashboardAlert');
 if(dashAlert){
  const overdue=alerts.filter(a=>a.days<0),soon=alerts.filter(a=>a.days>=0);
  if(alerts.length){
   dashAlert.style.display='flex';
   dashAlert.innerHTML=`<div><strong>⚠ ${overdue.length?`${overdue.length} ${overdue.length===1?'fatura vencida':'faturas vencidas'}`: `${soon.length} ${soon.length===1?'fatura próxima do vencimento':'faturas próximas do vencimento'}`}</strong><small>Verifique os saldos pendentes em Cartões e faturas.</small></div><button type="button" class="outline-btn" id="pfcGoCardsAlert">Ver faturas</button>`;
   el('pfcGoCardsAlert').addEventListener('click',()=>document.querySelector('[data-view="cards"]')?.click());
  }else{dashAlert.style.display='none';dashAlert.innerHTML=''}
 }
 const alertBox=el('pfcInvoiceAlerts');
 if(alertBox){
  const overdue=alerts.filter(a=>a.days<0).length,soon=alerts.length-overdue;
  alertBox.innerHTML=alerts.length?`<div class="pfc-alert-heading"><span>⚠ ${overdue?`${overdue} ${overdue===1?'fatura vencida':'faturas vencidas'}`:''}${overdue&&soon?' · ':''}${soon?`${soon} ${soon===1?'próxima do vencimento':'próximas do vencimento'}`:''}</span><small>Somente faturas com saldo pendente</small></div><div class="pfc-alert-list">${alerts.sort((a,b)=>a.due.localeCompare(b.due)).map(a=>`<div class="pfc-alert-item ${a.days<0?'is-overdue':'is-soon'}"><div><strong>${escape(a.label)}</strong><small>Vencimento: ${brDate(a.due)} · ${a.days<0?`Vencida há ${-a.days} dia(s)`:a.days===0?'Vence hoje':`Vence em ${a.days} dia(s)`}</small></div><b>${fmtMoney(a.pending/100)}</b></div>`).join('')}</div>`:'<div class="pfc-alert-clear">✓ Nenhuma fatura vencida ou próxima do vencimento com saldo pendente.</div>';
 }
 el('invoiceRows').innerHTML=invoiceEntries.map(([key,v])=>{
  const paid=paidMap.get(key),cardId=key.split('|')[0],month=key.split('|')[1];
  const paidCents=Math.round((paid?.amount||0)*100),totalCents=Math.round(v.amount*100);
  const creditCents=activeAdjustmentCents(cardId,month);
  const remainCents=Math.max(0,totalCents-creditCents-paidCents);
  const status=remainCents===0?'<span class="pfc-invoice-status paid">Quitada</span>':paidCents>0?'<span class="pfc-invoice-status partial">Parcialmente paga</span>':'<span class="pfc-invoice-status open">Em aberto</span>';
  const action=remainCents>0?`<button type="button" class="primary-btn pfc-pay-btn" data-pay-invoice="${escape(cardId+'|'+month)}">＋ Registrar pagamento</button>`:'';
  const adjustAction=!invoiceHasPaymentHistory(cardId,month)&&remainCents>0?`<button type="button" class="outline-btn" data-add-adjustment="${escape(cardId+'|'+month)}">＋ Novo ajuste</button>`:'';
  const adjustedRows=invoiceAdjustments.filter(a=>a.card_id===cardId&&String(a.invoice_month).slice(0,7)===month);
  const adjustmentsHistory=adjustedRows.map(a=>{const rev=adjustmentReversals.find(r=>r.adjustment_id===a.id);const author=a.created_by===currentUser?.id;const kind={discount:'Desconto',refund:'Estorno / devolução',credit:'Crédito'}[a.adjustment_type]||a.adjustment_type;return `<div class="pfc-payment-line"><div><b>${escape(kind)}: ${fmtMoney(a.amount)}</b><small>${escape(a.description)} · ${a.expense_scope==='common'?'Comum':'Individual'}${rev?' · CANCELADO':''}</small>${rev?`<small>Motivo: ${escape(rev.reason)}</small>`:''}</div>${!rev&&author&&!invoiceHasPaymentHistory(cardId,month)?`<button type="button" class="outline-btn" data-reverse-adjustment="${escape(a.id)}">Cancelar ajuste</button>`:''}</div>`}).join('');
  const history=(paid?.rows||[]).map(pay=>{
   const reversal=reversedByPayment.get(pay.id);
   const permission=pay.created_by===currentUser?.id;
   return `<div class="pfc-payment-line"><div><b>${fmtMoney(pay.amount)}</b><small>${brDate(pay.paid_on)} · ${escape(labelOwner(pay.paid_by))}${reversal?' · ESTORNADO':''}</small>${reversal?`<small>Motivo: ${escape(reversal.reason)}</small>`:''}</div>${!reversal&&permission?`<button type="button" class="outline-btn pfc-reversal-btn" data-reverse-payment="${escape(pay.id)}">Estornar</button>`:''}</div>`;
  }).join('');
  const details=v.items.map(i=>`<div class="pfc-invoice-part"><span class="pfc-invoice-part-number">${i.number}/${i.count}</span><span class="pfc-invoice-part-name" title="${escape(i.description)}">${escape(i.description)}</span></div>`).join('');
  return `<tr class="pfc-invoice-row"><td><strong class="pfc-invoice-card">${escape(v.label)}</strong></td><td>${brDate(v.due)}</td><td><div class="pfc-invoice-parts">${details}</div><small class="pfc-invoice-count">${v.items.length} ${v.items.length===1?'parcela':'parcelas'} nesta fatura</small></td><td class="right pfc-invoice-amount">${fmtMoney(v.amount)}</td><td><div class="pfc-invoice-action">${status}<span class="pfc-invoice-paid">Créditos ativos: <b>${fmtMoney(creditCents/100)}</b></span><span class="pfc-invoice-paid">Pago: <b>${fmtMoney(paidCents/100)}</b></span><span class="pfc-invoice-due">Pendente: <b>${fmtMoney(remainCents/100)}</b></span>${action}${adjustAction}${adjustmentsHistory?`<details class="pfc-payment-history"><summary>Histórico de ajustes (${adjustedRows.length})</summary>${adjustmentsHistory}</details>`:''}${history?`<details class="pfc-payment-history"><summary>Histórico de pagamentos (${(paid?.rows||[]).length})</summary>${history}</details>`:''}</div></td></tr>`;
 }).join('')||'<tr><td colspan="5">Nenhuma fatura prevista.</td></tr>';
 for(const btn of el('invoiceRows').querySelectorAll('[data-pay-invoice]')) btn.addEventListener('click',()=>payInvoice(btn.dataset.payInvoice));
 for(const btn of el('invoiceRows').querySelectorAll('[data-reverse-payment]')) btn.addEventListener('click',()=>reversePayment(btn.dataset.reversePayment));
 for(const btn of el('invoiceRows').querySelectorAll('[data-add-adjustment]')) btn.addEventListener('click',()=>addInvoiceAdjustment(btn.dataset.addAdjustment));
 for(const btn of el('invoiceRows').querySelectorAll('[data-reverse-adjustment]')) btn.addEventListener('click',()=>reverseInvoiceAdjustment(btn.dataset.reverseAdjustment));
}

function reversePayment(paymentId){
 const payment=invoicePayments.find(p=>p.id===paymentId);
 if(!payment||payment.created_by!==currentUser?.id){setStatus('Somente quem registrou o pagamento pode estornar.');return}
 if(paymentReversals.some(r=>r.invoice_payment_id===paymentId)){setStatus('Pagamento já estornado.');return}
 const form=makeModal('Estornar pagamento',
  `<p class="cards-help">Pagamento de <b>${fmtMoney(payment.amount)}</b> em ${brDate(payment.paid_on)}.<br>Esta operação reabre o saldo da fatura e recalcula extrato e acerto. Não apaga o histórico.</p>`+
  label('Motivo do estorno',`<textarea name="reason" rows="3" minlength="5" maxlength="500" required placeholder="Ex.: Pagamento registrado por engano"></textarea>`),
  async f=>{
   const reason=String(f.get('reason')||'').trim();if(reason.length<5)throw Error('Informe o motivo com pelo menos 5 caracteres.');
   if(!window.confirm('Confirma o estorno deste pagamento? A ação ficará registrada no histórico.'))throw Error('Estorno cancelado.');
   const {error}=await sb.rpc('reverse_card_invoice_payment',{p_payment_id:paymentId,p_reason:reason});
   if(error)throw error;
   window.dispatchEvent(new Event('pfc:invoicePaid'));
  });
 return form;
}

function payInvoice(key){
 const [cardId,month]=key.split('|');
 const card=cards.find(c=>c.id===cardId);
 const invItems=installments.filter(i=>i.invoice_due_on.slice(0,7)===month && purchases.some(p=>p.id===i.purchase_id&&p.card_id===cardId));
 const totalCents=invItems.reduce((s,i)=>s+Math.round(Number(i.amount)*100),0);
 // Somente pagamentos ativos reduzem o saldo pendente.
 const reversedPaymentIds=new Set(paymentReversals.map(r=>r.invoice_payment_id));
 const paidCents=invoicePayments.filter(p=>
   p.card_id===cardId && p.invoice_month.slice(0,7)===month && !reversedPaymentIds.has(p.id)
 ).reduce((s,p)=>s+Math.round(Number(p.amount)*100),0);
 const creditCents=activeAdjustmentCents(cardId,month);
 const pendingCents=totalCents-paidCents-creditCents;
 if(!card||!invItems.length||pendingCents<=0){setStatus('Fatura quitada ou não encontrada.');return;}
 const owners=Object.entries(C.members).map(([id,name])=>`<option value="${escape(id)}">${escape(name)}</option>`).join('');
 const form=makeModal('Registrar pagamento da fatura',
  `<p class="cards-help">Cartão: <b>${escape(card.label)}</b> · Mês: <b>${escape(month)}</b><br>Total: ${fmtMoney(totalCents/100)} · Créditos: ${fmtMoney(creditCents/100)} · Já pago: ${fmtMoney(paidCents/100)} · <b>Falta: ${fmtMoney(pendingCents/100)}</b></p>`+
  label('Quem efetivamente pagou?',`<select name="paid_by">${owners}</select>`)+
  label('Data do pagamento',input('paid_on','date'))+
  label('Valor a pagar (R$)',input('amount','number',`min="0.01" max="${(pendingCents/100).toFixed(2)}" step="0.01" value="${(pendingCents/100).toFixed(2)}"`))+
  `<p class="cards-help">O valor será distribuído proporcionalmente às parcelas desta fatura, preservando as classificações de despesas comuns ou individuais. Cada pagamento aparecerá no extrato pela data efetiva.</p>`,
  async f=>{
   const amount=Number(f.get('amount'));
   if(!Number.isFinite(amount)||amount<=0||Math.round(amount*100)>pendingCents)throw Error('Confira o valor do pagamento.');
   const {error}=await sb.rpc('pay_card_invoice_partial',{
     p_card_id:cardId,p_invoice_month:month+'-01',p_paid_on:f.get('paid_on'),
     p_paid_by:f.get('paid_by'),p_amount:amount
   });
   if(error)throw error;
   window.dispatchEvent(new Event('pfc:invoicePaid'));
  });
 form.elements.paid_on.value=new Date().toLocaleDateString('en-CA');
}

async function addInvoiceAdjustment(key){
 const [cardId,month]=key.split('|');
 const card=cards.find(c=>c.id===cardId);
 if(!card||invoiceHasPaymentHistory(cardId,month)){setStatus('Fatura com histórico de pagamento: ajuste indisponível.');return;}
 const eligible=installments.filter(i=>i.invoice_due_on.slice(0,7)===month).map(i=>purchases.find(p=>p.id===i.purchase_id&&p.card_id===cardId)).filter(Boolean);
 const unique=[...new Map(eligible.map(p=>[p.id,p])).values()];
 if(!unique.length){setStatus('Fatura sem compras.');return;}
 const opts=unique.map(p=>`<option value="${escape(p.id)}" data-scope="${escape(p.expense_scope)}">${escape(p.description)} · ${p.expense_scope==='common'?'Comum':'Individual'}</option>`).join('');
 const form=makeModal('Novo ajuste da fatura',
  `<p class="cards-help">${escape(card.label)} · Fatura ${escape(month)} · O ajuste diminui o valor da fatura, não cria uma receita nem uma despesa duplicada. Somente faturas sem histórico de pagamento aceitam ajustes nesta versão.</p>`+
  label('Tipo de ajuste',`<select name="adjustment_type"><option value="discount">Desconto</option><option value="refund">Estorno / devolução de compra</option><option value="credit">Crédito na fatura</option></select>`)+
  label('Descrição',`<input name="description" required maxlength="200" placeholder="Ex.: Crédito de promoção">`)+
  label('Valor do crédito (R$)',`<input name="amount" type="number" min="0.01" step="0.01" required>`)+
  label('Classificação',`<select name="expense_scope"><option value="common">Comum (50/50)</option><option value="individual">Individual</option></select>`)+
  `<div data-purchase-wrap hidden>${label('Compra devolvida',`<select name="purchase_id" disabled>${opts}</select>`)}</div>`+
  '<p class="cards-help">Estornos de compra precisam identificar a compra original. O Supabase valida limite, autoria, fatura e classificação.</p>',
  async f=>{
   const type=String(f.get('adjustment_type'));
   const scope=String(f.get('expense_scope'));
   const description=String(f.get('description')||'').trim();
   const amount=Number(f.get('amount'));
   const purchaseId=type==='refund'?String(f.get('purchase_id')||''):null;
   if(!description||!['discount','refund','credit'].includes(type)||!['common','individual'].includes(scope)||!Number.isFinite(amount)||amount<=0||Math.abs(amount*100-Math.round(amount*100))>0.00001)throw Error('Confira os dados do ajuste.');
   if(type==='refund'&&!unique.some(p=>p.id===purchaseId&&p.expense_scope===scope))throw Error('Selecione uma compra da mesma classificação do estorno.');
   if(!window.confirm(`Confirmar ${fmtMoney(amount)} de crédito na fatura ${month}?`))throw Error('Operação cancelada.');
   const {error}=await sb.rpc('create_invoice_adjustment',{p_card_id:cardId,p_invoice_month:month+'-01',p_type:type,p_description:description,p_amount:amount,p_scope:scope,p_purchase_id:purchaseId});
   if(error)throw error;
  });
 const type=form.elements.adjustment_type,wrap=form.querySelector('[data-purchase-wrap]'),purchase=form.elements.purchase_id,scope=form.elements.expense_scope;
 const sync=()=>{const isRefund=type.value==='refund';wrap.hidden=!isRefund;purchase.disabled=!isRefund;purchase.required=isRefund;const matching=[...purchase.options].filter(o=>o.dataset.scope===scope.value);for(const opt of purchase.options)opt.hidden=isRefund&&opt.dataset.scope!==scope.value;if(isRefund&&matching.length)purchase.value=matching[0].value;};
 type.addEventListener('change',sync);scope.addEventListener('change',sync);sync();
}
function reverseInvoiceAdjustment(id){
 const adj=invoiceAdjustments.find(a=>a.id===id);
 if(!adj||adj.created_by!==currentUser?.id||adjustmentReversals.some(r=>r.adjustment_id===id)){setStatus('Cancelamento não autorizado.');return;}
 if(invoiceHasPaymentHistory(adj.card_id,String(adj.invoice_month).slice(0,7))){setStatus('Fatura com histórico de pagamento: cancelamento bloqueado.');return;}
 makeModal('Cancelar ajuste de fatura',
  `<p class="cards-help">${escape(adj.description)} · ${fmtMoney(adj.amount)}. O cancelamento será auditado e o histórico será preservado.</p>`+
  label('Motivo obrigatório',`<textarea name="reason" rows="3" minlength="5" maxlength="500" required></textarea>`),
  async f=>{
   const reason=String(f.get('reason')||'').trim();if(reason.length<5)throw Error('O motivo deve ter pelo menos 5 caracteres.');
   if(!window.confirm('Confirma o cancelamento auditado deste ajuste?'))throw Error('Operação cancelada.');
   const {error}=await sb.rpc('reverse_invoice_adjustment',{p_adjustment_id:id,p_reason:reason});if(error)throw error;
  });
}

function makeModal(title,fields,onSubmit){
 const bg=document.createElement('div');bg.className='card-modal-bg open';
 bg.innerHTML=`<form class="card-modal"><h2>${escape(title)}</h2>${fields}<p class="cards-help" role="alert" data-error></p><div class="card-modal-actions"><button class="outline-btn" type="button" data-cancel>Cancelar</button><button class="primary-btn" type="submit">Salvar</button></div></form>`;
 document.body.append(bg);const form=bg.querySelector('form');
 const close=()=>bg.remove();bg.querySelector('[data-cancel]').onclick=close;bg.addEventListener('click',e=>{if(e.target===bg)close()});
 form.addEventListener('submit',async e=>{e.preventDefault();const btn=form.querySelector('[type=submit]');btn.disabled=true;try{await onSubmit(new FormData(form));close();await fetchAll();setStatus('Dados salvos no Supabase.');}catch(error){form.querySelector('[data-error]').textContent='Erro: '+error.message}finally{btn.disabled=false}});
 return form;
}
const label=(text,field)=>`<label>${text}${field}</label>`;
const input=(name,type,extra='')=>`<input name="${name}" type="${type}" ${extra} required>`;
function addCard(){
 const owners=Object.entries(C.members).map(([id,name])=>`<option value="${escape(id)}">${escape(name)}</option>`).join('');
 const form=makeModal('Cadastrar cartão',label('Nome do cartão',input('label','text','maxlength="80" placeholder="Ex.: Nubank Xavier"'))+label('Titular',`<select name="owner_user_id">${owners}</select>`)+label('Dia de fechamento',input('closing_day','number','min="1" max="31" value="10"'))+label('Dia de vencimento',input('due_day','number','min="1" max="31" value="17"'))+label('Limite do cartão (opcional)','<input name="credit_limit" type="number" min="0" step="0.01" placeholder="Ex.: 3000">'),async f=>{
  const payload={household_id:C.householdId,label:String(f.get('label')).trim(),owner_user_id:f.get('owner_user_id'),closing_day:Number(f.get('closing_day')),due_day:Number(f.get('due_day')),credit_limit:f.get('credit_limit')===''?null:Number(f.get('credit_limit'))};
  if(!payload.label)throw Error('Informe o nome do cartão.');
  const {error}=await sb.from('credit_cards').insert(payload);if(error)throw error;
 });return form;
}
function editCard(id){
 const card=cards.find(c=>c.id===id);
 if(!card){setStatus('Cartão não encontrado.');return}
 const owners=Object.entries(C.members).map(([uid,name])=>`<option value="${escape(uid)}" ${uid===card.owner_user_id?'selected':''}>${escape(name)}</option>`).join('');
 const form=makeModal('Editar cartão',
  label('Nome do cartão',`<input name="label" type="text" maxlength="80" required value="${escape(card.label)}">`)+
  label('Titular',`<select name="owner_user_id">${owners}</select>`)+
  label('Dia de fechamento',`<input name="closing_day" type="number" min="1" max="31" required value="${Number(card.closing_day)}">`)+
  label('Dia de vencimento',`<input name="due_day" type="number" min="1" max="31" required value="${Number(card.due_day)}">`)+
  label('Limite (R$)',`<input name="credit_limit" type="number" min="0" step="0.01" placeholder="Não informado" value="${card.credit_limit==null?'':Number(card.credit_limit)}">`)+
  '<p class="pfc-edit-hint">Alterações de fechamento e vencimento são aplicadas a compras futuras. Faturas e parcelas já geradas permanecem nas datas originais.</p>',
  async f=>{
   const labelText=String(f.get('label')||'').trim();
   const closing=Number(f.get('closing_day')), due=Number(f.get('due_day'));
   const rawLimit=String(f.get('credit_limit')||'').trim();
   const limit=rawLimit===''?null:Number(rawLimit);
   if(!labelText||!Number.isInteger(closing)||closing<1||closing>31||!Number.isInteger(due)||due<1||due>31||limit!==null&&(!Number.isFinite(limit)||limit<0))throw Error('Confira o nome, as datas e o limite.');
   const payload={label:labelText,owner_user_id:f.get('owner_user_id'),closing_day:closing,due_day:due,credit_limit:limit};
   const result=await sb.from('credit_cards').update(payload).eq('id',card.id).eq('household_id',C.householdId).select('id,label,owner_user_id,closing_day,due_day,credit_limit').maybeSingle();
   if(result.error)throw result.error;
   if(!result.data)throw Error('O banco não confirmou a alteração. Verifique a permissão de edição.');
  });
 return form;
}
async function editPurchaseSafe(id){
 const purchase=purchases.find(p=>p.id===id);
 if(!purchase||purchase.created_by!==currentUser?.id){setStatus('Somente o autor pode editar a compra.');return;}
 const card=cards.find(c=>c.id===purchase.card_id);
 if(!card){setStatus('Cartão da compra não encontrado.');return;}
 let cats;
 try{cats=await loadExpenseCategories();}catch(e){setStatus(e.message);return;}
 if(!cats.includes(purchase.category))cats.unshift(purchase.category);
 const categories=cats.map(n=>`<option value="${escape(n)}" ${n===purchase.category?'selected':''}>${escape(n)}</option>`).join('');
 const owners=Object.entries(C.members||{}).map(([uid,name])=>`<option value="${escape(uid)}" ${uid===(purchase.responsible_user_id||currentUser.id)?'selected':''}>${escape(name)}</option>`).join('');
 const form=makeModal('Editar compra do cartão',
  `<p class="cards-help"><b>${escape(card.label)}</b> · Somente compras sem histórico financeiro podem ser editadas. As parcelas serão recalculadas e as datas poderão mudar.</p>`+
  label('Descrição',`<input name="description" type="text" maxlength="160" required value="${escape(purchase.description)}">`)+
  label('Categoria',`<select name="category" required>${categories}</select>`)+
  label('Data da compra',`<input name="purchased_on" type="date" required value="${escape(purchase.purchased_on)}">`)+
  label('Valor total (R$)',`<input name="total_amount" type="number" min="0.01" step="0.01" required value="${Number(purchase.total_amount).toFixed(2)}">`)+
  label('Quantidade de parcelas',`<input name="installment_count" type="number" min="1" max="60" required value="${Number(purchase.installment_count)}">`)+
  label('Classificação',`<select name="expense_scope"><option value="common" ${purchase.expense_scope==='common'?'selected':''}>Despesa comum (50/50)</option><option value="individual" ${purchase.expense_scope==='individual'?'selected':''}>Despesa individual</option></select>`)+
  `<div data-responsible-wrap hidden>${label('Responsável pela despesa individual',`<select name="responsible_user_id" disabled required>${owners}</select>`)}</div>`+
  '<p class="cards-help">Pagamentos ou ajustes registrados, inclusive cancelados, impedem a edição. As permissões são verificadas novamente pelo Supabase.</p>',
  async f=>{
   const description=String(f.get('description')||'').trim();
   const category=String(f.get('category')||'');
   const date=String(f.get('purchased_on')||'');
   const amount=Number(f.get('total_amount'));
   const count=Number(f.get('installment_count'));
   const scope=String(f.get('expense_scope'));
   const responsible=scope==='individual'?f.get('responsible_user_id'):null;
   if(!description||description.length>160||!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(amount)||amount<=0||Math.round(amount*100)<count||Math.abs(Math.round(amount*100)-amount*100)>0.00001||!Number.isInteger(count)||count<1||count>60)throw Error('Confira os dados da compra e do parcelamento.');
   if(scope!=='common'&&scope!=='individual')throw Error('Classificação inválida.');
   if(scope==='individual'&&(!responsible||!Object.prototype.hasOwnProperty.call(C.members||{},responsible)))throw Error('Selecione o responsável pela despesa individual.');
   if(!(await loadExpenseCategories()).includes(category))throw Error('Categoria inativa ou indisponível.');
   const changes=description!==purchase.description||category!==purchase.category||date!==purchase.purchased_on||amount!==Number(purchase.total_amount)||count!==Number(purchase.installment_count)||scope!==purchase.expense_scope||responsible!==(purchase.responsible_user_id||null);
   if(!changes)throw Error('Nenhuma alteração identificada.');
   if(!window.confirm('Confirmar edição desta compra? Todas as parcelas serão recalculadas e os vencimentos poderão mudar. A operação é bloqueada se houver histórico financeiro.'))throw Error('Edição cancelada.');
   const {data,error}=await sb.rpc('edit_card_purchase_safe',{
    p_purchase_id:purchase.id,p_description:description,p_category:category,
    p_purchased_on:date,p_total_amount:amount,p_installment_count:count,
    p_expense_scope:scope,p_responsible_user_id:responsible
   });
   if(error)throw Error(error.message);
   if(data!==true)throw Error('O Supabase não confirmou a edição.');
  });
 const scopeField=form.elements.expense_scope;
 const wrap=form.querySelector('[data-responsible-wrap]');
 const responsibleField=form.elements.responsible_user_id;
 const sync=()=>{const individual=scopeField.value==='individual';wrap.hidden=!individual;responsibleField.disabled=!individual;responsibleField.required=individual;};
 scopeField.addEventListener('change',sync);sync();
 return form;
}

async function deletePurchaseSafe(id,button){
 const purchase=purchases.find(p=>p.id===id);
 if(!purchase||purchase.created_by!==currentUser?.id){setStatus('Somente o autor pode excluir a compra.');return;}
 const card=cards.find(c=>c.id===purchase.card_id);
 const description=`${purchase.description} (${fmtMoney(purchase.total_amount)})`;
 const confirmed=window.confirm(`Excluir definitivamente a compra "${description}" do cartão "${card?.label||'Cartão'}" e todas as suas parcelas?\n\nA exclusão só é permitida sem histórico de pagamentos ou ajustes e não pode ser desfeita.`);
 if(!confirmed)return;
 button.disabled=true;
 try{
  const {data,error}=await sb.rpc('delete_card_purchase_safe',{p_purchase_id:id});
  if(error)throw Error(error.message);
  if(data!==true)throw Error('O Supabase não confirmou a exclusão.');
  await fetchAll();
  setStatus('Compra e parcelas excluídas com sucesso.');
 }catch(e){
  setStatus('Não foi possível excluir a compra: '+e.message);
  if(button.isConnected)button.disabled=false;
 }
}

async function deleteUnusedCard(id){
 const card=cards.find(c=>c.id===id);
 if(!card)return;
 if(purchases.some(p=>p.card_id===id)||invoicePayments.some(p=>p.card_id===id)){
   setStatus('Este cartão possui histórico financeiro. Use Desativar para preservar as compras e faturas.');return;
 }
 if(!window.confirm(`Excluir definitivamente o cartão "${card.label}"? Esta ação não pode ser desfeita. Para cartões com histórico, utilize Desativar.`))return;
 const button=el('cardsList').querySelector(`[data-delete-card="${id}"]`);
 if(button)button.disabled=true;
 try{
  // Confirmar no banco, além da verificação da interface.
  const [p,paid]=await Promise.all([
   sb.from('card_purchases').select('id').eq('household_id',C.householdId).eq('card_id',id).limit(1),
   sb.from('invoice_payments').select('id').eq('household_id',C.householdId).eq('card_id',id).limit(1)
  ]);
  if(p.error)throw p.error;if(paid.error)throw paid.error;
  if((p.data||[]).length||(paid.data||[]).length)throw Error('Este cartão agora possui compras ou pagamentos e não pode ser excluído. Use Desativar.');
  const result=await sb.from('credit_cards').delete().eq('id',id).eq('household_id',C.householdId).select('id').maybeSingle();
  if(result.error)throw result.error;
  if(!result.data)throw Error('O banco não confirmou a exclusão. Confira as permissões.');
  await fetchAll();setStatus('Cartão sem histórico excluído.');
 }catch(e){setStatus('Não foi possível excluir: '+e.message);if(button&&button.isConnected)button.disabled=false}
}

async function addPurchase(){
 const available=cards.filter(c=>c.active);
 if(!available.length){setStatus('Cadastre um cartão ativo antes de registrar compras.');return}
 let categories=[];
 try{categories=await loadExpenseCategories();}catch(e){setStatus(e.message);return;}
 if(!categories.length){setStatus('Não há categorias de despesas ativas. Xavier pode cadastrá-las em Categorias.');return;}
 const opts=available.map(c=>`<option value="${escape(c.id)}">${escape(c.label)}</option>`).join('');
 const catOptions=categories.map(n=>`<option value="${escape(n)}">${escape(n)}</option>`).join('');
 const responsibleOptions=Object.entries(C.members||{}).map(([uid,name])=>`<option value="${escape(uid)}" ${uid===currentUser.id?'selected':''}>${escape(name)}</option>`).join('');
 if(!responsibleOptions){setStatus('Nao foi possivel carregar os membros da familia.');return;}
 const form=makeModal('Registrar compra no cartão',label('Cartão',`<select name="card_id">${opts}</select>`)+label('Descrição',input('description','text','maxlength="160" placeholder="Ex.: Mercado"'))+label('Categoria',`<select name="category" required>${catOptions}</select><span class="pfc-cat-hint">Categorias de despesas ativas do PFC. <button type="button" class="pfc-card-cat-manage" data-manage-categories>Gerenciar categorias</button></span>`)+label('Data da compra',input('purchased_on','date'))+label('Valor total',input('total_amount','number','min="0.01" step="0.01"'))+label('Quantidade de parcelas',input('installment_count','number','min="1" max="60" value="1"'))+label('Classificação',`<select name="expense_scope"><option value="common">Despesa comum (50/50)</option><option value="individual">Despesa individual</option></select>`)+`<div data-responsible-wrap hidden>`+label('Responsável pela despesa individual',`<select name="responsible_user_id" disabled required>${responsibleOptions}</select><small>Quem é responsável pela compra, mesmo que outra pessoa pague a fatura.</small>`)+`</div>`,async f=>{
  const card=available.find(c=>c.id===f.get('card_id'));if(!card)throw Error('Cartão inválido.');
  // Reconsulta para não gravar categoria removida ou desativada durante o formulário.
  const validCategories=await loadExpenseCategories();
  if(!validCategories.includes(f.get('category')))throw Error('Categoria de despesa indisponível. Reabra o formulário e escolha uma categoria ativa.');
  const total=Number(f.get('total_amount')),count=Number(f.get('installment_count')),day=f.get('purchased_on');
  if(!day||!Number.isInteger(count)||count<1||count>60||!Number.isFinite(total)||total<=0)throw Error('Confira a data, o valor e as parcelas.');
  if(Math.round(total*100)<count)throw Error('O valor é pequeno demais para a quantidade de parcelas.');
  const scope=f.get('expense_scope');
  const responsible=scope==='individual'?f.get('responsible_user_id'):null;
  if(scope!=='common'&&scope!=='individual')throw Error('Classificacao invalida.');
  if(scope==='individual'&&(!responsible||!Object.prototype.hasOwnProperty.call(C.members||{},responsible)))throw Error('Selecione um responsavel da familia para a despesa individual.');
  const data={household_id:C.householdId,card_id:card.id,created_by:currentUser.id,responsible_user_id:responsible,description:String(f.get('description')).trim(),category:f.get('category'),purchased_on:day,total_amount:total,installment_count:count,expense_scope:scope};
  if(!data.description)throw Error('Informe a descrição.');
  // Consulta atualizada, independente do cache da tela. A existencia do pagamento,
  // inclusive estornado, torna a competencia imutavel para novas parcelas.
   const [paymentHistory,adjustmentHistory]=await Promise.all([
    sb.from('invoice_payments').select('invoice_month').eq('household_id',C.householdId).eq('card_id',card.id),
    sb.from('invoice_adjustments').select('invoice_month').eq('household_id',C.householdId).eq('card_id',card.id)
   ]);
   if(paymentHistory.error||adjustmentHistory.error)throw Error('Nao foi possivel consultar o historico das faturas: '+(paymentHistory.error||adjustmentHistory.error).message);
  const paidMonths=new Set([...(paymentHistory.data||[]),...(adjustmentHistory.data||[])].map(p=>String(p.invoice_month).slice(0,7)));
  const planned=installmentDraft(null,C.householdId,total,count,day,card,paidMonths);
  const naturalDue=firstInvoiceDue(day,card.closing_day,card.due_day);
  const naturalMonth=`${naturalDue[0]}-${two(naturalDue[1]+1)}`;
  if(planned[0].invoice_due_on.slice(0,7)!==naturalMonth){
   const destination=brDate(planned[0].invoice_due_on);
   if(!confirm(`A fatura original ja possui historico financeiro. A primeira parcela sera lancada na fatura de ${destination}, e as seguintes serao deslocadas para manter o parcelamento. Confirmar?`))return;
  }
  const {data:purchase,error}=await sb.from('card_purchases').insert(data).select('id').single();if(error)throw error;
  const rows=planned.map(row=>({...row,purchase_id:purchase.id}));
  const result=await sb.from('card_installments').insert(rows);
  if(result.error){
    const cleanup=await sb.from('card_purchases').delete().eq('id',purchase.id).eq('household_id',C.householdId);
    throw Error('Falha ao criar parcelas. '+result.error.message+(cleanup.error?' A compra pode ter ficado sem parcelas; confira no Supabase.':''));
  }
 });
 const scopeSelect=form.elements.expense_scope;
 const responsibleWrap=form.querySelector('[data-responsible-wrap]');
 const responsibleSelect=form.elements.responsible_user_id;
 const syncResponsible=()=>{const isIndividual=scopeSelect.value==='individual';responsibleWrap.hidden=!isIndividual;responsibleSelect.disabled=!isIndividual;responsibleSelect.required=isIndividual;};
 scopeSelect.addEventListener('change',syncResponsible);syncResponsible();
 const manage=form.querySelector('[data-manage-categories]');
 if(manage)manage.addEventListener('click',()=>{form.closest('.card-modal-bg')?.remove();document.querySelector('[data-view="categories"]')?.click();});
 form.elements.purchased_on.value=new Date().toLocaleDateString('en-CA');return form;
}
async function onReady(){
 const {data:{user}}=await sb.auth.getUser();if(!user)return;
 currentUser=user;setStatus('');try{await fetchAll()}catch(e){setStatus('Falha ao carregar cartões: '+e.message)}
}
for(const [id,key] of [['cardPurchaseMonth','month'],['cardPurchaseYear','year'],['cardPurchaseCard','card']]){
 const control=el(id);
 if(control)control.addEventListener('change',()=>{purchasePeriod[key]=control.value;render()});
}
const resetPurchase=el('cardPurchaseCurrentMonth');
if(resetPurchase)resetPurchase.addEventListener('click',()=>{const now=new Date();purchasePeriod.month=two(now.getMonth()+1);purchasePeriod.year=String(now.getFullYear());purchasePeriod.card='all';render()});
el('addCardBtn').addEventListener('click',addCard);
el('addPurchaseBtn').addEventListener('click',addPurchase);
window.addEventListener('pfc:ready',onReady);
window.addEventListener('pfc:navigate',e=>{if(e.detail?.view==='cards')void onReady();});
})();
