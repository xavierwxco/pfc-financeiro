/* PFC/PPC 5.0.8 — Dashboard pessoal consolidado (leitura somente). */
(()=>{'use strict';
const $=id=>document.getElementById(id),sb=window.PFC_SB;
const brl=n=>Number(n||0).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
const cents=n=>Math.round(Number(n||0)*100);
const month=s=>String(s||'').slice(0,7);
let annualChart=null,seq=0;
function reset(){++seq;annualChart?.destroy();annualChart=null;if($('p508Categories'))$('p508Categories').replaceChildren();for(const id of ['p508Income','p508Manual','p508Cards','p508Consolidated'])if($(id))$(id).textContent='—';}
function newChart(old,id,config){old?.destroy();const ctx=$(id);return ctx&&window.Chart?new Chart(ctx,config):null;}
async function update(){if(!$('p508Income'))return;const user=window.PFC_CURRENT_USER;
 if(!user?.id)return;const request=++seq;
 $('p508Status').textContent='Atualizando relatório com os dados pessoais…';
 try{
  const results=await Promise.all([
   sb.from('ppc_transactions').select('id,entry_date,kind,category,amount').eq('owner_user_id',user.id),
   sb.from('ppc_personal_card_purchases').select('id,owner_user_id,purchase_date,category,amount,cancelled_at').eq('owner_user_id',user.id),
   sb.from('ppc_personal_card_expense_links').select('purchase_id,transaction_id').eq('owner_user_id',user.id)
  ]);
  for(const r of results)if(r.error)throw r.error;
  if(request!==seq||window.PFC_CURRENT_USER?.id!==user.id)return;
  const [entries,allPurchases,links]=results.map(r=>r.data||[]);
  const purchases=allPurchases.filter(x=>!x.cancelled_at),linked=new Set(links.map(x=>x.purchase_id));
  const chosen=$('p508Month').value,year=String($('p508Year').value||new Date().getFullYear());
  const incomes=entries.filter(x=>x.kind==='income'&&month(x.entry_date)===chosen).reduce((n,x)=>n+cents(x.amount),0);
  const manual=entries.filter(x=>x.kind==='expense'&&month(x.entry_date)===chosen).reduce((n,x)=>n+cents(x.amount),0);
  const cards=purchases.filter(x=>month(x.purchase_date)===chosen).reduce((n,x)=>n+cents(x.amount),0);
  const duplicate=purchases.filter(x=>month(x.purchase_date)===chosen&&linked.has(x.id)).reduce((n,x)=>n+cents(x.amount),0);
  const con=manual+cards-duplicate;
  $('p508Income').textContent=brl(incomes/100);$('p508Manual').textContent=brl(manual/100);$('p508Cards').textContent=brl(cards/100);$('p508Consolidated').textContent=brl(con/100);
  const groups=new Map();
  for(const e of entries.filter(x=>x.kind==='expense'&&month(x.entry_date)===chosen))groups.set(e.category,(groups.get(e.category)||0)+cents(e.amount));
  for(const x of purchases.filter(x=>month(x.purchase_date)===chosen&&!linked.has(x.id)))groups.set(x.category,(groups.get(x.category)||0)+cents(x.amount));
  // Lote 5: apenas apresentação; groups mantém exatamente a conciliação do PPC 5.0.8.
  const labels=[...groups.keys()].sort((a,b)=>groups.get(b)-groups.get(a)||String(a).localeCompare(String(b),'pt-BR'));
  const grandTotal=labels.reduce((sum,key)=>sum+groups.get(key),0);
  const ranked=$('p508Categories');
  const palette=['#2563eb','#0891b2','#0d9488','#7c3aed','#c2410c','#db2777','#64748b'];
  if($('p508CategoryCount'))$('p508CategoryCount').textContent=labels.length+' '+(labels.length===1?'categoria':'categorias');
  if(ranked){ranked.replaceChildren();
   if(!labels.length){ranked.textContent='Sem despesas de consumo para esta competência.';ranked.classList.add('pfc511-empty');}
   else {ranked.classList.remove('pfc511-empty');labels.forEach((key,i)=>{
    const amount=groups.get(key),pct=grandTotal?amount/grandTotal*100:0;
    const item=document.createElement('div');item.className='pfc511-ranked-row';item.setAttribute('role','listitem');
    const top=document.createElement('div');top.className='pfc511-ranked-top';
    const name=document.createElement('span');name.className='pfc511-ranked-name';name.textContent=(i+1)+'. '+(key||'Sem categoria');
    const value=document.createElement('span');value.className='pfc511-ranked-value';value.textContent=brl(amount/100)+' · '+pct.toLocaleString('pt-BR',{maximumFractionDigits:1})+'%';
    const track=document.createElement('div');track.className='pfc511-track';track.setAttribute('role','img');track.setAttribute('aria-label',`${key||'Sem categoria'}: ${brl(amount/100)}, ${pct.toLocaleString('pt-BR',{maximumFractionDigits:1})}% do total`);
    const fill=document.createElement('span');fill.className='pfc511-track-fill';fill.style.width=pct+'%';fill.style.background=palette[i%palette.length];
    top.append(name,value);track.append(fill);item.append(top,track);ranked.append(item);
   });}
  }
  const monthly=[];for(let m=1;m<=12;m++){const ym=year+'-'+String(m).padStart(2,'0');let total=0;
   for(const t of entries)if(t.kind==='expense'&&month(t.entry_date)===ym)total+=cents(t.amount);
   for(const p of purchases)if(month(p.purchase_date)===ym&&!linked.has(p.id))total+=cents(p.amount);
   monthly.push(total/100);
  }
  if($('p508AnnualTotal'))$('p508AnnualTotal').textContent=brl(monthly.reduce((sum,n)=>sum+n,0));
  annualChart=newChart(annualChart,'p508Annual',{type:'line',data:{labels:['Jan','Fev','Mar','Abr','Mai','Jun','Jul','Ago','Set','Out','Nov','Dez'],datasets:[{label:'Consumo consolidado (R$)',data:monthly,borderColor:'#2563eb',backgroundColor:'rgba(37,99,235,.10)',fill:true,tension:.28,pointRadius:3,pointHoverRadius:5,borderWidth:2.5}]},options:{responsive:true,maintainAspectRatio:false,interaction:{intersect:false,mode:'index'},plugins:{legend:{display:false},tooltip:{callbacks:{label:ctx=>brl(ctx.parsed.y)}}},scales:{y:{beginAtZero:true,ticks:{callback:v=>brl(v)}},x:{grid:{display:false}}}}});
  $('p508Status').textContent='Atualizado. Faturas pagas não são somadas novamente; rubricas do contracheque permanecem analíticas.';
 }catch(err){if(request===seq){$('p508Status').textContent='Não foi possível consultar o relatório: '+(err.message||err);console.error(err);}}
}
function init(){if(!$('p508Month'))return;const d=new Date(),ym=d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0');$('p508Month').value=ym;$('p508Year').value=String(d.getFullYear());void update();}
$('p508Month')?.addEventListener('change',()=>{if($('p508Month').value)$('p508Year').value=$('p508Month').value.slice(0,4);void update();});
$('p508Year')?.addEventListener('change',()=>void update());$('p508Refresh')?.addEventListener('click',()=>void update());
window.addEventListener('pfc:ready',init);
window.addEventListener('pfc:navigate',e=>{if(e.detail?.view==='ppc')void update();});
window.addEventListener('ppc:wallet-changed',()=>void update());
sb?.auth?.onAuthStateChange?.(ev=>{if(ev==='SIGNED_OUT')reset();});
})();
