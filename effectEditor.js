// Éditeur commun à Admin et Gestion ; les données de référence sont injectées par la page.
(function (root) {
  function create(val, options = {}) {
    const { resources: resourceSelect = [], pages: pageSelect = [], buildings: buildingPropsSelect = [],
      infrastructures: infraPropsSelect = [], tags: tagsSelect = [], createCostEditor,
      context: effectContext = 'barony' } = options;
    function openInstantProductionPopup(initial, onSave) {
      const overlay = document.createElement('div');
      overlay.className = 'popup-overlay';
      const popup = document.createElement('div');
      popup.className = 'popup';

      const resDiv = document.createElement('div');
      const resLabel = document.createElement('label');
      resLabel.textContent = 'Ressource';
      const resSel = document.createElement('select');
      const blank = document.createElement('option');
      blank.value = '';
      resSel.appendChild(blank);
      resourceSelect.forEach(o => {
        const op = document.createElement('option');
        op.value = o.id;
        op.textContent = o.name;
        if (initial.resource === o.id) op.selected = true;
        resSel.appendChild(op);
      });
      resDiv.appendChild(resLabel);
      resDiv.appendChild(resSel);

      const amtDiv = document.createElement('div');
      const amtLabel = document.createElement('label');
      amtLabel.textContent = 'Quantité';
      const amtInput = document.createElement('input');
      amtInput.type = 'number';
      amtInput.min = '0';
      amtInput.value = initial.amount ?? '';
      amtDiv.appendChild(amtLabel);
      amtDiv.appendChild(amtInput);

      const usesDiv = document.createElement('div');
      const usesLabel = document.createElement('label');
      usesLabel.textContent = 'Utilisations/mois';
      const usesInput = document.createElement('input');
      usesInput.type = 'number';
      usesInput.min = '0';
      usesInput.value = initial.uses_per_month ?? '';
      usesDiv.appendChild(usesLabel);
      usesDiv.appendChild(usesInput);

      const perDiv = document.createElement('div');
      const perLabel = document.createElement('label');
      perLabel.textContent = 'Par bâtiment';
      const perInput = document.createElement('input');
      perInput.type = 'checkbox';
      perInput.checked = initial.per_building !== false;
      perDiv.appendChild(perLabel);
      perDiv.appendChild(perInput);

      const costDiv = document.createElement('div');
      const costLabel = document.createElement('label');
      costLabel.textContent = 'Coûts';
      const costEditor = createCostEditor(initial.costs ? JSON.stringify(initial.costs) : '{}');
      costDiv.appendChild(costLabel);
      costDiv.appendChild(costEditor);

      popup.appendChild(resDiv);
      popup.appendChild(amtDiv);
      popup.appendChild(usesDiv);
      const lifetimeLabel = document.createElement('label');
      lifetimeLabel.textContent = 'Maximum à vie ';
      const lifetimeInput = document.createElement('input');
      lifetimeInput.type = 'number';
      lifetimeInput.min = '1';
      lifetimeInput.value = initial.lifetime_max ?? '';
      lifetimeInput.title = 'Quantité totale produite. Laissez vide pour une production illimitée.';
      lifetimeLabel.appendChild(lifetimeInput);
      popup.appendChild(lifetimeLabel);
      popup.appendChild(perDiv);
      const groupLabel = document.createElement('label');
      groupLabel.textContent = 'Groupe de recettes exclusives ';
      const groupInput = document.createElement('input');
      groupInput.type = 'text';
      groupInput.maxLength = 40;
      groupInput.value = initial.exclusive_group ?? '';
      groupInput.title = 'Donnez le même nom aux recettes dont une seule peut être utilisée par période.';
      groupLabel.appendChild(groupInput);
      popup.appendChild(groupLabel);
      popup.appendChild(costDiv);

      const btnRow = document.createElement('div');
      const saveBtn = document.createElement('button');
      saveBtn.type = 'button';
      saveBtn.textContent = 'Valider';
      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.textContent = 'Annuler';
      btnRow.appendChild(saveBtn);
      btnRow.appendChild(cancelBtn);
      popup.appendChild(btnRow);

      overlay.appendChild(popup);
      document.body.appendChild(overlay);

      const popupError = document.createElement('p');
      popupError.className = 'effect-editor-error'; popupError.setAttribute('role', 'alert'); popup.appendChild(popupError);
      cancelBtn.addEventListener('click', () => overlay.remove());
      saveBtn.addEventListener('click', () => {
        if (!lifetimeInput.reportValidity()) return;
        let costs = {};
        try {
          costs = JSON.parse(costEditor.getValue() || '{}');
        } catch (e) {
          costs = {};
        }
        const value = {
          resource: resSel.value,
          amount: Number(amtInput.value),
          uses_per_month: Number(usesInput.value),
          per_building: perInput.checked,
          ...(lifetimeInput.value ? { lifetime_max: Number(lifetimeInput.value) } : {}),
          ...(groupInput.value.trim() || initial.exclusive_group != null
            ? { exclusive_group: groupInput.value.trim() } : {}),
          costs,
        };
        try { EffectCatalog.validate([{ type: 'instant_production', ...value }], { context: effectContext, resources: resourceSelect.map(r => r.id) }); }
        catch (error) { popupError.textContent = error.message; return; }
        onSave(value);
        overlay.remove();
      });
    }

    function openVariableWorkersPopup(initial, onSave) {
      const overlay = document.createElement('div');
      overlay.className = 'popup-overlay';
      const popup = document.createElement('div');
      popup.className = 'popup';

      const resDiv = document.createElement('div');
      const resLabel = document.createElement('label');
      resLabel.textContent = 'Ressource';
      const resSel = document.createElement('select');
      const blank = document.createElement('option');
      blank.value = '';
      resSel.appendChild(blank);
      resourceSelect.forEach(o => {
        const op = document.createElement('option');
        op.value = o.id;
        op.textContent = o.name;
        if (initial.resource === o.id) op.selected = true;
        resSel.appendChild(op);
      });
      resDiv.appendChild(resLabel);
      resDiv.appendChild(resSel);

      const amtDiv = document.createElement('div');
      const amtLabel = document.createElement('label');
      amtLabel.textContent = 'Production / travailleur';
      const amtInput = document.createElement('input');
      amtInput.type = 'number';
      amtInput.min = '0';
      amtInput.value = initial.amount ?? '';
      amtDiv.appendChild(amtLabel);
      amtDiv.appendChild(amtInput);

      const maxDiv = document.createElement('div');
      const maxLabel = document.createElement('label');
      maxLabel.textContent = 'Max travailleurs';
      const maxInput = document.createElement('input');
      maxInput.type = 'number';
      maxInput.min = '0';
      maxInput.value = initial.max_workers ?? '';
      maxDiv.appendChild(maxLabel);
      maxDiv.appendChild(maxInput);

      popup.appendChild(resDiv);
      popup.appendChild(amtDiv);
      popup.appendChild(maxDiv);

      const btnRow = document.createElement('div');
      const saveBtn = document.createElement('button');
      saveBtn.type = 'button';
      saveBtn.textContent = 'Valider';
      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.textContent = 'Annuler';
      btnRow.appendChild(saveBtn);
      btnRow.appendChild(cancelBtn);
      popup.appendChild(btnRow);

      overlay.appendChild(popup);
      document.body.appendChild(overlay);

      const popupError = document.createElement('p');
      popupError.className = 'effect-editor-error'; popupError.setAttribute('role', 'alert'); popup.appendChild(popupError);
      cancelBtn.addEventListener('click', () => overlay.remove());
      saveBtn.addEventListener('click', () => {
        const value = {
          resource: resSel.value,
          amount: Number(amtInput.value),
          max_workers: Number(maxInput.value),
        };
        try { EffectCatalog.validate([{ type: 'variable_workers', ...value }], { context: effectContext, resources: resourceSelect.map(r => r.id) }); }
        catch (error) { popupError.textContent = error.message; return; }
        onSave(value);
        overlay.remove();
      });
    }

    function build(val){
      const container = document.createElement('div');
      container.className = 'effect-editor';
      const list = document.createElement('div');
      container.appendChild(list);
      const addBtn = document.createElement('button');
      addBtn.type = 'button';
      addBtn.textContent = '+';
      container.appendChild(addBtn);
      function addRow(type = '', data = {}){
        const row = document.createElement('div');
        row.className = 'effect-row';
        const typeSel = document.createElement('select');
        typeSel.dataset.role = 'type';
        const blank = document.createElement('option');
        blank.value = '';
        typeSel.appendChild(blank);
        EffectCatalog.definitions.forEach(definition => {
          const available = EffectCatalog.available(definition.id, effectContext);
          if (!available && type !== definition.id) return;
          const option = document.createElement('option');
          option.value = definition.id;
          option.textContent = definition.name;
          option.disabled = !available;
          option.selected = definition.id === type;
          typeSel.appendChild(option);
        });
        if (type && !EffectCatalog.byId[type]) {
          const option = document.createElement('option');
          option.value = type; option.textContent = `Effet inconnu : ${type}`;
          option.selected = true; option.disabled = true; typeSel.appendChild(option);
        }
        const targetSel = document.createElement('select');
        targetSel.dataset.role = 'target';
        const pageSel = document.createElement('select');
        pageSel.dataset.role = 'page';
        const blankPage = document.createElement('option');
        blankPage.value = '';
        pageSel.appendChild(blankPage);
        pageSelect.forEach(o=>{
          const op = document.createElement('option');
          op.value = o.id;
          op.textContent = o.name;
          pageSel.appendChild(op);
        });
        const qty = document.createElement('input');
        qty.type = 'number';
        qty.min = '0';
        qty.step = 'any';
        qty.dataset.role = 'qty';
        const maxInput = document.createElement('input');
        maxInput.type = 'number';
        maxInput.min = '0';
        maxInput.dataset.role = 'max';
        const dataInput = document.createElement('input');
        dataInput.type = 'hidden';
        dataInput.dataset.role = 'data';
        const summarySpan = document.createElement('span');
        const editBtn = document.createElement('button');
        editBtn.type = 'button';
        editBtn.textContent = 'Définir';

        function updateSummary(){
          summarySpan.textContent = '';
          try{
            const d = JSON.parse(dataInput.value || '{}');
            if(typeSel.value === 'instant_production'){
              if(d.resource && d.amount){
                const resObj = resourceSelect.find(r=>r.id === d.resource);
                const costCount = d.costs ? Object.keys(d.costs).length : 0;
                const usesTxt = d.uses_per_month ? `, ${d.uses_per_month}/mois${d.per_building === false ? ' total' : '/bât'}` : '';
                summarySpan.textContent = `${d.amount} ${resObj ? resObj.name : d.resource}` +
                  usesTxt + (d.lifetime_max == null ? '' : `, maximum à vie : ${d.lifetime_max}`) +
                  (d.exclusive_group ? ', groupe : ' + d.exclusive_group : '') +
                  (costCount ? `, coûts: ${costCount}` : '');
              }
            }else if(typeSel.value === 'variable_workers'){
              if(d.resource && d.amount && d.max_workers != null){
                const resObj = resourceSelect.find(r=>r.id === d.resource);
                summarySpan.textContent = `${d.amount} ${resObj ? resObj.name : d.resource} /travailleur, max ${d.max_workers}`;
              }
            }
          }catch(e){
            summarySpan.textContent = '';
          }
        }

        editBtn.addEventListener('click', ()=>{
          let init = {};
          try{ init = JSON.parse(dataInput.value || '{}'); }catch(e){ init = {}; }
          if(typeSel.value === 'instant_production'){
            openInstantProductionPopup(init, d=>{ dataInput.value = JSON.stringify(d); updateSummary(); });
          }else if(typeSel.value === 'variable_workers'){
            openVariableWorkersPopup(init, d=>{ dataInput.value = JSON.stringify(d); updateSummary(); });
          }
        });

        function populateFields(){
          const definition = EffectCatalog.byId[typeSel.value];
          qty.max = definition?.max ?? '';
          qty.min = definition?.min == null ? '' : String(definition.min);
          qty.step = definition?.integer === false ? 'any' : '1';
          qty.setAttribute('aria-label', 'Valeur de l’effet');
          targetSel.innerHTML = '';
          const blankRes = document.createElement('option');
          blankRes.value = '';
          targetSel.appendChild(blankRes);
          targetSel.style.display = 'none';
          pageSel.style.display = 'none';
          qty.style.display = 'none';
          maxInput.style.display = 'none';
          summarySpan.style.display = 'none';
          editBtn.style.display = 'none';
          if (definition?.field === 'repair_ratio') {
            qty.style.display = '';
            qty.setAttribute('aria-label', 'Ratio de réparation (0 à 1)');
            qty.value = data.repair_ratio ?? 0.5;
            summarySpan.style.display = '';
            summarySpan.textContent = 'Ratio de réparation (0,5 = 50 %)';
            return;
          }
          if(typeSel.value === 'building_production'){
            buildingPropsSelect.forEach(o=>{
              const op = document.createElement('option');
              op.value = o.id;
              op.textContent = o.name;
              if(String(o.id) === String(data.building)) op.selected = true;
              targetSel.appendChild(op);
            });
            targetSel.style.display = '';
            qty.style.display = '';
          }else if(typeSel.value === 'infra_production'){
            infraPropsSelect.forEach(o=>{
              const op = document.createElement('option');
              op.value = o.id;
              op.textContent = o.name;
              if(String(o.id) === String(data.infrastructure)) op.selected = true;
              targetSel.appendChild(op);
            });
            targetSel.style.display = '';
            qty.style.display = '';
          }else if(typeSel.value === 'instant_production'){
            summarySpan.style.display = '';
            editBtn.style.display = '';
            if(data.resource){ dataInput.value = JSON.stringify(data); updateSummary(); }
            else { dataInput.value = ''; updateSummary(); }
          }else if(typeSel.value === 'variable_workers'){
            summarySpan.style.display = '';
            editBtn.style.display = '';
            if(data.resource){ dataInput.value = JSON.stringify(data); updateSummary(); }
            else { dataInput.value = ''; updateSummary(); }
          }else if(typeSel.value === 'tag'){
            tagsSelect.forEach(o=>{
              const op = document.createElement('option');
              op.value = o.id;
              op.textContent = o.name;
              if(String(o.id) === String(data.tag)) op.selected = true;
              targetSel.appendChild(op);
            });
            targetSel.style.display = '';
            qty.style.display = '';
            qty.placeholder = 'Nombre';
            qty.value = data.amount ?? '';
            return;
          }else if(typeSel.value === 'variable_production'){
            resourceSelect.forEach(o=>{
              const op = document.createElement('option');
              op.value = o.id;
              op.textContent = o.name;
              if(String(o.id) === String(data.resource)) op.selected = true;
              targetSel.appendChild(op);
            });
            targetSel.style.display = '';
            qty.style.display = '';
            maxInput.style.display = '';
            qty.placeholder = 'Ratio';
            maxInput.placeholder = 'Max';
            qty.value = data.ratio ?? '';
            maxInput.value = data.max ?? '';
            return;
          }else if(typeSel.value === 'random_luxury'){
            qty.style.display = '';
            qty.placeholder = 'Quantité';
            qty.value = data.amount ?? '';
            return;
          }else if(EffectCatalog.byId[typeSel.value]?.group === 'auction'){
            qty.style.display = '';
            qty.placeholder = typeSel.value.endsWith('_discount') ? 'Points de pourcentage' : 'Quantité';
            qty.value = data.amount ?? '';
            return;
          }else if(EffectCatalog.byId[typeSel.value]?.field === null){
            return;
          }else if(EffectCatalog.byId[typeSel.value]?.field === 'amount'){
            qty.style.display = '';
          }else if(typeSel.value === 'unlock_page'){
            pageSel.style.display = '';
            pageSel.value = data.page || '';
          }else{
            resourceSelect.forEach(o=>{
              const op = document.createElement('option');
              op.value = o.id;
              op.textContent = o.name;
              if(String(o.id) === String(data.resource)) op.selected = true;
              targetSel.appendChild(op);
            });
            targetSel.style.display = '';
            qty.style.display = '';
          }
          qty.placeholder = '';
          maxInput.placeholder = '';
          qty.value = data.amount ?? '';
        }
        populateFields();
        typeSel.addEventListener('change', ()=>{
          data = {};
          populateFields();
          if(typeSel.value === 'instant_production' || typeSel.value === 'variable_workers') editBtn.click();
        });
        const removeBtn = document.createElement('button');
        removeBtn.type = 'button';
        removeBtn.textContent = '-';
        removeBtn.addEventListener('click', ()=> row.remove());
        row.appendChild(typeSel);
        row.appendChild(targetSel);
        row.appendChild(pageSel);
        row.appendChild(qty);
        row.appendChild(maxInput);
        row.appendChild(summarySpan);
        row.appendChild(editBtn);
        row.appendChild(dataInput);
        row.appendChild(removeBtn);
        list.appendChild(row);
      }
      addBtn.addEventListener('click', ()=> addRow());
      try{
        const arr = JSON.parse(val || '[]');
        if(Array.isArray(arr) && arr.length){
          arr.forEach(e=> addRow(e.type, e));
        }else{
          addRow();
        }
      }catch(e){
        addRow();
      }
      container.getValue = () => JSON.stringify(Array.from(list.querySelectorAll('.effect-row')).flatMap(row => {
        const type = row.querySelector('[data-role="type"]').value;
        if (!type) return [];
        const definition = EffectCatalog.byId[type];
        const value = row.querySelector('[data-role="qty"]').value;
        const amount = value === '' ? null : Number(value);
        const target = row.querySelector('[data-role="target"]').value;
        if (['recipe', 'workers'].includes(definition?.field)) {
          return [{ ...JSON.parse(row.querySelector('[data-role="data"]').value || '{}'), type }];
        }
        if (definition?.field === 'repair_ratio') return [{ type, repair_ratio: amount }];
        if (definition?.field === 'page') return [{ type, page: row.querySelector('[data-role="page"]').value }];
        if (definition?.field === 'variable') return [{ type, resource: target, ratio: amount,
          max: row.querySelector('[data-role="max"]').value === '' ? null : Number(row.querySelector('[data-role="max"]').value) }];
        if (['building', 'infrastructure', 'tag'].includes(definition?.field)) return [{ type, [definition.field]: target, amount }];
        if (definition?.field === 'resource') return [{ type, resource: target, amount }];
        if (definition?.field === null) return [{ type }];
        return [{ type, amount }];
      }));
      const error = document.createElement('p');
      error.className = 'effect-editor-error';
      error.setAttribute('role', 'alert');
      error.hidden = true;
      container.appendChild(error);
      container.validate = () => {
        try {
          EffectCatalog.validate(container.getValue(), { context: effectContext, resources: resourceSelect.map(resource => resource.id) });
          error.textContent = ''; error.hidden = true; return true;
        } catch (failure) {
          error.textContent = failure.message; error.hidden = false; return false;
        }
      };
      const revalidate = () => { if (!error.hidden) container.validate(); };
      container.addEventListener('input', revalidate);
      container.addEventListener('change', revalidate);
      return container;
    }

    return build(val);
  }
  root.EffectEditor = { create };
})(typeof globalThis !== 'undefined' ? globalThis : this);
