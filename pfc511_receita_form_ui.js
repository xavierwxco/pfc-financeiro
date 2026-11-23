/* PFC 5.0.11 - Lote 2 - correção visual do formulário de lançamentos.
   Atua somente em #transactionForm. Não altera gravação ou dados.
*/
(() => {
  'use strict';
  function setup() {
    const form = document.getElementById('transactionForm');
    if (!form || form.dataset.pfc511ReceitaUi === '1') return;
    const type = form.querySelector('select[name="type"]');
    const owner = form.querySelector('select[name="owner"]');
    const scope = form.querySelector('select[name="expenseScope"]');
    if (!type || !owner || !scope) return;
    const ownerLabel = owner.closest('label');
    const scopeLabel = scope.closest('label');
    if (!ownerLabel || !scopeLabel) return;

    // Trocar somente o nó de texto do rótulo: preservar select e eventos.
    const textNode = [...ownerLabel.childNodes].find(n => n.nodeType === Node.TEXT_NODE);
    if (!textNode) return;
    const initialOwnerLabel = textNode.nodeValue;
    const initialScopeValue = scope.value;
    let lastExpenseScope = initialScopeValue;

    function update() {
      const income = type.value === 'income';
      textNode.nodeValue = income ? 'Quem recebeu' : initialOwnerLabel;
      scopeLabel.hidden = income;
      scope.disabled = income;
      if (income) {
        scope.value = 'individual';
      } else {
        scope.value = lastExpenseScope;
      }
    }
    type.addEventListener('change', () => {
      if (type.value !== 'income') lastExpenseScope = scope.value;
      update();
    });
    scope.addEventListener('change', () => {
      if (type.value === 'expense') lastExpenseScope = scope.value;
    });
    form.addEventListener('reset', () => {
      lastExpenseScope = initialScopeValue;
      queueMicrotask(update);
    });
    window.addEventListener('pfc:transactionFormOpened', () => queueMicrotask(update));
    form.dataset.pfc511ReceitaUi = '1';
    update();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', setup, {once:true});
  else setup();
})();
