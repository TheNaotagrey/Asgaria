function renderRecruitment(panel, state, submit) {
  if (!panel) return;
  panel.querySelector('#recruitment')?.remove();
  if (state.s.type !== 'seigneur') return;
  const form = document.createElement('form');
  form.id = 'recruitment';
  form.className = 'domiciliation-recruitment';
  const free = MilitaryRules.freePopulation(state.s, state.inv, state.employment);
  const limit = state.capacities.hommes_darmes ?? MilitaryRules.capacity;
  const getQuote = count => MilitaryRules.quote(state.inv, free, limit, count);
  const { maximum, room } = getQuote(1);
  form.innerHTML = `<h2>Recruter des hommes d’armes</h2>
    <p>${free} habitants libres · ${Math.max(room, 0)} places disponibles</p>
    <div class="recruit-quantity"><label>Quantité <input type="number" name="quantity" value="1" min="1" step="1" required style="width:6em"></label>
    <button type="button" class="control-btn">Maximum (${maximum})</button></div>
    <p aria-live="polite"></p>
    <button type="submit" class="control-btn">Recruter</button>
    <p class="prod-negative" role="alert"></p>`;
  panel.append(form);
  const input = form.elements.quantity;
  const maxButton = form.querySelector('[type=button]');
  const button = form.querySelector('[type=submit]');
  const error = form.querySelector('[role=alert]');
  let pending = false;
  function refresh() {
    const n = input.valueAsNumber;
    const valid = Number.isSafeInteger(n) && n > 0 && n <= Number.MAX_SAFE_INTEGER / 80;
    const parts = [];
    const missing = [];
    if (valid) {
      for (const [key, price] of Object.entries(getQuote(n).costs)) {
        const stock = Number(state.inv[key] || 0);
        parts.push(renderConstructionCost(key, price, stock));
        if (price > stock) missing.push((price - stock) + ' ' + resourceLabels[key].toLowerCase());
      }
      if (free < n) missing.push((n - free) + (n - free === 1 ? ' habitant libre' : ' habitants libres'));
      if (room < n) missing.push((n - room) + (n - room === 1 ? ' place' : ' places'));
      parts.push(n + (n === 1 ? ' habitant affecté' : ' habitants affectés'));
    }
    form.querySelector('[aria-live]').innerHTML = parts.join(' · ');
    error.textContent = !valid ? 'Saisissez une quantité entière positive.' : missing.length ? 'Il manque ' + missing.join(', ') + '.' : '';
    button.disabled = pending || !valid || n > maximum;
    maxButton.disabled = pending || !maximum;
  }
  input.oninput = refresh;
  maxButton.onclick = () => { input.value = maximum; refresh(); };
  refresh();
  form.onsubmit = async event => {
    event.preventDefault();
    if (button.disabled || pending) return;
    pending = true;
    refresh();
    try { await submit({ quantity: input.valueAsNumber, expected: Number(state.inv.hommes_darmes || 0) }); }
    catch (err) { pending = false; refresh(); error.textContent = err.message; }
  };
}
