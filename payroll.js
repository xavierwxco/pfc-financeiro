/* PPC 5.0.3 — demonstrativos privados, snapshots por competencia; NENHUM lancamento automatico no PPC/PFC. */
(()=>{'use strict';
 const $=id=>document.getElementById(id), sb=window.PFC_SB;
 const money=n=>new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(n||0);
 const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const yearMonth=d=>d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0');
 const monthFirst=s=>s+'-01';
 const rounded=n=>Math.round((Number(n)+Number.EPSILON)*100)/100;
 const DEFINITIONS=[
  {key:'habilitacao',name:'Adicional de habilitação',pct:45},
  {key:'militar',name:'Adicional militar',pct:16},
  {key:'disponibilidade',name:'Adicional de disponibilidade',pct:12}
 ];
 const BASE_ITEMS=[
  {kind:'income',name:'Soldo militar da ativa',category:'Salário',formula:'base'},
  {kind:'income',name:'Adicional de habilitação',category:'Salário',formula:'habilitacao'},
  {kind:'income',name:'Adicional militar',category:'Salário',formula:'militar'},
  {kind:'income',name:'Adicional de disponibilidade',category:'Salário',formula:'disponibilidade'},
  {kind:'income',name:'Auxílio alimentação',category:'Benefícios',amount:0},
  {kind:'income',name:'Auxílio transporte',category:'Benefícios',amount:0},
  {kind:'income',name:'Adicional natalino (13º)',category:'13º salário',amount:0},
  {kind:'income',name:'Férias',category:'Férias',amount:0},
  {kind:'deduction',name:'FHE - Financiamento imobiliário',category:'Moradia',amount:0},
  {kind:'deduction',name:'Assistência médico-hospitalar',category:'Saúde',amount:0},
  {kind:'deduction',name:'Assistência médico-hospitalar - dependente',category:'Saúde',amount:0},
  {kind:'deduction',name:'HOSPAER AF',category:'Saúde',amount:0},
  {kind:'deduction',name:'Desconto auxílio transporte',category:'Transporte',amount:0},
  {kind:'deduction',name:'Pensão militar',category:'Previdência',amount:0},
  {kind:'deduction',name:'Imposto de renda',category:'Impostos',amount:0},
  {kind:'deduction',name:'IR adicional natalino',category:'Impostos',amount:0}
 ];
 let userId=null,configs=[],slips=[],currentConfig=null,loadedId=null,charts=[],items=[],activeCategories={income:[],deduction:[]},walletLinks=[],incomeEntries=[],configAudit=[];
 let slipRectifying=false;
 const info=msg=>{if($('payrollMessage'))$('payrollMessage').textContent=msg||''};
 const defaultPaid=m=>{let [y,mm]=m.split('-').map(Number);return new Date(Date.UTC(y,mm,5)).toISOString().slice(0,10)};
 function fillRates(){const c=configs[0];$('payrollRates').innerHTML=DEFINITIONS.map(d=>`<div class="payroll-rate"><label for="payrollRate_${d.key}">${esc(d.name)} (%)</label><input id="payrollRate_${d.key}" type="number" min="0" max="200" step="0.01" value="${c?.rates?.[d.key]??d.pct}" required></div>`).join('');if(c){$('payrollRank').value=c.rank_name;$('payrollBase').value=c.base_salary;}}
 async function load(){const owner=window.PFC_CURRENT_USER?.id;if(!owner)return;userId=owner;
  try{const [c,s,cat,links,tx,audit]=await Promise.all([
    sb.from('ppc_payroll_configs').select('*').eq('owner_user_id',owner).order('effective_month',{ascending:false}),
    sb.from('ppc_payroll_slips').select('*').eq('owner_user_id',owner).order('competence',{ascending:false}),
    sb.from('pfc_categories').select('kind,name').eq('household_id',window.PFC_CONFIG.householdId).eq('active',true),
    sb.from('ppc_payroll_wallet_links').select('slip_id,transaction_id,link_method').eq('owner_user_id',owner),
    sb.from('ppc_transactions').select('id,kind,entry_date,category,amount,description').eq('owner_user_id',owner).eq('kind','income'),
    sb.from('ppc_payroll_config_audit').select('config_id,actor_user_id,reason,previous_record,revised_record,recorded_at').eq('owner_user_id',owner).order('recorded_at',{ascending:false}).limit(100)]);
   for(const r of [c,s,cat,links,tx,audit])if(r.error)throw r.error;
   if(userId!==owner)return;
   configs=c.data||[];slips=s.data||[];walletLinks=links.data||[];incomeEntries=tx.data||[];configAudit=audit.data||[];
   activeCategories={income:(cat.data||[]).filter(x=>x.kind==='income').map(x=>x.name),deduction:(cat.data||[]).filter(x=>x.kind==='expense').map(x=>x.name)};
   fillRates();
   renderConfigHistory();
   drawReports();applyMonth(false);refreshWalletIntegration();renderConfigSelection();
  }catch(e){info('Não foi possível carregar contracheques: '+e.message)}
 }
 function renderConfigHistory(){
  const el=$('payrollConfigHistory');if(!el)return;
  const vigente=configs.length?'<strong>Vigências cadastradas (valores atuais)</strong>'+configs.map(x=>`<p>${esc(x.effective_month.slice(0,7))} · ${esc(x.rank_name)} · ${money(Number(x.base_salary))}</p>`).join(''):'Nenhuma configuração cadastrada.';
  const history=configAudit.length?configAudit.map(a=>{
   const prev=a.previous_record||{},next=a.revised_record||{};
   const moment=a.recorded_at?new Date(a.recorded_at).toLocaleString('pt-BR'):'Data indisponível';
   const fmtRates=o=>Object.entries(o||{}).map(([k,v])=>`${esc(k)}: ${esc(v)}%`).join(' · ')||'Sem índices';
   return `<div class="payroll-audit-entry" style="border-top:1px solid #d8dce4;padding:10px 0;overflow-wrap:anywhere"><strong>${esc(String(prev.effective_month||next.effective_month||'').slice(0,7))} · ${esc(moment)}</strong><p><b>Antes:</b> ${esc(prev.rank_name||'')} · ${money(Number(prev.base_salary||0))}<br>${fmtRates(prev.rates)}</p><p><b>Depois:</b> ${esc(next.rank_name||'')} · ${money(Number(next.base_salary||0))}<br>${fmtRates(next.rates)}</p><p><b>Motivo:</b> ${esc(a.reason||'')}</p><small>Responsável: ${a.actor_user_id===userId?'Você':'Outro usuário'}</small></div>`;
  }).join(''):'<p>Nenhuma retificação registrada.</p>';
  el.innerHTML=vigente+'<section aria-label="Histórico auditado de retificações"><strong>Histórico de retificações (últimas 100)</strong>'+history+'</section>';
 }
 function applicable(month){return configs.find(x=>x.effective_month<=monthFirst(month))||null}
 function addLine(x){items.push({...x,amount:rounded(x.amount||0)});drawItems()}
 function pullItems(){const root=$('payrollItems');for(const [i,x] of [...root.querySelectorAll('.payroll-line')].entries()){
  items[i]={...items[i],name:x.querySelector('.line-name').value,category:x.querySelector('.line-category').value,amount:rounded(Number(x.querySelector('.line-amount').value))};}
 }
 function categoryFor(x){const options=activeCategories[x.kind]||[];
  if(options.includes(x.category))return x.category;
  const preferred={'Benefícios':'Outros','Previdência':'Outros','Impostos':'Outros'}[x.category];
  if(preferred&&options.includes(preferred))return preferred;
  return options.find(c=>c.toLocaleLowerCase('pt-BR')===String(x.category).toLocaleLowerCase('pt-BR')) || (options.includes('Outros')?'Outros':(options[0]||x.category));
 }
 function drawItems(){const root=$('payrollItems');root.innerHTML=items.map((x,i)=>{const options=activeCategories[x.kind]||[];
  const choices=[...new Set([x.category,...options])];
  return `<div class="payroll-line" data-i="${i}"><span class="payroll-type">${x.kind==='income'?'RENDIMENTO':'DESCONTO'}</span><input aria-label="Rubrica" class="line-name" maxlength="120" value="${esc(x.name)}"><select aria-label="Categoria da carteira" class="line-category">${choices.map(c=>`<option value="${esc(c)}" ${c===x.category?'selected':''}>${esc(c)}${options.includes(c)?'':' (categoria histórica)'}</option>`).join('')}</select><input aria-label="Valor" class="line-amount" type="number" min="0" max="99999999999" step="0.01" value="${Number(x.amount||0).toFixed(2)}"><button type="button" aria-label="Remover rubrica" data-remove="${i}">×</button></div>`;}).join('');calc()}

 function calc(){let inc=0,ded=0;for(const x of items){if(x.kind==='income')inc+=Number(x.amount||0);else ded+=Number(x.amount||0)}
  $('payrollGross').textContent=money(inc);$('payrollDeductions').textContent=money(ded);$('payrollNet').textContent=money(inc-ded);
  const expected=$('payrollExpectedNet').value;
  $('payrollDifference').textContent=expected===''?'Informe o valor líquido do documento para conferir.':`Diferença em relação ao documento: ${money(rounded(inc-ded-Number(expected)))}`;
  return {inc:rounded(inc),ded:rounded(ded),net:rounded(inc-ded)};
 }
 function applyMonth(copy){const month=$('payrollMonth').value;if(!month)return;const existing=slips.find(x=>x.competence===monthFirst(month));loadedId=existing?.id||null;
  if(existing){currentConfig={rank_name:existing.rank_snapshot,base_salary:existing.base_salary_snapshot,rates:existing.rates_snapshot};items=(existing.items||[]).map(x=>({...x}));$('payrollPaid').value=existing.payment_date;$('payrollExpectedNet').value=existing.expected_net==null?'':existing.expected_net;
   $('payrollCurrentConfig').textContent=`${existing.status==='confirmed'?'CONFIRMADO · SOMENTE LEITURA':'RASCUNHO'} · ${existing.rank_snapshot} · Soldo ${money(Number(existing.base_salary_snapshot))}. Valores congelados na competência.`;
   slipRectifying=false;drawItems();lock(existing.status==='confirmed');renderRectifyActions(existing);refreshWalletIntegration();return;
  }
  slipRectifying=false;currentConfig=applicable(month);lock(false);renderRectifyActions(null);$('payrollPaid').value=defaultPaid(month);$('payrollExpectedNet').value='';
  if(!currentConfig){items=[];drawItems();refreshWalletIntegration();$('payrollCurrentConfig').textContent='Nenhuma configuração de soldo vigente nessa competência. Cadastre primeiro a vigência.';return;}
  const base=Number(currentConfig.base_salary);
  const prior=copy?slips.find(x=>x.competence<monthFirst(month)):null;
  // Rubricas adicionais copiadas apenas no comando explícito; eventuais não são copiadas por padrão.
  items=BASE_ITEMS.map(x=>({...x,amount: x.formula==='base'?base:x.formula?rounded(base*Number(currentConfig.rates[x.formula]||0)/100):0}));
  if(prior){const map=new Map(prior.items.map(x=>[x.kind+'|'+x.name,x]));items=items.map(x=>{
    if(x.formula)return x;
    if(/natalino|férias/i.test(x.name))return x;
    const previous=map.get(x.kind+'|'+x.name);return previous?{...x,amount:Number(previous.amount)}:x;
  });}
  items=items.map(x=>({...x,category:categoryFor(x)}));
  $('payrollCurrentConfig').textContent=`Vigência ${currentConfig.effective_month.slice(0,7)} · ${currentConfig.rank_name} · Soldo ${money(base)}. Índices usados: ${DEFINITIONS.map(d=>`${d.name}: ${currentConfig.rates[d.key]??0}%`).join(' | ')}`;
  drawItems();refreshWalletIntegration();
 }
 function lock(locked){for(const x of $('payrollSlipForm').querySelectorAll('input,button,select'))if(x.id!=='payrollMonth')x.disabled=locked;
  for(const x of [$('payrollAddIncome'),$('payrollAddDeduction'),$('payrollCopy'),$('payrollPrepare')])x.disabled=locked;
  for(const x of $('payrollItems').querySelectorAll('input,select,button'))x.disabled=locked;
 }
 async function saveConfig(e){e.preventDefault();if(!userId)return;
  const month=$('payrollEffective').value,base=Number($('payrollBase').value),rank=$('payrollRank').value.trim();
  const rates=Object.fromEntries(DEFINITIONS.map(d=>[d.key,Number($('payrollRate_'+d.key).value)]));
  if(!month||month<yearMonth(new Date()))return info('A configuração nova deve valer a partir do mês atual ou de uma competência futura.');
  if(!Number.isFinite(base)||base<=0||Object.values(rates).some(v=>!Number.isFinite(v)||v<0||v>200))return info('Confira o soldo e os índices.');
  if(configs.some(x=>x.effective_month===monthFirst(month)))return info('Já existe configuração nessa vigência. Escolha o próximo mês aplicável.');
  if(!confirm(`Criar nova configuração válida a partir de ${month}? Não altera contracheques antigos e não permite editar essa vigência depois.`))return;
  const {error}=await sb.from('ppc_payroll_configs').insert({owner_user_id:userId,effective_month:monthFirst(month),rank_name:rank,base_salary:base,rates});
  if(error)return info('Não foi possível salvar configuração: '+error.message);await load();info('Nova vigência salva. Contracheques anteriores preservados.');
 }
 async function saveSlip(confirmSlip){if(!userId)return;pullItems();const month=$('payrollMonth').value,paid=$('payrollPaid').value;
  if(!month||!paid||!currentConfig)return info('Selecione competência, pagamento e uma configuração válida.');
  if(!items.length)return info('Adicione pelo menos uma rubrica.');
  for(const x of items)if(!x.name.trim()||!x.category.trim()||!Number.isFinite(x.amount)||x.amount<0)return info('Confira as rubricas, categorias e valores.');
  const total=calc(),expected=$('payrollExpectedNet').value;
  if(confirmSlip&&(expected===''||Math.abs(total.net-Number(expected))>0.009))return info('O líquido calculado não confere com o contracheque. Corrija antes de confirmar.');
  const old=slips.find(x=>x.competence===monthFirst(month));if(slipRectifying)return info('Use o botao Salvar retificacao auditada.');if(old?.status==='confirmed')return info('Competência já confirmada. O histórico é imutável.');
  if(confirmSlip&&!confirm(`Confirmar contracheque da competência ${month}, pago em ${paid}? Depois não poderá editar. Não cria lançamento financeiro automaticamente.`))return;
  const payload={owner_user_id:userId,competence:monthFirst(month),payment_date:paid,rank_snapshot:currentConfig.rank_name,base_salary_snapshot:Number(currentConfig.base_salary),rates_snapshot:currentConfig.rates,items:items.map(x=>({kind:x.kind,name:x.name.trim(),category:x.category.trim(),amount:x.amount.toFixed(2)})),expected_net:expected===''?null:Number(expected),status:confirmSlip?'confirmed':'draft'};
  let res;if(old)res=await sb.from('ppc_payroll_slips').update(payload).eq('id',old.id).eq('owner_user_id',userId).select('id');else res=await sb.from('ppc_payroll_slips').insert(payload).select('id');
  if(res.error)return info('Não foi possível salvar contracheque: '+res.error.message);
  await load();applyMonth(false);info(confirmSlip?'Contracheque confirmado e congelado. Nenhuma movimentação criada automaticamente.':'Rascunho salvo.');
 }
 function aggregate(rows){const totals={};for(const slip of rows)for(const item of slip.items||[]){const key=(item.kind==='income'?'Rendimentos: ':'Descontos: ')+item.category;totals[key]=rounded((totals[key]||0)+Number(item.amount||0));}return totals;}
 function graph(id,rows){const el=$(id);if(!el||typeof Chart==='undefined')return;const data=aggregate(rows);if(el._payrollChart)el._payrollChart.destroy();
  el._payrollChart=new Chart(el,{type:'bar',data:{labels:Object.keys(data),datasets:[{label:'Total por categoria (R$)',data:Object.values(data),backgroundColor:Object.keys(data).map(k=>k.startsWith('Rendimentos')?'#3776c5':'#db9762')}]},options:{indexAxis:'y',responsive:true,plugins:{legend:{display:false}},scales:{x:{beginAtZero:true}}}});
 }
 function drawReports(){const month=$('payrollReportMonth').value,year=String($('payrollReportYear').value||'');graph('payrollMonthChart',slips.filter(s=>s.competence.slice(0,7)===month));graph('payrollYearChart',slips.filter(s=>s.competence.slice(0,4)===year));}
 $('payrollEffective').min=yearMonth(new Date());$('payrollEffective').value=yearMonth(new Date());
 const current=new Date(),last=new Date(current.getFullYear(),current.getMonth()-1,1);
 $('payrollMonth').value=yearMonth(last);$('payrollReportMonth').value=yearMonth(last);$('payrollReportYear').value=String(last.getFullYear());
 $('payrollConfigForm').addEventListener('submit',e=>void saveConfig(e));
 $('payrollPrepare').addEventListener('click',()=>applyMonth(false));$('payrollCopy').addEventListener('click',()=>applyMonth(true));
 $('payrollMonth').addEventListener('change',()=>applyMonth(false));
 $('payrollAddIncome').addEventListener('click',()=>{pullItems();addLine({kind:'income',name:'Nova rubrica',category:categoryFor({kind:'income',category:'Outros'}),amount:0})});
 $('payrollAddDeduction').addEventListener('click',()=>{pullItems();addLine({kind:'deduction',name:'Novo desconto',category:categoryFor({kind:'deduction',category:'Outros'}),amount:0})});
 $('payrollItems').addEventListener('input',()=>{if(!slipRectifying && slips.find(x=>x.id===loadedId)?.status==='confirmed')return;pullItems();calc()});
 $('payrollItems').addEventListener('click',e=>{const b=e.target.closest('[data-remove]');if(!b||b.disabled)return;pullItems();items.splice(Number(b.dataset.remove),1);drawItems()});
 $('payrollExpectedNet').addEventListener('input',calc);
 $('payrollDraft').addEventListener('click',()=>void saveSlip(false));$('payrollSlipForm').addEventListener('submit',e=>{e.preventDefault();void saveSlip(true)});
 $('payrollRefresh').addEventListener('click',()=>void load());$('payrollReportMonth').addEventListener('change',drawReports);$('payrollReportYear').addEventListener('change',drawReports);
 function refreshWalletIntegration(){const root=$('payrollWalletIntegration');if(!root)return;
  const month=$('payrollMonth').value;const slip=slips.find(x=>x.competence===monthFirst(month));
  if(!slip||slip.status!=='confirmed'){
   root.innerHTML='<p class="ppc-private-note">Confirme o contracheque para vincular o líquido à carteira. Não cria despesas dos descontos.</p>';return;
  }
  const link=walletLinks.find(x=>x.slip_id===slip.id);
  if(link){root.innerHTML=`<p class="ppc-linked-ok">✓ Receita líquida vinculada à carteira (${money(Number(slip.net_total))}) · ${esc(slip.payment_date)}. Não pode ser editada/excluída pela carteira; compartilhamento opcional em Minhas movimentações.</p>`;return;}
  const matches=incomeEntries.filter(t=>t.entry_date===slip.payment_date && Number(t.amount)===Number(slip.net_total) && String(t.category).toLocaleLowerCase('pt-BR')==='salário');
  root.innerHTML=`<p class="ppc-private-note">Líquido ${money(Number(slip.net_total))} · pagamento ${esc(slip.payment_date)}. Só uma receita poderá ser vinculada.</p>`+
  (matches.length?`<label>Vincular receita que já está na carteira<select id="payrollExistingIncome"><option value="">Selecione uma receita</option>${matches.map(t=>`<option value="${esc(t.id)}">${esc(t.description)} · ${esc(t.category)} · ${money(Number(t.amount))}</option>`).join('')}</select></label><button class="outline-btn" type="button" id="payrollLinkExisting">Vincular sem duplicar</button>`:'')+
  '<button type="button" class="primary-btn" id="payrollPostNet">Registrar líquido uma única vez na carteira</button>';
  const btn=$('payrollPostNet');btn.addEventListener('click',()=>void integrate(slip.id,null));
  $('payrollLinkExisting')?.addEventListener('click',()=>{const id=$('payrollExistingIncome').value;if(!id)return info('Selecione uma receita existente.');void integrate(slip.id,id)});
 }
 async function integrate(slipId,existing){if(!userId)return;
  const prompt=existing?'Vincular a receita já existente ao contracheque, sem criar outra?':
    'Criar UMA receita do salário líquido na carteira? Confira antes se já lançou o mesmo salário manualmente.';
  if(!confirm(prompt))return;
  for(const b of $('payrollWalletIntegration').querySelectorAll('button'))b.disabled=true;
  try{const result=existing?await sb.rpc('ppc_payroll_link_existing',{p_slip_id:slipId,p_transaction_id:existing}):await sb.rpc('ppc_payroll_post_net',{p_slip_id:slipId});
   if(result.error)throw result.error;
   await load();info('Salário líquido vinculado sem duplicidade. Se desejar, compartilhe essa receita na carteira PPC.');
   window.dispatchEvent(new Event('ppc:wallet-changed')); // atualiza a carteira, sem reinicializar o contracheque
  }catch(e){info('Não foi possível integrar: '+e.message);refreshWalletIntegration();}
 }
 function renderRectifyActions(existing){
  const start=$('payrollRectifyStart'),save=$('payrollRectifySave');
  if(!start||!save)return;
  start.hidden=!existing||existing.status!=='confirmed'||slipRectifying;
  save.hidden=!slipRectifying;
  start.style.display=start.hidden?'none':'';save.style.display=save.hidden?'none':'';
  start.disabled=!!existing&&walletLinks.some(l=>l.slip_id===existing.id);
  start.title=start.disabled?'Contracheque vinculado a receita: retificacao bloqueada':'';
 }
 async function rectifySlip(){
  if(!userId||!slipRectifying)return;
  pullItems();const old=slips.find(x=>x.id===loadedId);
  if(!old||old.status!=='confirmed')return info('Carregue um contracheque confirmado.');
  if(walletLinks.some(l=>l.slip_id===old.id))return info('Contracheque vinculado: retificacao bloqueada.');
  const expected=$('payrollExpectedNet').value,paid=$('payrollPaid').value;
  const total=calc();
  if(!paid||expected===''||!Number.isFinite(Number(expected))||Number(expected)<0||Math.abs(total.net-Number(expected))>=0.01)return info('Informe data e liquido conferido; ajuste as rubricas ate a diferenca ficar zerada.');
  const reason=prompt('Motivo da retificacao do contracheque (minimo 10 caracteres):');
  if(reason===null)return;
  if(reason.trim().length<10||reason.trim().length>500)return info('Informe um motivo entre 10 e 500 caracteres.');
  if(!confirm('Retificar o contracheque confirmado, preservando a versao anterior em auditoria? Nao cria receita no PPC.'))return;
  const payload=items.map(x=>({kind:x.kind,name:x.name.trim(),category:x.category.trim(),amount:Number(x.amount).toFixed(2)}));
  const result=await sb.rpc('ppc_payroll_rectify_slip',{p_slip_id:old.id,p_items:payload,p_payment_date:paid,p_expected_net:Number(expected),p_reason:reason.trim()});
  if(result.error)return info('Retificacao nao realizada: '+result.error.message);
  slipRectifying=false;await load();info('Retificacao auditada salva; registro segue confirmado.');
 }
 function renderConfigSelection(){
  const select=$('payrollConfigSelect');if(!select)return;
  const old=select.value;
  select.innerHTML='<option value="">Selecione uma vigencia existente</option>'+configs.map(c=>`<option value="${esc(c.id)}">${esc(c.effective_month.slice(0,7))} · ${esc(c.rank_name)} · ${money(Number(c.base_salary))}</option>`).join('');
  if(configs.some(c=>c.id===old))select.value=old;
 }
 async function rectifyConfig(){
  const id=$('payrollConfigSelect').value,c=configs.find(x=>x.id===id);
  if(!c)return info('Selecione uma vigencia existente para retificar.');
  const rank=$('payrollRank').value.trim(),base=Number($('payrollBase').value);
  const rates={...c.rates,...Object.fromEntries(DEFINITIONS.map(d=>[d.key,Number($('payrollRate_'+d.key).value)]))};
  if(rank.length<2||base<=0||!Number.isFinite(base)||Object.values(rates).some(v=>!Number.isFinite(v)||v<0||v>200))return info('Confira graduacao, soldo e indices.');
  if(rank===c.rank_name.trim()&&Number(base)===Number(c.base_salary)&&JSON.stringify(Object.keys(rates).sort().map(k=>[k,Number(rates[k])]))===JSON.stringify(Object.keys(c.rates||{}).sort().map(k=>[k,Number(c.rates[k])])))return info('Nenhuma alteracao identificada. Modifique graduacao, soldo ou um indice para retificar.');
  const reason=prompt('Motivo da retificacao da vigencia (minimo 10 caracteres):');if(reason===null)return;
  if(reason.trim().length<10||reason.trim().length>500)return info('Motivo obrigatorio de 10 a 500 caracteres.');
  if(!confirm('Retificar esta vigencia? Contracheques ja salvos NAO serao recalculados e manterao os snapshots originais.'))return;
  const r=await sb.rpc('ppc_payroll_rectify_config',{p_config_id:id,p_rank_name:rank,p_base_salary:base,p_rates:rates,p_reason:reason.trim()});
  if(r.error)return info('Retificacao de vigencia nao realizada: '+r.error.message);
  await load();
  const confirmed=configAudit.some(a=>a.config_id===id&&a.reason===reason.trim()&&a.revised_record?.rank_name===rank&&Number(a.revised_record?.base_salary)===base&&Object.keys(rates).every(k=>Number(a.revised_record?.rates?.[k])===Number(rates[k])));
  info(confirmed?'Vigencia retificada com auditoria verificada. Contracheques existentes mantidos.':'Operacao retornou sem erro, mas a auditoria nao foi confirmada na leitura. Nao repita; confira no SQL Editor.');
 }
 const slipActions=document.createElement('div');slipActions.className='payroll-actions';
 slipActions.innerHTML='<button type="button" class="outline-btn" id="payrollRectifyStart" hidden>Solicitar retificacao</button><button type="button" class="primary-btn" id="payrollRectifySave" hidden>Salvar retificacao auditada</button>';
 $('payrollSlipForm').after(slipActions);
 $('payrollRectifyStart').addEventListener('click',()=>{
  const old=slips.find(x=>x.id===loadedId);
  if(!old||old.status!=='confirmed'||walletLinks.some(l=>l.slip_id===old.id))return info('Retificacao indisponivel.');
  slipRectifying=true;lock(false);
  $('payrollDraft').disabled=true;
  $('payrollSlipForm').querySelector('button[type="submit"]').disabled=true;
  renderRectifyActions(old);
  info('Modo retificacao: ajuste rubricas, informe liquido real e clique em Salvar retificacao auditada.');
 });
 $('payrollRectifySave').addEventListener('click',()=>void rectifySlip());
 const configActions=document.createElement('div');configActions.className='payroll-actions';
 configActions.innerHTML='<label>Retificar vigencia existente<select id="payrollConfigSelect"><option value="">Selecione uma vigencia existente</option></select></label><button type="button" class="outline-btn" id="payrollRectifyConfig">Retificar soldo e indices</button>';
 $('payrollConfigForm').after(configActions);
 $('payrollConfigSelect').addEventListener('change',()=>{
  const c=configs.find(x=>x.id===$('payrollConfigSelect').value);if(!c)return;
  $('payrollEffective').value=c.effective_month.slice(0,7);
  $('payrollRank').value=c.rank_name;$('payrollBase').value=c.base_salary;
  for(const d of DEFINITIONS)$('payrollRate_'+d.key).value=c.rates[d.key]??d.pct;
  info('Vigencia selecionada. Use Retificar soldo e indices; nao use Salvar nova vigencia.');
 });
 $('payrollRectifyConfig').addEventListener('click',()=>void rectifyConfig());
 $('payrollMonth').addEventListener('change',refreshWalletIntegration);
 window.addEventListener('pfc:ready',()=>{userId=null;configs=[];slips=[];currentConfig=null;items=[];drawItems();void load()});
 window.addEventListener('pfc:navigate',e=>{if(e.detail?.view==='ppc')void load();});
 sb?.auth?.onAuthStateChange(e=>{if(e==='SIGNED_OUT'){userId=null;configs=[];slips=[];items=[];currentConfig=null;drawItems();drawReports();}});
})();
