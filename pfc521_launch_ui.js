/* PFC 5.0.21 - interface de Lancamentos apenas. Nenhuma escrita no banco. */
(()=>{'use strict';
 const $=id=>document.getElementById(id);
 function setup(){
  const view=$('view-transactions'), panel=$('editPanel'), transaction=$('transactionForm'), edit=$('editForm');
  if(!view||!panel||!transaction||!edit)return;
  const main=view.querySelector(':scope > article.panel');
  for(const el of [main,panel])el?.classList.add('p521-card');
  function iconize(p,icon){const title=p?.querySelector('.panel-head h2');if(!title||title.querySelector('.p521-icon'))return;const mark=document.createElement('span');mark.className='p521-icon';mark.setAttribute('aria-hidden','true');mark.textContent=icon;title.prepend(mark);}
  iconize(main,'↕');iconize(panel,'✓');
  transaction.classList.add('p521-form');edit.classList.add('p521-form');
  function bindClassification(form,typeName,scopeName,ownerName){
   const type=form.querySelector(`select[name="${typeName}"]`),scope=form.querySelector(`select[name="${scopeName}"]`),owner=form.querySelector(`select[name="${ownerName}"]`);
   if(!type||!scope)return;
   const label=scope.closest('label');if(!label)return;
   const ownerLabel=owner?.closest('label');
   const ownerText=ownerLabel&&[...ownerLabel.childNodes].find(n=>n.nodeType===Node.TEXT_NODE);
   const originalOwnerText=ownerText?.nodeValue||'Quem pagou';
   const originalOptions=[...scope.options].map(o=>({value:o.value,text:o.textContent}));
   const status=document.createElement('p');status.className='p521-class-help';
   status.textContent='Receita não participa do rateio de despesas 50/50.';
   label.insertAdjacentElement('afterend',status);
   let lastExpenseScope=scope.value==='common'?'common':'individual';
   let wasIncome=false;
   function setScopeOptions(income){
    if(income){
     if(!(scope.options.length===1&&scope.options[0].value==='individual'&&scope.options[0].textContent==='Receita')){
      scope.replaceChildren(new Option('Receita','individual'));
     }
     scope.value='individual';
    }else{
     if(scope.options.length===1&&scope.options[0].textContent==='Receita'){
      scope.replaceChildren(...originalOptions.map(x=>new Option(x.text,x.value)));
     }
     scope.value=lastExpenseScope;
    }
   }
   function update(){
    const income=type.value==='income';
    // Este campo agora permanece visivel: 'Receita' substitui a legenda incorreta.
    if(!income&&!wasIncome&&scope.value==='common')lastExpenseScope='common';
    setScopeOptions(income);
    scope.disabled=income;
    label.hidden=false;
    label.style.removeProperty('display');
    status.hidden=!income;
    if(ownerText)ownerText.nodeValue=income?'Quem recebeu':originalOwnerText;
    wasIncome=income;
   }
   type.addEventListener('change',()=>{
    if(!wasIncome&&type.value==='income')lastExpenseScope=scope.value==='common'?'common':'individual';
    queueMicrotask(update);
   });
   scope.addEventListener('change',()=>{if(type.value==='expense')lastExpenseScope=scope.value==='common'?'common':'individual'});
   form.addEventListener('reset',()=>queueMicrotask(()=>{lastExpenseScope='individual';wasIncome=false;update()}));
   if(form===transaction)window.addEventListener('pfc:transactionFormOpened',()=>queueMicrotask(update));
   else{
    const overlay=$('editModal');
    if(overlay)new MutationObserver(()=>{if(overlay.classList.contains('open'))queueMicrotask(update)}).observe(overlay,{attributes:true,attributeFilter:['class']});
   }
   update();
  }
  bindClassification(transaction,'type','expenseScope','owner');
  bindClassification(edit,'type','expense_scope','person_user_id');
 }
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',setup,{once:true});else setup();
})();
