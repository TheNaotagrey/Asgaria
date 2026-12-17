const basicResources = [
  ['or_', 'Or'], ['pierre', 'Pierre'], ['fer', 'Fer'], ['lingot_or', "Lingots d'or"],
  ['antidote', 'Antidotes'], ['armureries', 'Armureries'], ['rhum', 'Rhum'], ['grague', 'Grague'],
  ['vivres', 'Vivres'], ['architectes', 'Architectes'], ['charpentiers', 'Charpentiers'],
  ['maitres_oeuvre', "Maîtres d'œuvre"], ['maitre_espions', 'Maîtres espions'],
  ['points_magique', 'Points magiques'],
  ['filles_de_joie', 'Filles de joie'],
];

const luxuryResources = [
  ['fourrure', 'Fourrures'], ['ivoire', 'Ivoire'], ['soie', 'Soie'], ['huile', 'Huile'],
  ['teinture', 'Teintures'], ['epices', 'Épices'], ['sel', 'Sel'], ['perle', 'Perles'],
  ['encens', 'Encens'], ['vin', 'Vin'], ['pierre_precieuse', 'Pierres précieuses']
];

const militaryResources = [
  ['hommes_darmes', "Hommes d'armes"], ['chevaux', 'Chevaux'], ['trebuchets', 'Trébuchets'],
];

const extraResources = [
  ['domiciliations', 'Domiciliations'], ['esclaves', 'Esclaves'], ['prestige', 'Prestige'], ['renommee', 'Renommée'],
];
const resourceLabels = Object.fromEntries([...basicResources, ...luxuryResources, ...militaryResources, ...extraResources]);
const resourceSelect = Object.entries(resourceLabels).map(([id, name]) => ({ id, name }));
const pageSelect = [{ id: 'magie', name: 'Magie' }, { id: 'hotel_des_ventes', name: 'Hôtel des ventes' }];

let buildingPropsSelect = [];
let infraPropsSelect = [];

let currentSpells = [];
let spellTargets = [];

const baronyPropBoolFields = ['water_access','sea_access','has_or','has_argent','has_fer','has_pierre','has_epices','has_perle','has_encens','has_huiles','has_pierre_precieuses','has_soie','has_sel','has_fourrure','has_teinture','has_ivoire','has_vin'];
const baronyPropLabels = {
  water_access:"Accès à l'eau",
  sea_access:'Accès à la mer',
  has_or:'Or',
  has_argent:'Argent',
  has_fer:'Fer',
  has_pierre:'Pierre',
  has_epices:'Épices',
  has_perle:'Perle',
  has_encens:'Encens',
  has_huiles:'Huiles',
  has_pierre_precieuses:'Pierres Précieuses',
  has_soie:'Soie',
  has_sel:'Sel',
  has_fourrure:'Fourrure',
  has_teinture:'Teinture',
  has_ivoire:'Ivoire',
  has_vin:'Vin',
  field_limit:'Limite de champs',
  fishing_limit:'Limite de Pêche',
  high_sea_boat_limit:'Limite de Bateau en haute mer'
};

function safeParse(json, fallback){
  try { return json ? JSON.parse(json) : fallback; } catch { return fallback; }
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>'"]/g, character => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    "'": '&#39;',
    '"': '&quot;'
  })[character]);
}

function renderConstructionCost(resource, quantity, available) {
  if (resource === 'points_croyance') {
    return `<span title="Paiement en points de croyance à venir">${quantity} points de croyance</span>`;
  }
  const label = resourceLabels[resource] || resource;
  const stock = Number(available || 0);
  const cost = `${escapeHtml(label)}: ${escapeHtml(quantity)}`;
  if (stock >= Number(quantity)) return `<span>${cost}</span>`;
  const message = resource === 'rhum'
    ? `${stock} ${stock === 1 ? 'rhum' : 'rhums'} en stock`
    : `${stock} ${label.toLocaleLowerCase('fr')} en stock`;
  return `<span class="tooltip construction-cost-missing" tabindex="0" aria-label="${escapeHtml(message)}" style="color:red">${cost}<table class="tooltip-table"><tr><td>${escapeHtml(message)}</td></tr></table></span>`;
}

function renderTransactionDates(container) {
  const dates = container.querySelectorAll('.timeago');
  dates.forEach(element => element.setAttribute('datetime', GameRules.utcTimestamp(element.getAttribute('datetime'))));
  if (dates.length && window.timeago && typeof window.timeago.render === 'function') {
    dates.forEach(element => window.timeago.render(element, 'fr'));
    return;
  }
  dates.forEach(element => {
    const date = new Date(element.getAttribute('datetime'));
    element.textContent = Number.isNaN(date.getTime())
      ? ''
      : date.toLocaleString('fr-CA', { dateStyle: 'medium', timeStyle: 'short' });
  });
}

let gameState = {};
let tagLabels = {};
let tagCounts = {};
let currentUser = null;
let currentSeigneurieId = null;
let gestionLoadVersion = 0;
let updateAdvancePending = false;
let taxSavePending = false;
let latestUpdateReportId = null;
const params = new URLSearchParams(location.search);
let transactionToOpen = params.get('transactionId');
const updateLabels = {
  1: 'Février',
  2: 'Mars',
  3: 'Avril',
  4: 'Mai',
  5: 'Juin',
  6: 'Juillet',
  7: 'Août',
  8: 'Septembre',
  9: 'Octobre',
  10: 'Hiver'
};

function formatUpdateStatusLabel(update) {
  if (!update || !update.year || !update.number) return '';
  return `${updateLabels[update.number] || 'Mise à jour'} ${update.year}`;
}

function availableWorkers(population, employment, employmentDetails, currentlyAssigned = 0) {
  const demand = employmentDetails && employmentDetails.length
    ? employmentDetails.reduce((total, detail) => total + Math.max(0, Number(detail.amount) || 0), 0)
    : Number(employment.employed || 0) + Number(employment.slaves || 0);
  return Number(population || 0) + Number(employment.slaves || 0) - demand + Number(currentlyAssigned || 0);
}

function compareUpdateStatus(left, right) {
  if (!left || !right) return 0;
  if (left.year !== right.year) return left.year - right.year;
  return Number(left.number || 0) - Number(right.number || 0);
}

function showConfirm(message){
  return new Promise(resolve => {
    const dialog = document.getElementById('confirmDialog');
    const msgEl = document.getElementById('confirmMessage');
    const okBtn = document.getElementById('confirmOk');
    const cancelBtn = document.getElementById('confirmCancel');
    msgEl.textContent = message;
    const clean = result => {
      okBtn.removeEventListener('click', onOk);
      cancelBtn.removeEventListener('click', onCancel);
      dialog.close();
      resolve(result);
    };
    const onOk = () => clean(true);
    const onCancel = () => clean(false);
    okBtn.addEventListener('click', onOk);
    cancelBtn.addEventListener('click', onCancel);
    dialog.showModal();
  });
}

async function adminUpdate(fields){
  if(!gameState.s) return;
  const payload = { id: gameState.s.id, ...fields };
  try {
    const res = await fetch('/api/admin/seigneurie_update', {
      method:'POST',
      headers:{'Content-Type':'application/json'},
      body: JSON.stringify(payload)
    });
    if(res.ok){
      await loadAndRender(currentSeigneurieId);
    } else {
      alert(await readApiError(res, 'Mise à jour impossible.'));
    }
  } catch {
    alert('Mise à jour impossible');
  }
}

async function adminUpdateBaronyProps(fields) {
  const current = { ...gameState.baronyProps, ...fields };
  if (!current.id) return;
  try {
    const res = await fetch(`/api/barony_properties/${current.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(current)
    });
    if (res.ok) {
      await loadAndRender(currentSeigneurieId);
      return true;
    }
    const result = await res.json().catch(() => ({}));
    alert(result.error || 'Mise à jour impossible');
  } catch {
    alert('Mise à jour impossible');
  }
  return false;
}

document.addEventListener('DOMContentLoaded', init);

async function init() {
  initGestionTooltips();
  initTradeHistory();
  try {
    const res = await fetch('/api/me');
    currentUser = res.ok ? await res.json() : null;
  } catch {
    currentUser = null;
  }
  if (!currentUser) {
    setTabVisibility(false);
    const summary = document.getElementById('summary');
    if (summary) summary.innerHTML = '<div class="empty-state">Connectez-vous pour accéder à votre seigneurie. <a href="index.html?auth">Ouvrir la connexion</a></div>';
    return;
  }
  const newRouteBtn = document.getElementById('newTradeRouteBtn');
  if (newRouteBtn) newRouteBtn.addEventListener('click', startTradeRouteCreation);
  const params = new URLSearchParams(location.search);
  const sid = params.get('seigneurie_id');
  await loadAndRender(sid);
  await setupAdminSelector(currentSeigneurieId || sid);

  document.addEventListener('click', async e => {
    if (!newRouteMode) return;
    const map = document.getElementById('tradeMap');
    if (map && map.contains(e.target)) return;
    if (newRouteBtn && newRouteBtn.contains(e.target)) return;
    newRouteMode = false;
    eligibleTargets = {};
    await updateTradeMap(currentTradeBaronyId, tradeLinksState);
  });
}

function setTabVisibility(hasSeigneurie) {
  const buttons = document.querySelectorAll('.tab-btn');
  buttons.forEach(btn => {
    if (btn.dataset.defaultDisplay === undefined) {
      btn.dataset.defaultDisplay = btn.style.display || '';
    }
    if (!hasSeigneurie && btn.dataset.tab !== 'sommaire' && !(btn.dataset.tab === 'messagerie' && currentUser)) {
      btn.style.display = 'none';
    } else {
      btn.style.display = btn.dataset.defaultDisplay || '';
    }
  });
}

function clearGestionSections() {
  const ids = [
    'summary',
    'productionInfra',
    'civilInfra',
    'militaryInfra',
    'commercialInfra',
    'tradeRoutes',
    'baronyProps',
    'spellInfo',
    'spellList'
  ];
  ids.forEach(id => {
    const el = document.getElementById(id);
    if (el) el.innerHTML = '';
  });
  const tradeLimits = document.getElementById('tradeLimitsTable');
  if (tradeLimits) tradeLimits.innerHTML = '';
}

function formatUpdateReportText(value) {
  return String(value || '').replace(/\b[a-z][a-z_]*\b/g, key => resourceLabels[key] || key);
}

function showUpdateReport(report) {
  if (!report) return;
  const dialog = document.getElementById('updateReportDialog');
  const content = document.getElementById('updateReportContent');
  const closeBtn = document.getElementById('updateReportClose');
  if (!dialog || !content || !closeBtn) return;
  const items = (Array.isArray(report.events) ? report.events : [])
    .map(event => `<li><strong>${escapeHtml(formatUpdateReportText(event.title || 'Événement'))} :</strong> ${escapeHtml(formatUpdateReportText(event.details))}</li>`)
    .join('');
  const before = report.before || {};
  const after = report.after || {};
  const delta = report.delta || {};
  const beforeInventory = before.inventory || {};
  const afterInventory = after.inventory || {};
  const deltaInventory = delta.inventory || {};
  const variation = key => Number(deltaInventory[key] ?? (Number(afterInventory[key] || 0) - Number(beforeInventory[key] || 0)));
  const keys = [...new Set([...Object.keys(beforeInventory), ...Object.keys(afterInventory), ...Object.keys(deltaInventory)])]
    .filter(key => variation(key) !== 0);
  const signed = value => `${Number(value) > 0 ? '+' : ''}${escapeHtml(value ?? 0)}`;
  const variationCell = value => `<td class="${value > 0 ? 'prod-positive' : 'prod-negative'}">${signed(value)}</td>`;
  const populationDelta = Number(delta.population ?? (Number(after.population || 0) - Number(before.population || 0)));
  const populationRow = populationDelta ? `<tr><td>Population</td><td>${escapeHtml(before.population ?? 0)}</td>
    ${variationCell(populationDelta)}<td>${escapeHtml(after.population ?? 0)}</td></tr>` : '';
  const resourceRows = keys.map(key => `<tr>
    <td>${escapeHtml(resourceLabels[key] || key)}</td>
    <td>${escapeHtml(beforeInventory[key] ?? 0)}</td>
    ${variationCell(variation(key))}
    <td>${escapeHtml(afterInventory[key] ?? 0)}</td>
  </tr>`).join('');
  content.innerHTML = `
    <h2>Mise à jour : ${escapeHtml(report.current_update_label || formatUpdateStatusLabel(report.current_update) || 'Relevé')}</h2>
    ${report.before && report.after ? (populationRow || resourceRows ? `<table class="admin-table update-report-table"><thead><tr>
      <th>Ressource</th><th>Avant</th><th>Variation</th><th>Après</th>
    </tr></thead><tbody>${populationRow}${resourceRows}</tbody></table>` : '<p>Aucun changement de population ou de ressources.</p>') : ''}
    ${items ? `<ul class="update-report-events">${items}</ul>` : ''}
  `;
  closeBtn.onclick = () => dialog.close();
  dialog.showModal();
}

async function triggerUpdateAdvance() {
  if (updateAdvancePending || taxSavePending) return;
  const btn = document.getElementById('advanceUpdateBtn');
  const update = gameState.updateStatus && gameState.updateStatus.current;
  if (!update || !Number.isInteger(Number(update.year)) || !Number.isInteger(Number(update.number))) {
    alert('Rechargez la seigneurie avant de lancer la mise à jour.');
    return;
  }
  updateAdvancePending = true;
  if (btn) btn.disabled = true;
  try {
    const payload = { expected_update: { year: Number(update.year), number: Number(update.number) } };
    if (currentSeigneurieId) payload.seigneurie_id = currentSeigneurieId;
    const res = await fetch('/api/seigneurie/advance_update', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      alert(formatUpdateError(data, res.status));
      return;
    }
    await loadAndRender(currentSeigneurieId);
    if (data.report) showUpdateReport(data.report);
  } catch (error) {
    alert(error && error.message ? `Impossible de joindre le serveur : ${error.message}` : 'Impossible de joindre le serveur pour appliquer la mise à jour. Vérifiez votre connexion puis rechargez la page.');
  } finally {
    updateAdvancePending = false;
    if (btn && btn.isConnected) btn.disabled = !(gameState.updateStatus && gameState.updateStatus.canAdvance);
    renderUpdatePanel(gameState.updateStatus, gameState.inv, gameState.production);
  }
}

function formatUpdateError(data, status) {
  const knownMessages = {
    population_overload: 'La mise à jour est bloquée : la population employée dépasse la population totale. Réduisez l’emploi avant de réessayer.',
    date_locked: 'La prochaine mise à jour n’est pas encore disponible. Consultez la date affichée dans les blocages.',
    update_conflict: 'La période a changé depuis le chargement de cette page. Rechargez la seigneurie avant de réessayer.',
    updates_frozen: 'Toutes les mises à jour sont suspendues par l’administration.',
    update_limit: 'La limite de mises à jour configurée par les organisateurs est atteinte.',
    inventory_missing: 'L’inventaire de cette seigneurie est introuvable. Contactez un organisateur.',
    player_not_found: 'Cette seigneurie est introuvable ou n’est plus accessible.'
  };
  const message = data && (data.error || data.message);
  if (data && data.code && knownMessages[data.code]) return knownMessages[data.code];
  if (message) return String(message);
  if (status === 401 || status === 403) return 'Vous n’êtes pas autorisé à appliquer cette mise à jour.';
  if (status === 409) return 'La période a changé depuis le chargement de cette page. Rechargez la seigneurie avant de réessayer.';
  return `La mise à jour a été refusée par le serveur (erreur ${status || 'inconnue'}). Rechargez la page; si le problème persiste, contactez un organisateur.`;
}

async function readApiError(response, fallback) {
  const body = await response.text().catch(() => '');
  let data = {};
  try { data = body ? JSON.parse(body) : {}; } catch (_) {
    if (body) data.error = body;
  }
  return formatUpdateError(data, response.status) || fallback;
}

function renderUpdatePreview(inventory, production, capacities = {}, population = 0, domiciliation) {
  const currentPopulation = Number(population) || 0;
  const arrivals = domiciliation?.automatic ? Number(domiciliation.populationGain) || 0 : 0;
  const arrivalPopulation = currentPopulation + arrivals;
  const foodBalance = (Number(inventory.vivres) || 0) + (Number(production.vivres) || 0);
  const deaths = foodBalance < 0 ? Math.min(arrivalPopulation, Math.ceil(Math.ceil(-foodBalance / 15) / 2)) : 0;
  const nextPopulation = arrivalPopulation - deaths;
  const populationDelta = nextPopulation - currentPopulation;
  const populationNotes = [`Population prévue : ${nextPopulation} habitants`];
  if (arrivals) populationNotes.push(`Domiciliations : +${arrivals}`);
  if (deaths) populationNotes.push(`Famine : ${deaths} ${deaths === 1 ? 'mort' : 'morts'}`);
  const populationRow = `<tr data-preview="population"><td>Population</td><td class="preview-variation ${populationDelta > 0 ? 'prod-positive' : populationDelta < 0 ? 'prod-negative' : ''}">${populationDelta > 0 ? '+' : ''}${populationDelta}</td><td class="preview-information">${escapeHtml(populationNotes.join(' · '))}</td></tr>`;
  return populationRow + Object.entries(production)
    .filter(([, amount]) => Number(amount))
    .sort(([left], [right]) => (resourceLabels[left] || left).localeCompare(resourceLabels[right] || right, 'fr'))
    .map(([resource, amount]) => {
      const current = Number(inventory[resource]) || 0;
      const projected = current + Number(amount);
      let next = Math.max(0, projected);
      const notes = [];
      if (resource === 'vivres' && deaths) {
        notes.push(`Famine : ${deaths} ${deaths === 1 ? 'mort' : 'morts'}`);
      }
      if (typeof capacities[resource] === 'number' && next > capacities[resource]) {
        notes.push(`Stockage dépassé : ${next - capacities[resource]} perdus`);
        next = capacities[resource];
      }
      // Food consumption remains visible in full, even when the stock reaches zero.
      const delta = resource === 'vivres' ? Number(amount) : next - current;
      return `<tr><td>${escapeHtml(resourceLabels[resource] || resource)}</td><td class="preview-variation ${delta > 0 ? 'prod-positive' : delta < 0 ? 'prod-negative' : ''}">${delta > 0 ? '+' : ''}${escapeHtml(delta)}</td><td class="preview-information">${escapeHtml(notes.join(' · ')) || '—'}</td></tr>`;
    }).join('');
}

function renderUpdatePanel(updateStatus, inventory = {}, production = {}) {
  const container = document.getElementById('playerUpdatePanel');
  if (!container || !updateStatus) return;
  const blockers = Array.isArray(updateStatus.blockers) ? updateStatus.blockers : [];
  const previewWasOpen = container.querySelector('.update-preview')?.open || false;
  const festivalWasOpen = container.querySelector('#festivalOrganizer')?.open || false;
  const festivalDraft = container.querySelector('#festivalForm')
    ? Object.fromEntries(Object.keys(HappinessRules.festivalValues).map(key => [key, container.querySelector(`#festivalForm [name="${key}"]`).value])) : null;
  const previewRows = renderUpdatePreview(inventory, production, gameState.capacities, gameState.s?.population, gameState.domiciliation);
  const risk = gameState.revoltPreview;
  const happinessChance = gameState.s?.type === 'seigneur' ? HappinessRules.happinessRewardChance(risk?.idh) : 0;
  const bonusLabel = `Chance de bonus : ${happinessChance} %`;
  container.innerHTML = `
    <div class="update-panel-card">
      <h2 class="update-panel-value">Mise à jour : ${escapeHtml(formatUpdateStatusLabel(updateStatus.current) || updateStatus.currentLabel || '—')}</h2>
      <div class="update-next-period"><span>Prochaine mise à jour</span><strong>${escapeHtml(formatUpdateStatusLabel(updateStatus.next) || updateStatus.nextLabel || '—')}</strong></div>
      ${renderDomiciliationMetrics()}
      ${inventory.prime_taxe_idh ? `<p>Prime à la prochaine perception de taxes : <strong>+${escapeHtml(inventory.prime_taxe_idh)} or</strong>.</p>` : ''}
      ${risk?.chance ? `<div class="revolt-preview revolt-warning" aria-live="polite"><strong>Risque de révolte : ${escapeHtml(risk.chance)}%</strong> · IDH prévu ${renderProjectedIDH(risk)}. Consultez les conséquences dans la prévision.</div>`
        : happinessChance ? `<div class="happiness-reward-preview" aria-live="polite"><strong>${bonusLabel}</strong> · IDH prévu ${renderProjectedIDH(risk)}.</div>` : ''}
      ${blockers.length ? `<section class="update-blockers" aria-live="polite"><strong>Blocages à résoudre</strong><ul>${blockers.map(blocker => `<li>${escapeHtml(blocker.message || 'Mise à jour indisponible.')}</li>`).join('')}</ul></section>` : updateStatus.canAdvance ? '<p class="update-ready">Aucun blocage détecté. La mise à jour est disponible.</p>' : `<p class="update-blockers update-date-note">La prochaine période sera disponible à partir du ${escapeHtml(updateStatus.unlockLabel || 'la date indiquée par les organisateurs')}.</p>`}
      <div class="update-panel-actions">
        <button id="advanceUpdateBtn" class="control-btn"${updateStatus.canAdvance && !updateAdvancePending && !taxSavePending ? '' : ' disabled'}>Passer à la prochaine mise à jour</button>
        ${latestUpdateReportId ? '<button id="latestUpdateReportBtn" class="control-btn secondary">Voir le dernier relevé</button>' : ''}
      </div>
      ${taxSavePending ? '<p class="update-preview-note" role="status">Enregistrement de la taxe…</p>' : ''}
      ${renderTemporaryBonuses()}
      <details class="update-preview"${previewWasOpen ? ' open' : ''}>
        <summary>Prévision</summary>
        <div class="update-preview-content">
        <p class="update-preview-note">Variations après consommation et limites de stockage, hors réception des échanges${risk?.chance ? ' et conséquences d’une éventuelle révolte' : ''}.</p>
        ${risk?.chance ? renderRevoltPreview(risk) : happinessChance ? `<section class="happiness-reward-preview">
          <h4>${bonusLabel}</h4>
          <p>Si le tirage réussit, une de ces récompenses est choisie à chances égales.</p>
          <ul>${HappinessRules.happinessRewards.map(({ message }) => `<li>${escapeHtml(message)}</li>`).join('')}</ul>
          <p>Aucune récompense : ${100 - happinessChance} %.</p>
        </section>` : ''}
        ${previewRows ? `<div class="update-preview-table-wrap"><table class="admin-table update-preview-table"><thead><tr><th>Ressource</th><th>Variation</th><th>Informations</th></tr></thead><tbody>${previewRows}</tbody></table></div>` : '<p>Aucune variation prévue.</p>'}
        </div>
      </details>
    </div>
  `;
  const btn = document.getElementById('advanceUpdateBtn');
  if (btn) {
    btn.addEventListener('click', triggerUpdateAdvance);
  }
  const reportBtn = document.getElementById('latestUpdateReportBtn');
  if (reportBtn) reportBtn.addEventListener('click', openLatestUpdateReport);
  initDomiciliationControls(container);
  initFestivalForm();
  container.querySelector('#reserveCourtesan')?.addEventListener('click', reserveCourtesan);
  const festivalForm = container.querySelector('#festivalForm');
  if (festivalDraft && festivalForm) {
    Object.entries(festivalDraft).forEach(([key, value]) => { festivalForm.elements[key].value = value; });
    festivalForm.dispatchEvent(new Event('input'));
  }
  const festivalDetails = container.querySelector('#festivalOrganizer');
  if (festivalDetails) festivalDetails.open = festivalWasOpen;
}

function renderRevoltPreview(risk) {
  const losses = risk.possibleLosses || {};
  const target = risk.target === 'granary' ? 'Un grenier' : risk.target === 'market' ? 'Le marché' : `${risk.buildings} infrastructure${risk.buildings > 1 ? 's' : ''} au hasard`;
  const stolen = Object.entries(losses.stolen || {});
  const reduction = losses.theftModifiers || [];
  const modifiers = reduction.filter(detail => detail.amount).map(detail => ({
    label: detail.label,
    value: `−${formatEffectNumber(detail.amount)} % du taux de base`
  }));
  if (reduction.reduce((sum, detail) => sum + detail.amount, 0) > 100) {
    modifiers.push({ label: 'Réduction maximale', value: '100 %' });
  }
  const stolenPercent = losses.stolenPercent ?? risk.stolenPercent;
  const stolenLabel = renderModifiedValue(`${formatEffectNumber(stolenPercent)} %`,
    `${formatEffectNumber(risk.stolenPercent)} %`, modifiers);
  return `<section class="revolt-preview revolt-warning">
    <div class="revolt-metrics"><div><span>Risque de révolte</span><strong>${escapeHtml(risk.chance)}%</strong></div><div><span>IDH prévu</span><strong>${escapeHtml(risk.idh)}</strong></div></div>
    <p class="revolt-condition">Pertes possibles uniquement si la révolte éclate.</p>
    <h4>Pertes humaines</h4><ul class="revolt-casualties"><li><strong>${escapeHtml(losses.civilians || 0)}</strong> habitants</li><li><strong>${escapeHtml(losses.soldiers || 0)}</strong> hommes d’armes</li><li><strong>${escapeHtml(losses.slaves || 0)}</strong> esclaves</li></ul>
    <div class="revolt-destruction"><h4>Destruction</h4><p>${escapeHtml(target)}, si présent.</p><small>Seules les infrastructures destructibles sont concernées.</small></div>
    <details class="revolt-stolen"><summary>Ressources volées : ${stolenLabel}${stolen.length ? ` · ${stolen.length} types` : ''}</summary>
      ${stolen.length ? `<table class="admin-table revolt-loss-table"><thead><tr><th>Ressource</th><th>Perte possible</th></tr></thead><tbody>${stolen.map(([key, value]) => `<tr><td>${escapeHtml(resourceLabels[key] || key)}</td><td>−${escapeHtml(value)}</td></tr>`).join('')}</tbody></table>` : '<p>Aucune ressource à voler dans les stocks prévus.</p>'}</details>
    <p class="revolt-condition">Ces pertes s’ajoutent aux variations ci-dessous. Une famine peut réduire l’IDH.</p></section>`;
}

function previewTaxRate(rate) {
  const previousRate = Number(gameState.s.tax_rate) || 0;
  const population = (Number(gameState.s.population) || 0) + (gameState.domiciliation?.automatic ? gameState.domiciliation.populationGain : 0);
  gameState.production.or_ = (Number(gameState.production.or_) || 0)
    + Math.floor(population * rate / 100) - Math.floor(population * previousRate / 100);
  gameState.s = { ...gameState.s, tax_rate: rate };
  gameState.revoltPreview = HappinessRules.updateHappinessPreview({ player: { ...gameState.s, population, beginner_protection: population >= 120 ? 0 : gameState.s.beginner_protection },
    inventory: gameState.inv, infrastructures: gameState.infrastructures,
    buildingProperties: Object.values(gameState.bpMap), infrastructureProperties: Object.values(gameState.ipMap), lord: gameState.lord, barony: gameState.barony,
    baronyProperties: gameState.effectProperties || gameState.baronyProps, festivalBonus: gameState.festival?.bonus || 0,
    courtesanBonus: gameState.courtesanBonus,
    projection: { production: gameState.production, capacities: gameState.capacities } });
  const populationHappiness = document.getElementById('populationHappiness');
  if (populationHappiness) {
    populationHappiness.innerHTML = renderProjectedIDH(gameState.revoltPreview);
  }
  renderUpdatePanel(gameState.updateStatus, gameState.inv, gameState.production);
}

function renderProjectedIDH({ idh = 0, idhDetails = [] }) {
  const tone = idh < 5 ? 'prod-negative' : idh >= 10 ? 'prod-positive' : '';
  const value = escapeHtml(idh);
  if (!idhDetails.length) return `<span class="${tone}">${value}</span>`;
  const rows = idhDetails.map(({ label, amount }) =>
    `<tr><td>${formatDetailLabel(label)}</td><td>${spanAmount(amount)}</td></tr>`).join('');
  return `<span class="tooltip ${tone}" tabindex="0" aria-label="Détail de l’IDH prévu à la prochaine mise à jour">${value}<table class="tooltip-table">${rows}</table></span>`;
}

function renderTemporaryBonuses() {
  if ((gameState.s?.type || 'seigneur') !== 'seigneur') return '';
  const stock = Number(gameState.inv.filles_de_joie) || 0;
  const bonuses = [gameState.festival
    ? `<li>Fête populaire prévue <strong>+${escapeHtml(gameState.festival.bonus)} IDH</strong></li>`
    : `<li>${renderFestivalForm()}</li>`];
  if (gameState.courtesanBonus) {
    bonuses.push('<li>Fille de joie prévue <strong>+1 IDH</strong></li>');
  } else if (stock) {
    bonuses.push(`<li><button type="button" id="reserveCourtesan" class="control-btn">Utiliser une fille de joie</button>
      <span>${stock} en réserve · +1 IDH</span><div class="prod-negative" role="alert"></div></li>`);
  }
  return `<section class="temporary-bonuses" aria-labelledby="temporaryBonusesTitle">
    <h3 id="temporaryBonusesTitle">Bonus ponctuels</h3>
    <ul>${bonuses.join('')}</ul>
    ${gameState.festival || gameState.courtesanBonus ? '<p>Appliqués à la prochaine mise à jour.</p>' : ''}
  </section>`;
}

async function reserveCourtesan(event) {
  const button = event.currentTarget;
  const context = currentSeigneurieId;
  const loadVersion = gestionLoadVersion;
  button.disabled = true;
  const body = { expected_update: gameState.updateStatus.current };
  if (gameState.isAdmin && context) body.seigneurie_id = context;
  try {
    const response = await fetch('/api/seigneurie/filles_de_joie', { method: 'POST',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Impossible d’utiliser une fille de joie.');
    if (loadVersion === gestionLoadVersion) await loadAndRender(context);
  } catch (error) {
    if (button.isConnected) button.parentElement.querySelector('[role="alert"]').textContent = error.message;
  } finally {
    if (button.isConnected) button.disabled = false;
  }
}

function renderFestivalForm() {
  return `<details id="festivalOrganizer"><summary>Organiser une fête populaire</summary>
    <p>Choisissez les ressources à dépenser maintenant. Le bonus de 0 à 3 IDH sera utilisé une seule fois, à la prochaine mise à jour.</p>
    <form id="festivalForm"><div class="festival-fields">${Object.keys(HappinessRules.festivalValues).map(key => `<label>${escapeHtml(resourceLabels[key] || key)}<input type="number" name="${key}" min="0" max="${Number(gameState.inv[key]) || 0}" step="1" value="0"><small>Disponible : ${Number(gameState.inv[key]) || 0}</small></label>`).join('')}</div>
    <p id="festivalQuote" aria-live="polite"></p><p id="festivalError" class="prod-negative" role="alert"></p><button type="submit" class="control-btn" disabled>Dépenser et organiser la fête</button></form></details>`;
}

function initFestivalForm() {
  const form = document.getElementById('festivalForm');
  if (!form) return;
  let pending = false;
  const resources = () => Object.fromEntries(Object.keys(HappinessRules.festivalValues).map(key => [key, Number(form.elements[key].value)]));
  const refresh = () => {
    const chosen = resources();
    const quote = HappinessRules.festivalQuote(chosen, gameState.s.population);
    const remaining = { ...gameState.inv };
    Object.entries(chosen).forEach(([key, amount]) => { remaining[key] = Math.max(0, (Number(remaining[key]) || 0) - amount); });
    const risk = gameState.revoltPreview ? HappinessRules.updateHappinessPreview({
      player: gameState.s, inventory: remaining, infrastructures: gameState.infrastructures,
      buildingProperties: Object.values(gameState.bpMap), infrastructureProperties: Object.values(gameState.ipMap), lord: gameState.lord, barony: gameState.barony,
      baronyProperties: gameState.effectProperties || gameState.baronyProps, festivalBonus: quote.bonus,
      courtesanBonus: gameState.courtesanBonus,
      projection: { production: gameState.production, capacities: gameState.capacities }
    }) : null;
    form.querySelector('#festivalQuote').textContent = `Valeur : ${quote.value} points. Bonus : +${quote.bonus} IDH. Seuils à dépasser : ${quote.thresholds.join(', ')}.${risk ? ` Risque après fête : ${risk.chance}%.` : ''}`;
    form.querySelector('button').disabled = pending || taxSavePending || !form.checkValidity() || !Object.values(chosen).some(value => value > 0) || updateAdvancePending;
  };
  form.addEventListener('input', refresh);
  refresh();
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (!form.checkValidity()) return;
    const button = form.querySelector('button');
    if (button.disabled) return;
    pending = true;
    const context = currentSeigneurieId;
    const loadVersion = gestionLoadVersion;
    button.disabled = true;
    form.querySelector('#festivalError').textContent = '';
    const payload = { resources: resources(), expected_update: gameState.updateStatus.current };
    if (gameState.isAdmin && context) payload.seigneurie_id = context;
    try {
      const response = await fetch('/api/seigneurie/festival', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'La fête n’a pas pu être organisée.');
      if (loadVersion === gestionLoadVersion) await loadAndRender(context);
    } catch (error) {
      if (loadVersion === gestionLoadVersion) form.querySelector('#festivalError').textContent = error.message || 'Impossible de joindre le serveur.';
    } finally { pending = false; if (form.isConnected) refresh(); }
  });
}

async function openLatestUpdateReport() {
  if (!latestUpdateReportId) return;
  try {
    const res = await fetch(`/api/seigneurie/update_reports/${encodeURIComponent(latestUpdateReportId)}`);
    const data = res.ok ? await res.json() : null;
    if (!res.ok || !data) throw new Error('Relevé indisponible');
    showUpdateReport(data.report || data);
  } catch {
    alert('Le dernier relevé est indisponible.');
  }
}

function influenceLabel(duchyName, plural = false) {
  const name = String(duchyName || 'votre duché');
  return `Influence${plural ? 's' : ''} ${/^[aàâäeéèêëiîïoôöuùûüy]/i.test(name) ? 'd’' : 'de '}${name}`;
}

async function renderInfluencePanel(version) {
  const panel = document.getElementById('influencePanel');
  if (!panel) return;
  panel.innerHTML = '<h2>Prestige, renommée et influence</h2><p>Chargement des soldes…</p>';
  const context = currentSeigneurieId;
  try {
    const query = gameState.isAdmin ? `?seigneurie_id=${context}` : '';
    const response = await fetch(`/api/seigneurie/influence${query}`, { cache: 'no-store' });
    if (!response.ok) throw new Error(await readApiError(response, 'Soldes d’influence indisponibles.'));
    const state = await response.json();
    const recipientsResponse = await fetch(`/api/seigneurie/influence/recipients${query}`, { cache: 'no-store' });
    const recipients = recipientsResponse.ok ? await recipientsResponse.json() : [];
    if (version !== gestionLoadVersion || !panel.isConnected) return;
    // Les anciennes fixtures peuvent ne pas exposer cette route.
    if (!state || !Array.isArray(state.balances)) throw new Error('Soldes d’influence indisponibles.');
    gameState.influence = state;
    const canConvert = ['seigneur', 'eveque'].includes(gameState.s.type || 'seigneur');
    const metric = (key, label) => `<div class="influence-metric" data-resource="${key}">
      <label class="metric-label" for="rayonnement-${key}">${label}</label>
      ${gameState.isAdmin ? `<input id="rayonnement-${key}" name="${key}" type="number" step="1" ${key === 'prestige' ? 'min="0"' : ''} value="${state[key]}" required aria-label="${label}">` : `<strong class="metric-value${state[key] < 0 ? ' is-negative' : ''}">${escapeHtml(state[key])}</strong>`}
      </div>`;
    panel.innerHTML = `${gameState.isAdmin ? '<form id="influenceAdminForm">' : '<div class="influence-stock">'}
      <div class="influence-metrics">${metric('prestige', 'Prestige')}${metric('renommee', 'Renommée')}</div>
      <div id="influenceBalances" class="influence-grid">${state.balances.map(b => `<div class="duchy-balance${b.duchy_id === state.duchy?.id ? ' is-home' : ''}" data-duchy-id="${b.duchy_id}"${b.duchy_id === state.duchy?.id ? ' title="Duché de jure"' : ''}>
        <label for="influence-${b.duchy_id}">${escapeHtml(b.name)}</label>
        ${gameState.isAdmin ? `<input id="influence-${b.duchy_id}" name="influence_${b.duchy_id}" type="number" step="1" min="0" value="${b.amount}" required aria-label="${escapeHtml(influenceLabel(b.name))}">` : `<strong>${escapeHtml(b.amount)}</strong>`}</div>`).join('') || '<p>Aucun duché renseigné.</p>'}</div>
      ${gameState.isAdmin ? '<p class="influence-save-status" role="status" aria-live="polite"></p></form>' : '</div>'}
      ${canConvert ? `<form id="prestigeConversionForm" class="influence-conversion">
        <div class="influence-form-fields"><label>Quantité <input name="amount" type="number" aria-label="Prestige à convertir" min="1" step="1" max="${Math.max(0, Number(state.prestige))}" value="1" required></label>
        <label>En <select name="target"><option value="renommee">Renommée (1:1)</option><option value="influence" ${state.duchy ? '' : 'disabled'}>${escapeHtml(influenceLabel(state.duchy?.name))} (1:2)</option></select></label>
        <button type="submit" class="control-btn" title="Conversion irréversible" ${state.prestige > 0 ? '' : 'disabled'}>Convertir</button></div>
        <p role="status" aria-live="polite"></p></form>` : ''}`;
    const adminForm = panel.querySelector('#influenceAdminForm');
    if (adminForm) {
      adminForm.addEventListener('submit', event => event.preventDefault());
      adminForm.addEventListener('change', async event => {
        event.preventDefault();
        const input = event.target;
        if (!input.matches('input[type="number"]') || version !== gestionLoadVersion) return;
        const changes = {}, expected = {};
        const value = Number(input.value), key = input.name;
        let previous;
        if (['prestige', 'renommee'].includes(key)) {
          previous = state[key]; changes[key] = value; expected[key] = previous;
        } else {
          const balance = state.balances.find(b => `influence_${b.duchy_id}` === key);
          if (!balance) return;
          previous = balance.amount;
          changes.influence = [{ duchy_id: balance.duchy_id, amount: value, expected: previous }];
        }
        const status = adminForm.querySelector('[role="status"]');
        if (!input.value.trim() || !input.checkValidity() || !Number.isSafeInteger(value)) {
          input.value = previous; status.textContent = 'Saisissez un entier valide ; seule la renommée peut être négative.'; return;
        }
        if (value === previous) return;
        input.disabled = true; status.textContent = 'Enregistrement…';
        try {
          const result = await fetch('/api/seigneurie/influence', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ seigneurie_id: context, changes, expected }) });
          if (!result.ok) throw new Error(await readApiError(result, 'Modification des soldes impossible.'));
          if (version === gestionLoadVersion) await loadAndRender(context);
        } catch (error) { if (input.isConnected) input.value = previous; if (status.isConnected) status.textContent = error.message || 'Modification impossible.'; }
        finally { if (input.isConnected) input.disabled = false; }
      });
    }
    if (Array.isArray(recipients) && recipients.length && state.balances.some(b => b.amount > 0)) {
      panel.insertAdjacentHTML('beforeend', `<details class="influence-transfer"><summary>Envoyer de l’influence</summary><form id="influenceTransferForm" class="influence-form-fields">
        <label>Destinataire <select name="destination_id">${recipients.map(p => `<option value="${p.id}">${escapeHtml(p.name)}</option>`).join('')}</select></label>
        <label>Influence <select name="duchy_id">${state.balances.filter(b => b.amount > 0).map(b => `<option value="${b.duchy_id}">${escapeHtml(b.name)} (${b.amount})</option>`).join('')}</select></label>
        <label>Quantité <input name="amount" type="number" min="1" step="1" value="1" required style="width:6em"></label>
        <button class="control-btn" type="submit">Envoyer</button><p role="status" aria-live="polite"></p></form></details>`);
      const transfer = panel.querySelector('#influenceTransferForm');
      transfer.addEventListener('submit', async event => {
        event.preventDefault();
        const button = transfer.querySelector('button'); button.disabled = true;
        const payload = Object.fromEntries(['amount', 'duchy_id', 'destination_id'].map(key => [key, Number(transfer.elements[key].value)]));
        if (gameState.isAdmin) payload.seigneurie_id = context;
        try {
          const result = await fetch('/api/seigneurie/influence/transfer', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
          if (!result.ok) throw new Error(await readApiError(result, 'Envoi impossible.'));
          if (version === gestionLoadVersion) await loadAndRender(context);
        } catch (error) { if (transfer.isConnected) transfer.querySelector('[role="status"]').textContent = error.message || 'Envoi impossible.'; }
        finally { if (button.isConnected) button.disabled = false; }
      });
    }
    const form = panel.querySelector('#prestigeConversionForm');
    if (form) form.addEventListener('submit', async event => {
      event.preventDefault();
      const button = form.querySelector('button'), status = form.querySelector('[role="status"]');
      button.disabled = true;
      const payload = { amount: Number(form.elements.amount.value), target: form.elements.target.value };
      if (gameState.isAdmin) payload.seigneurie_id = context;
      try {
        const result = await fetch('/api/seigneurie/influence/convert', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
        if (!result.ok) throw new Error(await readApiError(result, 'Conversion impossible.'));
        if (version === gestionLoadVersion) await loadAndRender(context);
      } catch (error) { if (status.isConnected) status.textContent = error.message || 'Conversion impossible.'; }
      finally { if (button.isConnected) button.disabled = false; }
    });
  } catch (error) { if (version === gestionLoadVersion && panel.isConnected) panel.innerHTML = `<h2>Prestige, renommée et influence</h2><p role="status">${escapeHtml(error.message)}</p>`; }
}

async function loadAndRender(seigneurieId) {
  const influenceWasOpen = (seigneurieId == null || Number(seigneurieId) === Number(currentSeigneurieId)) && document.getElementById('influenceSection')?.open;
  const previewWasOpen = document.querySelector('#playerUpdatePanel .update-preview')?.open || false;
  const festivalWasOpen = (seigneurieId || null) === currentSeigneurieId && document.querySelector('#festivalOrganizer')?.open;
  const festivalForm = (seigneurieId || null) === currentSeigneurieId && document.querySelector('#festivalForm');
  const festivalDraft = festivalForm ? Object.fromEntries(Object.keys(HappinessRules.festivalValues).map(key => [key, festivalForm.elements[key].value])) : null;
  const loadVersion = ++gestionLoadVersion;
  document.dispatchEvent(new Event('gestion:refresh'));
  newRouteMode = false;
  eligibleTargets = {};
  ['tradeDestinationDialog', 'tradeRouteDialog'].forEach(id => {
    const dialog = document.getElementById(id);
    if (dialog?.open) dialog.close();
  });
  const tradeStatus = document.getElementById('tradeCreationStatus');
  if (tradeStatus) tradeStatus.textContent = '';
  document.dispatchEvent(new CustomEvent('gestion:auction-reset'));
  currentSeigneurieId = seigneurieId || null;
  try {
    const [res, bRes, iRes, tRes] = await Promise.all([
      fetch(`/api/my_seigneurie${seigneurieId ? `?seigneurie_id=${seigneurieId}` : ''}`, { cache: 'no-store' }),
      fetch('/api/building_properties'),
      fetch('/api/infrastructure_properties'),
      fetch('/api/tags')
    ]);
    if (!res.ok) throw new Error('Erreur');
    const data = await res.json();
    if (loadVersion !== gestionLoadVersion) return;
    latestUpdateReportId = data.latest_update_report_id || null;
    const isAdmin = currentUser && currentUser.is_admin && currentUser.act_as_admin !== false;
    if (!data.seigneurie) {
      currentSeigneurieId = null;
      document.dispatchEvent(new CustomEvent('gestion:player-context', { detail: { seigneurieId: null } }));
      setTabVisibility(false);
      clearGestionSections();
      const summary = document.getElementById('summary');
      if (summary) {
        const hint = isAdmin
          ? 'Sélectionnez une seigneurie via le sélecteur administrateur pour continuer.'
          : 'Contactez un administrateur pour être affecté à une seigneurie.';
        summary.innerHTML = `<div class="empty-state">Aucune seigneurie n’est associée à votre compte. ${hint}</div>`;
      }
      return;
    }
    setTabVisibility(true);
    const allBuildingProps = bRes.ok ? await bRes.json() : [];
    const allInfraProps = iRes.ok ? await iRes.json() : [];
    const tags = tRes.ok ? await tRes.json() : [];
    if (loadVersion !== gestionLoadVersion) return;
    tagLabels = Object.fromEntries(tags.map(t=> [String(t.id), t.label]));
    const s = data.seigneurie;
    currentSeigneurieId = s ? s.id : currentSeigneurieId;
    document.dispatchEvent(new CustomEvent('gestion:player-context', {
      detail: { seigneurieId: isAdmin ? currentSeigneurieId : null, auctionUnlocked: !!data.unlockedPages?.hotel_des_ventes }
    }));
    const inv = data.inventaire || {};
    const barony = data.barony || {};
    const seigneur = data.seigneur || {};
    const production = data.production || {};
    const productionDetails = data.productionDetails || {};
    const baronyProps = data.baronyProps || {};
    const employment = data.employment || { employed:0, slaves:0 };
    const employmentDetails = data.employmentDetails || [];
    const buildings = data.buildings || {};
    const infrastructures = data.infrastructures || {};
    const capacities = data.capacities || {};
    const buildingBonuses = data.buildingProductionBonus || {};
    const buildingBonusDetails = data.buildingProductionBonusDetails || {};
    const passiveSources = EffectSources.passiveSources({ ...s, buildings, infrastructures }, {
      buildingProperties: allBuildingProps, infrastructureProperties: allInfraProps, baronyProperties: data.playerEffectProperties || baronyProps
    });
    const limitEffects = EffectSources.total('barony_limit_bonus', passiveSources);
    const roleBuildings = allBuildingProps.filter(bp => PlayerTypes.isBuildingAvailable(bp, s.type));
    const roleInfrastructures = allInfraProps.filter(ip => PlayerTypes.isBuildingAvailable(ip, s.type));
    const buildingProps = roleBuildings.filter(bp => {
      try {
        const arr = bp.absolute_restrictions ? JSON.parse(bp.absolute_restrictions) : [];
        return arr.every(p => baronyProps[p]);
      } catch {
        return true;
      }
    });
    const bpMap = Object.fromEntries(roleBuildings.map(b => [String(b.id), b]));
    buildingPropsSelect = roleBuildings.map(b => ({ id: b.id, name: b.label || b.type }));
    const infraProps = roleInfrastructures.filter(ip => {
        try {
          const arr = ip.absolute_restrictions ? JSON.parse(ip.absolute_restrictions) : [];
          if (Array.isArray(arr)) {
            return arr.every(p => baronyProps[p]);
          }
          return true;
        } catch {
          return true;
        }
      });
    const ipMap = Object.fromEntries(roleInfrastructures.map(b => [String(b.id), b]));
    infraPropsSelect = roleInfrastructures.map(i => ({ id: i.id, name: i.label || i.type }));

    tagCounts = GameRules.constructionTags({ ...s, buildings, infrastructures }, roleBuildings, roleInfrastructures);
    const spellSuccess = data.spellSuccess || 75;
    const basicSpellDiscount = data.basicSpellDiscount || 0;
    const advancedSpellDiscount = data.advancedSpellDiscount || 0;
    const spellRange = data.spellRange || 5;
    const spellMax = data.spellMax || 0;
    const spellsCast = data.spellsCast || 0;
    const landTxMax = data.landTxMax || 0;
    const navalTxMax = data.navalTxMax || 0;
    const landTransactions = data.landTransactions || 0;
    const navalTransactions = data.navalTransactions || 0;
    const spellSuccessDetails = data.spellSuccessDetails || [];
    const basicSpellDiscountDetails = data.basicSpellDiscountDetails || [];
    const advancedSpellDiscountDetails = data.advancedSpellDiscountDetails || [];
    const spellRangeDetails = data.spellRangeDetails || [];
    const spellMaxDetails = data.spellMaxDetails || [];
    const updateStatus = data.updateStatus || null;
    gameState = { s, capacityDetails: data.capacityDetails || {}, tagCounts, passiveSources, limitEffects, employment, employmentDetails, buildings, infrastructures, bpMap, ipMap, buildingBonuses, buildingBonusDetails, productionDetails, production: data.production || {}, spellSuccess, basicSpellDiscount, advancedSpellDiscount, spellRange, spellMax, spellsCast, landTxMax, navalTxMax, landTransactions, navalTransactions, spellSuccessDetails, basicSpellDiscountDetails, advancedSpellDiscountDetails, spellRangeDetails, spellMaxDetails, inv, capacities, isAdmin, baronyProps, updateStatus };

    gameState.domiciliation = data.domiciliation;
    gameState.effectProperties = data.playerEffectProperties || baronyProps;
    Object.assign(gameState, { lord: data.seigneur || {}, barony: data.barony,
      festival: data.festival || null, courtesanBonus: data.courtesanBonus || 0, revoltPreview: data.revoltPreview || null });
    await renderTradeRoutes(barony.id);

    const summary = document.getElementById('summary');
    summary.innerHTML = `
      <div class="summary-content">
      <div class="summary-header-row">
        <div id="infoTables" class="resource-tables summary-info-tables">
          <div class="resource-table-container">
            <table id="generalInfoTable" class="admin-table"></table>
          </div>
          <div class="resource-table-container">
            <table id="deJureTable" class="admin-table"></table>
          </div>
        </div>
      </div>
      <div id="popAndTx" class="resource-tables">
        <div id="populationSummary" class="resource-table-container"></div>
        <div class="resource-table-container">
          <h2>Envois à venir et réceptions de la période</h2>
          <div class="pending-transactions-wrap">
          <table id="pendingTxTable" class="admin-table"></table>
          </div>
        </div>
      </div>
      <div id="resourceTables" class="resource-tables">
        <div class="resource-table-container">
          <h2>Ressources de base</h2>
          <table id="basicResourcesTable" class="admin-table resource-stock-table"></table>
        </div>
        <div class="resource-table-container">
          <h2>Ressources de Luxe</h2>
          <table id="luxuryResourcesTable" class="admin-table resource-stock-table"></table>
        </div>
        <div class="resource-table-container">
          <h2>Ressources Militaires</h2>
          <table id="militaryResourcesTable" class="admin-table resource-stock-table"></table>
        </div>
      </div>
      </div>
      <aside id="playerUpdatePanel" class="summary-update-panel" aria-label="Mise à jour de la seigneurie"></aside>
      <details id="influenceSection" class="influence-section"${influenceWasOpen ? ' open' : ''}>
        <summary>Prestige, renommée & influences</summary>
        <section id="influencePanel" class="resource-table-container" aria-label="Prestige, renommée et influence"></section>
      </details>
    `;

    const genTable = document.getElementById('generalInfoTable');
    genTable.innerHTML = `
      <tr><th colspan="2">Informations générales</th></tr>
      <tr><td>Nom du joueur</td><td>${escapeHtml(seigneur.player_name ?? (!isAdmin ? `${currentUser?.first_name || ''} ${currentUser?.last_name || ''}`.trim() : ''))}</td></tr>
      <tr><td>Nom du personnage</td><td>${seigneur.name || currentUser?.character_name || ''}</td></tr>
      <tr><td>Religion</td><td>${seigneur.religion_name || 'Inconnue'}</td></tr>
      <tr><td>Nom du Suzerain</td><td>${seigneur.overlord_name || 'Aucun'}</td></tr>
    `;

    const deJureTable = document.getElementById('deJureTable');
    deJureTable.innerHTML = `
      <tr><th colspan="2">Localisation de Jure</th></tr>
      <tr><td>Royaume</td><td>${barony.kingdom_name || 'Aucun'}</td></tr>
      <tr><td>Duché</td><td>${barony.duchy_name || 'Aucun'}</td></tr>
      <tr><td>Comté</td><td>${barony.county_name || 'Aucun'}</td></tr>
      <tr><td>Baronnie</td><td>${barony.name || 'Aucune'}</td></tr>
    `;
    renderUpdatePanel(updateStatus, inv, data.production || {});
    await renderInfluencePanel(loadVersion);
    if (loadVersion !== gestionLoadVersion) return;
    const previewDetails = document.querySelector('#playerUpdatePanel .update-preview');
    if (previewDetails) previewDetails.open = previewWasOpen;
    const nextFestivalForm = document.querySelector('#festivalForm');
    if (nextFestivalForm && festivalDraft) {
      Object.entries(festivalDraft).forEach(([key, value]) => { nextFestivalForm.elements[key].value = value; });
      nextFestivalForm.dispatchEvent(new Event('input'));
    }
    const nextFestivalDetails = document.querySelector('#festivalOrganizer');
    if (nextFestivalDetails && festivalWasOpen) nextFestivalDetails.open = true;


    const popSummary = document.getElementById('populationSummary');
    let employedHtml = employment.employed;
    if (employmentDetails.length) {
      const rows = employmentDetails
        .map(src => `<tr><td>${src.source} ${src.label}</td><td>${spanAmount(src.amount)}</td></tr>`)
        .join('');
      employedHtml = `<span class="tooltip">${employment.employed}<table class="tooltip-table">${rows}</table></span>`;
    }
    if (employment.employed > s.population) {
      employedHtml = `<span style="color:red">${employedHtml}</span>`;
    }
    const beginnerProtection = Number(s.beginner_protection) === 1;
    const maxTaxRate = beginnerProtection ? 5 : 12;
    const selectedTaxRate = Number(s.tax_rate ?? 5);
    const taxOptions = Array.from({ length: Math.max(maxTaxRate, selectedTaxRate) + 1 }, (_, i) =>
      `<option value="${i}" ${i > maxTaxRate ? 'disabled' : ''} ${i === selectedTaxRate ? 'selected' : ''}>${i}</option>`
    ).join('');

    const popField = isAdmin ? `<input type="number" id="popInput" value="${s.population}" style="width:6em">` : s.population;
    const slaveField = isAdmin ? `<input type="number" id="slaveInput" value="${employment.slaves}" style="width:6em">` : employment.slaves;
    const relField = isAdmin ? `<select id="religionSelect"></select>` : (barony.religion_name || 'Inconnue');
    const cultField = isAdmin ? `<select id="cultureSelect"></select>` : (barony.culture_name || 'Inconnue');
    popSummary.innerHTML = `
      <h2>Population</h2>
      <table class="admin-table">
        <tr><th>Info</th><th>Nombre</th></tr>
        <tr><td>Population totale</td><td>${popField}</td></tr>
        ${beginnerProtection ? '<tr class="beginner-protection"><td>Protection débutante</td><td>Active (jusqu’à 120 habitants)</td></tr>' : ''}
        <tr><td>Population employée</td><td>${employedHtml}</td></tr>
        <tr><td>Esclaves</td><td>${slaveField}</td></tr>
        <tr><td>IDH prévu</td><td id="populationHappiness">${renderProjectedIDH(gameState.revoltPreview || data)}</td></tr>
        <tr><td>Religion</td><td>${relField}</td></tr>
        <tr><td>Culture</td><td>${cultField}</td></tr>
        <tr><td>Taxes (écus)</td><td><select id="taxRate">${taxOptions}</select></td></tr>
      </table>
    `;
    if(isAdmin){
      const popInput = document.getElementById('popInput');
      const slaveInput = document.getElementById('slaveInput');
      popInput.addEventListener('change', ()=>{
        const val = parseInt(popInput.value,10) || 0;
        adminUpdate({ population: val });
      });
      slaveInput.addEventListener('change', ()=>{
        const val = parseInt(slaveInput.value,10) || 0;
        adminUpdate({ esclaves: val });
      });
      try {
        const [relRes, cultRes] = await Promise.all([fetch('/api/religions'), fetch('/api/cultures')]);
        const religions = relRes.ok ? await relRes.json() : [];
        const cultures = cultRes.ok ? await cultRes.json() : [];
        const relSelect = document.getElementById('religionSelect');
        const cultSelect = document.getElementById('cultureSelect');
        relSelect.innerHTML = religions.map(r=>`<option value="${r.id}" ${r.id===barony.religion_pop_id?'selected':''}>${r.name}</option>`).join('');
        cultSelect.innerHTML = cultures.map(c=>`<option value="${c.id}" ${c.id===barony.culture_id?'selected':''}>${c.name}</option>`).join('');
        relSelect.addEventListener('change', ()=>{
          adminUpdate({ religion_id: parseInt(relSelect.value,10) || null });
        });
        cultSelect.addEventListener('change', ()=>{
          adminUpdate({ culture_id: parseInt(cultSelect.value,10) || null });
        });
      } catch {}
    }

    const taxSelect = document.getElementById('taxRate');
    if (taxSelect) {
      taxSelect.addEventListener('change', async () => {
        const rate = parseInt(taxSelect.value, 10);
        const context = currentSeigneurieId;
        const version = gestionLoadVersion;
        const previousRate = Number(gameState.s.tax_rate) || 0;
        taxSavePending = true;
        taxSelect.disabled = true;
        previewTaxRate(rate);
        try {
          const payload = { tax_rate: rate };
          if (context) payload.seigneurie_id = context;
          const res = await fetch('/api/tax_rate', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
          });
          if (!res.ok) {
            const data = await res.json().catch(() => ({}));
            throw new Error(data.error || 'Erreur lors de la mise à jour des taxes.');
          }
          if (version === gestionLoadVersion) await loadAndRender(context);
        } catch (err) {
          if (version === gestionLoadVersion) {
            previewTaxRate(previousRate);
            taxSelect.value = String(previousRate);
            alert(err.message || 'Erreur lors de la mise à jour des taxes.');
          }
        } finally {
          taxSavePending = false;
          if (taxSelect.isConnected) taxSelect.disabled = false;
          renderUpdatePanel(gameState.updateStatus, gameState.inv, gameState.production);
        }
      });
    }

    await renderPendingTransactions();
    if (transactionToOpen) {
      openTransactionPopup(transactionToOpen);
      transactionToOpen = null;
      history.replaceState({}, '', location.pathname);
    }

    const ostPanel = document.getElementById('tab-ost');
    if (ostPanel && !document.getElementById('ostMilitaryResourcesTable')) {
      ostPanel.innerHTML = `
        <div class="resource-tables">
          <div class="resource-table-container">
            <h2>Ressources Militaires</h2>
            <table id="ostMilitaryResourcesTable" class="admin-table resource-stock-table"></table>
          </div>
        </div>`;
    }

    const basicTable = document.getElementById('basicResourcesTable');
    const luxuryTable = document.getElementById('luxuryResourcesTable');
    const militaryTable = document.getElementById('militaryResourcesTable');
    const ostTable = document.getElementById('ostMilitaryResourcesTable');

    basicTable.innerHTML = buildTable(basicResources, true, inv, production, productionDetails, capacities, isAdmin);
    luxuryTable.innerHTML = buildTable(luxuryResources, false, inv, production, productionDetails, capacities, isAdmin);
    militaryTable.innerHTML = buildTable(militaryResources, true, inv, production, productionDetails, capacities, isAdmin);
    if (ostTable) {
      ostTable.innerHTML = buildTable(militaryResources, true, inv, production, productionDetails, capacities, isAdmin);
    }

    renderDomiciliationRecruitment();
    renderHappinessSoldiers(ostPanel);
    renderRecruitment(ostPanel, gameState, body => submitMilitaryAction('/api/seigneurie/recruit', body));

    if(isAdmin){
      document.querySelectorAll('.resource-input').forEach(inp => {
        inp.addEventListener('change', () => {
          const key = inp.dataset.key;
          const val = parseInt(inp.value,10) || 0;
          if (key === 'hommes_darmes') {
            if (!Number.isSafeInteger(inp.valueAsNumber) || inp.valueAsNumber < 0) {
              inp.value = inv[key];
              return;
            }
            adminUpdate({ inventaire: { [key]: val }, expected: inv[key] });
          } else adminUpdate({ inventaire: { [key]: val } });
        });
      });
    }

    if (data.unlockedPages && data.unlockedPages.magie) {
      const magieBtn = document.querySelector('.tab-btn[data-tab="magie"]');
      const magiePanel = document.getElementById('tab-magie');
      if (magieBtn && magiePanel) {
        magieBtn.style.display = '';
        magiePanel.style.display = '';
        renderSpellInfo();
        try {
          const targetQuery = currentSeigneurieId ? `?seigneurie_id=${encodeURIComponent(currentSeigneurieId)}` : '';
          const [spellsRes, targetsRes, grimoireRes] = await Promise.all([
            fetch('/api/spells'),
            fetch(`/api/spell_targets${targetQuery}`),
            fetch(`/api/grimoire${isAdmin ? targetQuery : ''}`)
          ]);
          const spells = spellsRes.ok ? await spellsRes.json() : [];
          const targetData = targetsRes.ok ? await targetsRes.json() : { targets: [] };
          spellTargets = Array.isArray(targetData.targets) ? targetData.targets : [];
          const grimoire = grimoireRes.ok ? await grimoireRes.json() : null;
          if (loadVersion !== gestionLoadVersion) return;
          renderSpells(spells, grimoire);
          if (localStorage.getItem('gestionActiveTab') === 'magie') {
            magieBtn.click();
          }
        } catch (e) {
          console.error('Erreur chargement sorts', e);
        }
      }
    }

    const prodDiv = document.getElementById('productionInfra');
    const civilDiv = document.getElementById('civilInfra');
    const miliDiv = document.getElementById('militaryInfra');
    const commercialDiv = document.getElementById('commercialInfra');
    const freePop = availableWorkers(s.population, employment, employmentDetails);
    let tradeLinkCounts = data.tradeLinkCounts;
    if (!tradeLinkCounts && s.baronnie_id && buildingProps.some(property =>
      Object.keys(GameRules.buildingRequirements(property, allInfraProps).trade_links || {}).length)) {
      try {
        const { land, naval } = await fetchEstablishedTradeLinks(s.baronnie_id);
        tradeLinkCounts = { land: land.length, naval: naval.length };
      } catch {
        tradeLinkCounts = null;
      }
      if (loadVersion !== gestionLoadVersion) return;
    }
    if (prodDiv) {
      const hasBuildingActions = buildingProps.some(hasConstructionActions);
      let html = '<table class="admin-table" id="buildingsTable">';
      html += '<tr><th>Nom</th><th>Production</th><th>' + (s.type === 'eveque' ? 'Moines par exemplaire' : 'Employés') + '</th><th>Requis</th><th>Construits</th><th>Max</th><th>Activer</th><th>Prod. Tot.</th><th>Emp. Tot.</th><th>Coût</th><th>Construire</th><th>Détruire</th>' + (hasBuildingActions ? '<th>Actions</th>' : '') + '</tr>';
      for (const bp of buildingProps) {
        let prodLabel = '';
        if (bp.produces) {
          prodLabel = resourceLabels[bp.produces] || bp.produces || '';
        }
        const info = buildings[bp.id] || { built: 0, active: 0 };
        const baseProd = Number(bp.production) || 0;
        let bonusProd = buildingBonuses[bp.id] || buildingBonuses[String(bp.id)] || 0;
        const bonusDetails = buildingBonusDetails[bp.id] || buildingBonusDetails[String(bp.id)] || [];
        if (!bonusProd && bonusDetails.length) {
          bonusProd = bonusDetails.reduce((sum, b) => sum + b.amount, 0);
        }
        let prod = '';
        if (baseProd || bonusProd) {
          const per = baseProd + bonusProd;
          if (bonusProd) {
            const rows = [`<tr><td>Base</td><td>${spanAmount(baseProd)}</td></tr>`];
            for (const det of bonusDetails) {
              rows.push(`<tr><td>${escapeHtml(formatDetailLabel(det.label))}</td><td>${spanAmount(det.amount)}</td></tr>`);
            }
            prod = `<span class="tooltip" tabindex="0">${per} ${prodLabel}<table class="tooltip-table">${rows.join('')}</table></span>`;
          } else {
            prod = `${per} ${prodLabel}`;
          }
        }
        const built = info.built || 0;
        const active = info.active || 0;
        const workersPer = GameRules.constructionWorkers(s, bp);
        const populationRatio = s.type === 'eveque' ? Number(bp.workers_per_building) || 0 : workersPer;

        const populationLimit = GameRules.constructionPopulationLimit(s, bp);
        const maxVal = Math.min(GameRules.constructionMaximum(s, bp, tagCounts, baronyProps, limitEffects.amount), populationLimit);
        const maxValDisplay = renderConstructionMaximum(bp, baronyProps, maxVal, populationLimit, limitEffects);

        let costHtml = '';
        let hasResources = true;
        try {
          const costs = bp.costs ? JSON.parse(bp.costs) : {};
          const parts = [];
          for (const [k, q] of Object.entries(costs)) {
            const ok = (inv[k] || 0) >= q;
            if (!ok) hasResources = false;
            parts.push(renderConstructionCost(k, q, inv[k]));
          }
          costHtml = parts.join('<br>');
        } catch (e) {
          costHtml = '';
        }

        let restrHtml = '';
        let restrictionsMet = true;
        try {
          const infraR = GameRules.buildingRequirements(bp, allInfraProps);
          const parts = [];
          for (const [kind, minimum] of Object.entries(infraR.trade_links || {})) {
            const current = tradeLinkCounts ? GameRules.tradeLinkCount(tradeLinkCounts, kind) : null;
            const ok = current !== null && current >= minimum;
            if (!ok) restrictionsMet = false;
            const label = GameRules.tradeLinkLabels[kind];
            const detail = current == null ? 'décompte indisponible' : current + ' sur ' + minimum;
            parts.push('<span' + (ok ? '' : ' class="prod-negative"') + '>' + label + ' : ' + detail + '</span>');
          }
          if (infraR.buildings) {
            for (const [bid, qty] of Object.entries(infraR.buildings)) {
              const ref = bpMap[String(bid)];
              const name = ref ? (ref.label || ref.type) : bid;
              const builtInfo = buildings[bid] || buildings[String(bid)] || {};
              const ok = (builtInfo.built || 0) >= qty;
              if (!ok) restrictionsMet = false;
              const color = ok ? '' : ' style="color:red"';
              parts.push(`<span${color}>${formatRestriction(name, qty)}</span>`);
            }
          }
          if (infraR.infrastructures) {
            for (const [iid, qty] of Object.entries(infraR.infrastructures)) {
              const ref = ipMap[String(iid)];
              const name = ref ? (ref.label || ref.type) : iid;
              const entry = infrastructures[iid] || infrastructures[String(iid)] || 0;
              const builtCount = GameRules.operationalCount(entry);
              const ok = builtCount >= qty;
              if (!ok) restrictionsMet = false;
              const color = ok ? '' : ' style="color:red"';
              parts.push(`<span${color}>${formatRestriction(name, qty)}</span>`);
            }
          }
          if (infraR.population) {
            const ok = (s.population || 0) >= infraR.population;
            if (!ok) restrictionsMet = false;
            const color = ok ? '' : ' style="color:red"';
            parts.push(`<span${color}>Avoir au moins ${infraR.population} population</span>`);
          }
          if (infraR.resources) {
            for (const [res, qty] of Object.entries(infraR.resources)) {
              const label = resourceLabels[res] || res;
              const ok = (inv[res] || 0) >= qty;
              if (!ok) restrictionsMet = false;
              const color = ok ? '' : ' style="color:red"';
              parts.push(`<span${color}>Avoir au moins ${qty} ${label}</span>`);
            }
          }
          if (infraR.tags) {
            infraR.tags.forEach(cond => {
              const tagId = cond.tag || cond.tag_id;
              const cmp = cond.cmp || cond.op;
              const qty = cond.value;
              const name = tagLabels[tagId] || tagId;
              const count = tagCounts[tagId] || 0;
              const ok = cmp === '>=' ? count >= qty : count <= qty;
              if (!ok) restrictionsMet = false;
              const color = ok ? '' : ' style="color:red"';
              const cmpText = cmp === '>=' ? 'Avoir au moins' : 'Avoir au plus';
              parts.push(`<span${color}>${cmpText} ${qty} ${name}</span>`);
            });
          }
          restrHtml = parts.join('<br>');
        } catch (e) {
          restrHtml = '';
        }

        let maxReached = false;
        if (Number.isFinite(maxVal)) {
          if (built >= maxVal) {
            maxReached = true;
          }
        }

        const canBuild = hasResources && restrictionsMet;

        const perProd = baseProd + bonusProd;
        const prodTotal = perProd * active;
        let prodTotalHtml = '';
        if (prodTotal) {
          prodTotalHtml = `${prodTotal} ${prodLabel}`;
        }
        const empTotal = workersPer * active;

        const builtField = isAdmin ? `<input type="number" class="building-built-input" data-id="${bp.id}" value="${built}" style="width:6em">` : built;
        html += `<tr data-id="${bp.id}"><td>${bp.label || bp.type}</td><td>${prod}</td><td>${populationRatio.toLocaleString('fr-CA', { maximumFractionDigits: 6 })}</td><td>${restrHtml}</td><td>${builtField}</td><td>${maxValDisplay}</td>`;
        if (built > 0) {
          let maxActivate = built;
          if (workersPer) {
            const available = freePop + active * workersPer;
            maxActivate = Math.min(built, Math.max(active, Math.floor(available / workersPer)));
          }
          html += `<td><input type="number" min="0" max="${maxActivate}" value="${active}" class="activate-input" style="width:4em" data-id="${bp.id}" aria-label="Nombre actif : ${escapeHtml(bp.label || bp.type)}"><button type="button" class="activate-save-btn" data-id="${bp.id}">Appliquer</button></td>`;
        } else {
          html += '<td></td>';
        }
        html += `<td>${prodTotalHtml}</td><td>${empTotal}</td><td>${costHtml}</td>`;
        if (maxReached) {
          html += '<td></td>';
        } else {
          html += `<td><button class="build-btn" data-id="${bp.id}"${canBuild ? '' : ' disabled'}>Construire</button></td>`;
        }
        if (built > 0) {
          html += `<td><button class="destroy-btn" data-id="${bp.id}">Détruire</button></td>`;
        } else {
          html += '<td></td>';
        }
        if (hasBuildingActions) {
          html += '<td class="multi-col">' + renderConstructionActions(bp, info, active, productionDetails) + '</td>';
        }
        html += '</tr>';
      }
      html += '</table>';
      prodDiv.innerHTML = html;

      const table = document.getElementById('buildingsTable');
      table.addEventListener('click', handleBuildingTableClick);
      table.addEventListener('change', event => {
        if (event.target.classList.contains('var-workers-input')) return handleInfraTableChange(event, true);
        return handleBuildingActivationChange(event);
      });
    }

    if (civilDiv) {
      civilDiv.innerHTML = buildInfraTable(infraProps.filter(i=>i.type==='civil'), infrastructures, inv, 'civilInfraTable', isAdmin);
      const table = document.getElementById('civilInfraTable');
      table.addEventListener('click', handleInfraTableClick);
      table.addEventListener('change', handleInfraTableChange);
    }
    if (miliDiv) {
      miliDiv.innerHTML = buildInfraTable(infraProps.filter(i=>i.type==='militaire'), infrastructures, inv, 'militaryInfraTable', isAdmin);
      const table = document.getElementById('militaryInfraTable');
      table.addEventListener('click', handleInfraTableClick);
      table.addEventListener('change', handleInfraTableChange);
    }
    if (commercialDiv) {
      commercialDiv.innerHTML = buildInfraTable(infraProps.filter(i=>i.type==='commercial'), infrastructures, inv, 'commercialInfraTable', isAdmin);
      const table = document.getElementById('commercialInfraTable');
      table.setAttribute('role', 'table');
      table.setAttribute('aria-labelledby', 'commercialInfraTitle');
      const [header, ...rows] = table.rows;
      header.parentElement.setAttribute('role', 'rowgroup');
      header.setAttribute('role', 'row');
      for (const cell of header.cells) cell.setAttribute('role', 'columnheader');
      for (const row of rows) {
        row.setAttribute('role', 'row');
        for (const cell of row.cells) {
          const heading = header.cells[cell.cellIndex];
          cell.setAttribute('role', 'cell');
          cell.dataset.label = heading.textContent;
        }
      }
      table.addEventListener('click', handleInfraTableClick);
      table.addEventListener('change', handleInfraTableChange);
    }

    const propsDiv = document.getElementById('baronyProps');
    if (propsDiv) {
      propsDiv.innerHTML = buildPropsTable(baronyProps, isAdmin);
      if (isAdmin) {
        propsDiv.querySelectorAll('.prop-input').forEach(inp => inp.addEventListener('change', handlePropChange));
        const btn = propsDiv.querySelector('#editEffectsBtn');
        if (btn) btn.addEventListener('click', openEffectsEditor);
      }
    }
    document.querySelectorAll('.tooltip').forEach(trigger => {
      trigger.tabIndex = 0;
      if (!trigger.hasAttribute('aria-label')) trigger.setAttribute('aria-label', 'Afficher le détail des contributions');
    });
  } catch (e) {
    document.getElementById('summary').textContent = 'Erreur de chargement';
  }
}

async function handleBuildingTableClick(e) {
  if (e.target.classList.contains('instant-btn')) return handleInfraTableClick(e, true);
  const table = document.getElementById('buildingsTable');
  if (e.target.classList.contains('activate-save-btn')) {
    return handleBuildingActivationChange({ target: table.querySelector(`.activate-input[data-id="${e.target.dataset.id}"]`) });
  }
  if (e.target.classList.contains('build-btn')) {
    const id = e.target.dataset.id;
    console.log('[build] Bouton de construction cliqué pour', id);
    let payload = { id, quantity: 1 };
    try {
      if (currentSeigneurieId) payload.seigneurie_id = currentSeigneurieId;
      const resp = await fetch('/api/building', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      console.log('[build] Réponse du serveur', resp.status);
      if (resp.ok) {
        console.log('[build] Construction réussie');
        await loadAndRender(currentSeigneurieId);
      } else {
        const msg = await readApiError(resp, 'Construction du bâtiment impossible.');
        console.warn('[build] Construction refusée', resp.status, msg);
        alert(msg);
      }
    } catch (err) {
      console.error('[build] Erreur réseau ou serveur', err);
      alert(`Erreur réseau lors de la construction : ${err.message || 'serveur injoignable'}. Vérifiez votre connexion puis réessayez.`);
    }
  } else if (e.target.classList.contains('destroy-btn')) {
    const id = e.target.dataset.id;
    const ok = await showConfirm('Détruire ce bâtiment ? Les ressources dépensées ne seront pas récupérées. Êtes-vous sûr ?');
    if (!ok) return;
    try {
      const payload = { id };
      if (currentSeigneurieId) payload.seigneurie_id = currentSeigneurieId;
      const resp = await fetch('/api/building/destroy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      if (resp.ok) {
        await loadAndRender(currentSeigneurieId);
      } else {
        const msg = await readApiError(resp, 'Destruction du bâtiment impossible.');
        alert(msg);
      }
    } catch (err) {
      alert(`Erreur réseau lors de la destruction : ${err.message || 'serveur injoignable'}. Vérifiez votre connexion puis réessayez.`);
    }
  }
}

async function handleBuildingActivationChange(e) {
  const table = document.getElementById('buildingsTable');
  if (e.target.classList.contains('activate-input')) {
    const id = e.target.dataset.id;
    const input = table.querySelector(`input.activate-input[data-id="${id}"]`);
    const quantity = parseInt(input.value, 10);
    const bp = gameState.bpMap[id];
    const info = gameState.buildings[id] || { built: 0, active: 0 };
    if (input.disabled || quantity === Number(info.active || 0)) return;
    if (!Number.isSafeInteger(quantity) || quantity < 0 || quantity > Number(info.built || 0)) {
      input.value = info.active || 0;
      alert('La quantité active doit être un entier entre zéro et le nombre construit.');
      return;
    }
    const workersPer = bp ? GameRules.constructionWorkers(gameState.s, bp) : 0;
    const available = availableWorkers(gameState.s.population, gameState.employment, gameState.employmentDetails, (info.active || 0) * workersPer);
    if (workersPer && quantity > (info.active || 0) && quantity * workersPer > available) {
      alert('Population non employée insuffisante');
      input.value = info.active || 0;
      return;
    }
    const save = table.querySelector(`.activate-save-btn[data-id="${id}"]`);
    const context = currentSeigneurieId, version = gestionLoadVersion;
    input.disabled = true;
    if (save) { save.disabled = true; save.textContent = 'Enregistrement…'; }
    try {
      const payload = { id, quantity };
      if (currentSeigneurieId) payload.seigneurie_id = currentSeigneurieId;
      const resp = await fetch('/api/building/activate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      console.log('[build] Activation réponse', resp.status);
      if (resp.ok) {
        if (version === gestionLoadVersion) await loadAndRender(context);
      } else {
        input.value = info.active || 0;
        const msg = await readApiError(resp, 'Activation du bâtiment impossible.');
        console.warn('[build] Activation refusée', resp.status, msg);
        alert(msg);
      }
    } catch (err) {
      input.value = info.active || 0;
      console.error('[build] Erreur réseau lors de l\'activation', err);
      alert(`Erreur réseau lors de l’activation : ${err.message || 'serveur injoignable'}. Vérifiez votre connexion puis réessayez.`);
    } finally {
      input.disabled = false;
      if (save) { save.disabled = false; save.textContent = 'Appliquer'; }
    }
  } else if (e.target.classList.contains('building-built-input')) {
    const id = e.target.dataset.id;
    const qty = parseInt(e.target.value,10) || 0;
    adminUpdate({ buildings: { [id]: qty } });
  }
}

async function submitMilitaryAction(url, body, method = 'POST') {
  const context = currentSeigneurieId;
  const version = gestionLoadVersion;
  if (gameState.isAdmin && context) body.seigneurie_id = context;
  const response = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!response.ok) throw new Error(await readApiError(response, 'Opération impossible.'));
  if (version === gestionLoadVersion) await loadAndRender(context);
}

async function handleInfraTableClick(e, building = false) {
  if (e.target.matches('.infra-break-btn')) {
    const button = e.target;
    const version = gestionLoadVersion;
    button.disabled = true;
    try {
      if (await showConfirm('Briser un exemplaire ? Il restera construit et inactif jusqu’à sa réparation.') && version === gestionLoadVersion) {
        await submitMilitaryAction('/api/infrastructure/break', { id: Number(button.dataset.id) });
      }
    } catch (error) { alert(error.message); }
    finally { button.disabled = false; }
    return;
  }
  if (e.target.classList.contains('infra-build-btn')) {
    const button = e.target;
    if (button.disabled) return;
    button.disabled = true;
    const id = button.dataset.id;
    const context = currentSeigneurieId;
    const loadVersion = gestionLoadVersion;
    console.log('[infra] Bouton de construction infrastructure cliqué pour', id);
    try {
      const payload = { id, quantity: 1, action: button.dataset.action || 'build' };
      if (currentSeigneurieId) payload.seigneurie_id = currentSeigneurieId;
      const resp = await fetch('/api/infrastructure', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      console.log('[infra] Réponse du serveur', resp.status);
      if (resp.ok) {
        const result = await resp.json();
        if (loadVersion !== gestionLoadVersion) return;
        await loadAndRender(context);
        if (currentSeigneurieId === context && result.learnedSpells?.length) showUniversitySpells(result.learnedSpells);
      } else {
        const msg = await readApiError(resp, 'Construction de l’infrastructure impossible.');
        console.warn('[infra] Construction refusée', resp.status, msg);
        alert(msg);
      }
    } catch (err) {
      console.error('[infra] Erreur réseau lors de la construction', err);
      alert(`Erreur réseau lors de la construction : ${err.message || 'serveur injoignable'}. Vérifiez votre connexion puis réessayez.`);
    } finally {
      if (button.isConnected) button.disabled = false;
    }
  } else if (e.target.classList.contains('instant-btn')) {
    const id = e.target.dataset.id;
    const idx = e.target.dataset.idx;
    const row = e.target.closest('tr');
    const nb = parseInt(row.querySelector('.inst-nb').value,10) || 0;
    if(nb <= 0) return;
    try {
      const payload = { id, index: idx, quantity: nb };
      if (currentSeigneurieId) payload.seigneurie_id = currentSeigneurieId;
      const resp = await fetch(building ? '/api/building/instant_production' : '/api/infrastructure/instant_production', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      console.log('[infra] Conversion instantanée réponse', resp.status);
      if(resp.ok){
        await loadAndRender(currentSeigneurieId);
      }else{
        const msg = await readApiError(resp, 'Conversion de production impossible.');
        console.warn('[infra] Conversion refusée', resp.status, msg);
        alert(msg);
      }
    } catch (err) {
      console.error('[infra] Erreur réseau lors de la conversion', err);
      alert(`Erreur réseau lors de la conversion : ${err.message || 'serveur injoignable'}. Vérifiez votre connexion puis réessayez.`);
    }
  } else if (e.target.classList.contains('infra-destroy-btn')) {
    const id = e.target.dataset.id;
    const version = gestionLoadVersion;
    const ok = await showConfirm(gameState.infrastructures[id]?.broken
      ? 'Détruire définitivement un exemplaire brisé ? Il ne pourra plus être réparé.'
      : 'Détruire définitivement cette infrastructure ? Les ressources dépensées ne seront pas récupérées.');
    if(!ok || version !== gestionLoadVersion) return;
    try {
      const payload = { id };
      if (currentSeigneurieId) payload.seigneurie_id = currentSeigneurieId;
      const resp = await fetch('/api/infrastructure/destroy', {
        method:'POST',
        headers:{'Content-Type':'application/json'},
        body: JSON.stringify(payload)
      });
      if(resp.ok){
        await loadAndRender(currentSeigneurieId);
      } else {
        const msg = await readApiError(resp, 'Destruction de l’infrastructure impossible.');
        console.warn('[infra] Destruction refusée', resp.status, msg);
        alert(msg);
      }
    } catch (err) {
      console.error('[infra] Erreur réseau lors de la destruction', err);
      alert(`Erreur réseau lors de la destruction : ${err.message || 'serveur injoignable'}. Vérifiez votre connexion puis réessayez.`);
    }
  }
}

async function handleInfraTableChange(e, building = false) {
  if (e.target.classList.contains('var-workers-input')) {
    const id = e.target.dataset.id;
    const idx = e.target.dataset.idx;
    const qty = parseInt(e.target.value,10) || 0;
    const property = (building ? gameState.bpMap : gameState.ipMap)[id];
    const entry = (building ? gameState.buildings : gameState.infrastructures)[id] || {};
    const count = building ? entry.active : GameRules.operationalCount(entry);
    let eff;
    try { eff = JSON.parse(property.effects || '[]')[idx]; } catch { eff = null; }
    if(!eff) return;
    const maxWorkers = (eff.max_workers || 0) * count;
    const current = Math.min(maxWorkers, entry[`effect_${idx}_workers`] || 0);
    const freePop = availableWorkers(gameState.s.population, gameState.employment, gameState.employmentDetails, current);
    if(qty > maxWorkers){
      alert('Nombre trop élevé');
      e.target.value = current;
      updateVarWorkers(e.target);
      return;
    }
    if(qty > current && qty > freePop){
      alert('Population non employée insuffisante');
      e.target.value = current;
      updateVarWorkers(e.target);
      return;
    }
    try {
      const payload = { id, index: idx, quantity: qty };
      if (currentSeigneurieId) payload.seigneurie_id = currentSeigneurieId;
      const resp = await fetch(building ? '/api/building/assign_workers' : '/api/infrastructure/assign_workers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      if(resp.ok){
        await loadAndRender(currentSeigneurieId);
      }else{
        const msg = await readApiError(resp, 'Affectation des travailleurs impossible.');
        console.warn('[infra] Assignation refusée', resp.status, msg);
        alert(msg);
      }
    } catch(err){
      console.error('[infra] Erreur réseau affectation', err);
      alert(`Erreur réseau lors de l’affectation : ${err.message || 'serveur injoignable'}. Vérifiez votre connexion puis réessayez.`);
    }
  } else if (e.target.classList.contains('infra-built-input')) {
    const id = e.target.dataset.id;
    const qty = parseInt(e.target.value,10) || 0;
    adminUpdate({ infrastructures: { [id]: qty } });
  }
}

function buildInfraTable(list, infraBuilt = {}, inv = {}, tableId, editable = false) {
  const { buildings = {}, infrastructures = {}, s = {}, bpMap = {}, ipMap = {}, productionDetails = {}, baronyProps = {} } = gameState || {};
  const hasSpecialActions = list.some(ip => {
    const effects = safeParse(ip.effects, []);
    return Array.isArray(effects) && effects.some(effect =>
      effect.type === 'instant_production' || effect.type === 'variable_workers' ||
      (effect.type === 'breakable' && (infraBuilt[ip.id]?.broken || editable)));
  });
  let html = `<table class="admin-table" id="${tableId}"><tr><th>Nom</th><th class="infra-workers"${s.type === 'eveque' ? '>Moines par exemplaire' : ' title="Travailleurs requis par infrastructure">Trav./bât.'}</th><th>Construits</th><th>Max</th><th>Effets</th><th>Requis</th><th>Coût</th><th>Construire</th><th>Détruire</th>${hasSpecialActions ? '<th class="multi-col">Actions spéciales</th>' : ''}</tr>`;
  for (const ip of list) {
    const rule = safeParse(ip.restrictions, {}) || {};
    const transform = rule.transform;
    const entry = infraBuilt[ip.id] || infraBuilt[String(ip.id)] || 0;
    const built = typeof entry === 'object' ? (entry.built || 0) : entry;
    const entryObj = typeof entry === 'object' ? entry : {};
    const broken = entryObj.broken || 0;
    const active = GameRules.operationalCount(entry);
    const ratio = GameRules.repairRatio(ip);
    const marker = broken ? ` <span class="infra-broken">(brisé)${built > 1 ? ' ' + broken + '/' + built : ''}</span>` : '';

    const populationLimit = GameRules.constructionPopulationLimit(s, ip);
    const limitEffects = gameState.limitEffects;
    const maxVal = Math.min(GameRules.constructionMaximum(s, ip, gameState.tagCounts || {}, baronyProps, limitEffects?.amount), populationLimit);
    const maxValDisplay = limitEffects?.amount ? renderConstructionMaximum(ip, baronyProps, maxVal, populationLimit, limitEffects)
      : maxVal === Infinity ? '' : maxVal;
    const maxReached = Number.isFinite(maxVal) && built >= maxVal;

    const definitions = safeParse(ip.effects, []);
    const bonuses = Array.isArray(definitions) ? definitions.filter(effect =>
      ['barony_limit_bonus', 'monthly_production_bonus', 'revolt_theft_reduction'].includes(effect.type)) : [];
    const effectsHtml = ip.description ? ip.description.replace(/\n/g, '<br>')
      : bonuses.map(effect => escapeHtml(formatEffectText(effect))).join('<br>');

    let costHtml = '';
    let hasRes = true;
    try {
      const costs = ip.costs ? JSON.parse(ip.costs) : {};
      const parts = [];
      for (const [k, q] of Object.entries(costs)) {
        const ok = (inv[k] || 0) >= q;
        if (!ok) hasRes = false;
        parts.push(renderConstructionCost(k, q, inv[k]));
      }
      costHtml = parts.join('<br>');
    } catch {}

    let restrHtml = '';
    let restrOk = true;
    try {
      const restr = ip.restrictions ? JSON.parse(ip.restrictions) : {};
      const parts = [];
      if (restr.buildings) {
        for (const [bid, qty] of Object.entries(restr.buildings)) {
          const ref = bpMap[String(bid)];
          const name = ref ? (ref.label || ref.type) : bid;
          const builtInfo = buildings[bid] || buildings[String(bid)] || {};
          const ok = (builtInfo.built || 0) >= qty;
          if (!ok) restrOk = false;
          const color = ok ? '' : ' style="color:red"';
          parts.push(`<span${color}>${formatRestriction(name, qty)}</span>`);
        }
      }
      if (restr.infrastructures) {
        for (const [iid, qty] of Object.entries(restr.infrastructures)) {
          const ref = ipMap[String(iid)];
          const name = ref ? (ref.label || ref.type) : iid;
          const entry = infrastructures[iid] || infrastructures[String(iid)] || 0;
          const builtCount = GameRules.operationalCount(entry);
          const ok = builtCount >= qty;
          if (!ok) restrOk = false;
          const color = ok ? '' : ' style="color:red"';
          parts.push(`<span${color}>${formatRestriction(name, qty)}</span>`);
        }
      }
      if (restr.population) {
        const ok = (s.population || 0) >= restr.population;
        if (!ok) restrOk = false;
        const color = ok ? '' : ' style="color:red"';
        parts.push(`<span${color}>Avoir au moins ${restr.population} population</span>`);
      }
      if (restr.resources) {
        for (const [res, qty] of Object.entries(restr.resources)) {
          const label = resourceLabels[res] || res;
          const ok = (inv[res] || 0) >= qty;
          if (!ok) restrOk = false;
          const color = ok ? '' : ' style="color:red"';
          parts.push(`<span${color}>Avoir au moins ${qty} ${label}</span>`);
        }
      }
      if (restr.tags) {
        restr.tags.forEach(cond => {
          const tagId = cond.tag || cond.tag_id;
          const cmp = cond.cmp || cond.op;
          const qty = cond.value;
          const name = tagLabels[tagId] || tagId;
          const count = tagCounts[tagId] || 0;
          const ok = cmp === '>=' ? count >= qty : count <= qty;
          if (!ok) restrOk = false;
          const color = ok ? '' : ' style="color:red"';
          const cmpText = cmp === '>=' ? 'Avoir au moins' : 'Avoir au plus';
          parts.push(`<span${color}>${cmpText} ${qty} ${name}</span>`);
        });
      }
      restrHtml = parts.join('<br>');
    } catch {}

    const workersNeeded = transform && ipMap[transform.to] && ipMap[transform.from]
      ? GameRules.constructionWorkers(s, ipMap[transform.to], true) - GameRules.constructionWorkers(s, ipMap[transform.from], true)
      : GameRules.constructionWorkers(s, ip, true);
    const populationRatio = s.type === 'eveque' ? Number(ip.workers_per_building) || 0 : workersNeeded;
    const slavePrice = Math.max(0, Number(safeParse(ip.costs, {})?.esclaves) || 0);
    const slaveCost = slavePrice;
    const currentEmployment = Number(gameState.employment?.employed) || 0;
    const nextEmployment = Math.max(0, Number(s.population || 0) - availableWorkers(s.population, gameState.employment || {}, gameState.employmentDetails) + workersNeeded + slaveCost);
    const hasWorkers = nextEmployment <= Math.max(Number(s.population || 0), currentEmployment);
    const source = transform && infraBuilt[transform.from];
    const hasSource = !transform || GameRules.operationalCount(source) > 0;
    if (transform) restrHtml += `<div class="${hasSource ? '' : 'prod-negative'}">${escapeHtml(ipMap[transform.from]?.label || 'Source inconnue')} → ${escapeHtml(ipMap[transform.to]?.label || 'Destination inconnue')}</div>`;
    const canBuild = hasRes && restrOk && hasWorkers && !ip.pirate_site && hasSource;
    const builtField = editable ? `<input type="number" class="infra-built-input" data-id="${ip.id}" value="${built}" style="width:6em">` : built;
    html += `<tr data-id="${ip.id}"><td>${ip.label}${marker}</td><td class="infra-workers">${populationRatio.toLocaleString('fr-CA', { maximumFractionDigits: 6 })}</td><td>${builtField}</td><td>${maxValDisplay}</td><td>${effectsHtml}</td><td>${restrHtml}</td><td>${costHtml}</td>`;
    if (maxReached) {
      html += '<td></td>';
    } else {
      const buildButton = `<button class="build-btn infra-build-btn" data-id="${ip.id}" data-action="${transform ? 'transform' : 'build'}"${canBuild ? '' : ' disabled'}>${transform ? 'Transformer' : 'Construire'}</button>`;
      html += `<td>${ip.pirate_site ? 'Construction à venir' : hasWorkers ? buildButton : `<span class="tooltip construction-blocked" tabindex="0" aria-label="Travailleurs insuffisants">${buildButton}<table class="tooltip-table"><tr><td>Travailleurs insuffisants</td></tr></table></span>`}</td>`;
    }
    if (built > 0) {
      html += `<td><button class="destroy-btn infra-destroy-btn" data-id="${ip.id}">Détruire</button></td>`;
    } else {
      html += '<td></td>';
    }

    let extraHtml = hasSpecialActions ? renderConstructionActions(ip, { ...entryObj, built }, active, productionDetails) : '';
    if (broken && ratio !== null) {
      const base = safeParse(ip.costs, {}) || {};
      const costs = MilitaryRules.repairCosts(base, ratio);
      const affordable = Object.entries(costs).every(([key, price]) => Number(inv[key] || 0) >= price);
      const prices = Object.entries(costs).filter(([, price]) => price > 0).map(([key, price]) => {
        if (price === Number(base[key])) return renderConstructionCost(key, price, inv[key]);
        const stock = Number(inv[key] || 0);
        const detail = `Base : ${Number(base[key])} · Réparation : ${(ratio * 100).toLocaleString('fr-CA')} % · Stock : ${stock}`;
        return `<span class="tooltip${stock < price ? ' prod-negative' : ''}" tabindex="0"><strong>${escapeHtml(resourceLabels[key] || key)} : ${price}</strong><table class="tooltip-table"><tr><td>${detail}</td></tr></table></span>`;
      });
      extraHtml += `<div class="infra-repair"><button class="build-btn infra-build-btn" data-id="${ip.id}" data-action="repair"${affordable && restrOk && !ip.pirate_site ? '' : ' disabled'}>Réparer</button>
        <span>${prices.join(' · ') || 'Gratuit'}</span></div>`;
    }
    if (editable && active && ratio !== null) extraHtml += `<button type="button" class="infra-break-btn" data-id="${ip.id}">Briser</button>`;
    html += `${hasSpecialActions ? `<td class="multi-col">${extraHtml}</td>` : ''}</tr>`;
  }
  html += '</table>';
  return html;
}

function hasConstructionActions(property) {
  return safeParse(property.effects, []).some(effect => effect.type === 'instant_production' || effect.type === 'variable_workers');
}

function renderConstructionActions(property, entry, count, productionDetails) {
  if (!count) return '';
  const effects = safeParse(property.effects, []);
  const tables = [];
  effects.forEach((effect, index) => {
    const label = escapeHtml(resourceLabels[effect.resource] || effect.resource || '');
    if (effect.type === 'instant_production') {
      const { remaining: monthly, blocked, usage } = GameRules.instantProductionState(property, effects, index, entry, count,
        EffectSources.monthlyBonus(gameState.passiveSources, effect.resource));
      const lifetime = GameRules.lifetimeProductionState(effect, index, entry);
      const remaining = lifetime.remaining == null ? monthly : Math.min(monthly ?? Infinity, lifetime.remaining);
      const lifetimeText = lifetime.maximum == null ? '' : `<br>${lifetime.produced} / ${lifetime.maximum} produits à vie`;
      const quantity = remaining ?? 1;
      const costs = effect.costs || {};
      const total = Object.entries(costs).map(([resource, amount]) =>
        escapeHtml(resourceLabels[resource] || resource) + ' : ' + amount * quantity).join(', ');
      const reason = blocked ? (usage
        ? 'Aucun exemplaire disponible pour cette recette durant cette période.'
        : 'Une autre recette a déjà été utilisée durant cette période.') : '';
      const disabled = quantity ? '' : ' disabled';
      tables.push(`<table class="admin-table instant-prod-table">
        <tr><th>Production</th><th>Restant</th><th>Nb</th><th>Coût total</th><th>Convertir</th></tr>
        <tr><td class="prod-cell" data-base="${Number(effect.amount)}" data-res="${escapeHtml(effect.resource)}">${Number(effect.amount) * quantity} ${label}</td>
        <td class="rem-cell" title="${reason}">${blocked ? (usage ? 'Aucun exemplaire disponible' : 'Autre recette choisie') : (remaining ?? 'Illimité')}${lifetimeText}</td>
        <td><input type="number" class="inst-nb" min="1" ${remaining == null ? '' : 'max="' + remaining + '"'}
          value="${quantity}" aria-label="Nombre de conversions" oninput="updateInstantCost(this)"${disabled}></td>
        <td class="cost-cell" data-costs="${escapeHtml(JSON.stringify(costs))}">${total}</td>
        <td><button class="instant-btn" data-id="${property.id}" data-idx="${index}"${disabled}>Convertir</button></td></tr></table>`);
    } else if (effect.type === 'variable_workers') {
      const maxWorkers = (Number(effect.max_workers) || 0) * count;
      const assigned = Math.min(maxWorkers, entry[`effect_${index}_workers`] || 0);
      const detail = (productionDetails[effect.resource] || []).find(item => item.label === (property.label || property.type));
      const per = detail?.source ? detail.amount / detail.source : Number(effect.amount) || 0;
      tables.push(`<table class="admin-table var-workers-table">
        <tr><th>Assignés</th><th>Max</th><th>Production</th></tr>
        <tr><td><input type="number" class="var-workers-input" data-id="${property.id}" data-idx="${index}" min="0"
          max="${maxWorkers}" value="${assigned}" aria-label="Travailleurs assignés" oninput="updateVarWorkers(this)"></td>
        <td>${maxWorkers}</td><td class="vw-prod" data-per="${per}" data-res="${escapeHtml(effect.resource)}">${assigned * per} ${label}</td></tr></table>`);
    }
  });
  return tables.join('');
}

function updateInstantCost(el){
  const tr = el.closest('tr');
  const costCell = tr.querySelector('.cost-cell');
  const base = JSON.parse(costCell.dataset.costs || '{}');
  const nb = parseInt(el.value,10) || 0;
  const parts = [];
  for(const [r,a] of Object.entries(base)){
    const label = resourceLabels[r] || r;
    parts.push(`${label}: ${a*nb}`);
  }
  costCell.textContent = parts.join(', ');
  const prodCell = tr.querySelector('.prod-cell');
  const amount = parseInt(prodCell.dataset.base,10) || 0;
  const res = resourceLabels[prodCell.dataset.res] || prodCell.dataset.res;
  prodCell.textContent = `${amount*nb} ${res}`;
}

function updateVarWorkers(el){
  const tr = el.closest('tr');
  const prodCell = tr.querySelector('.vw-prod');
  const per = parseFloat(prodCell.dataset.per) || 0;
  const res = resourceLabels[prodCell.dataset.res] || prodCell.dataset.res;
  const nb = parseInt(el.value,10) || 0;
  prodCell.textContent = `${nb * per} ${res}`;
}

function handlePropChange(e) {
  const field = e.target.dataset.field;
  if (!field) return;
  let value;
  if (baronyPropBoolFields.includes(field)) {
    value = e.target.value === '1' ? 1 : 0;
  } else {
    value = e.target.value;
    value = value === '' ? null : parseInt(value, 10);
  }
  gameState.baronyProps[field] = value;
  adminUpdateBaronyProps({ [field]: value });
}

function openEffectsEditor() {
  const overlay = document.createElement('div');
  overlay.className = 'popup-overlay';
  const popup = document.createElement('div');
  popup.className = 'popup';
  const editor = makeEffectsInput(gameState.baronyProps.effects || '[]');
  popup.appendChild(editor);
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
  cancelBtn.addEventListener('click', () => overlay.remove());
  saveBtn.addEventListener('click', async () => {
    if (!editor.validate()) return;
    saveBtn.disabled = true;
    const saved = await adminUpdateBaronyProps({ effects: editor.getValue() });
    if (saved) overlay.remove();
    else saveBtn.disabled = false;
  });
}

function createCostEditor(val) {
  const container = document.createElement('div');
  const list = document.createElement('div');
  container.appendChild(list);
  const addBtn = document.createElement('button');
  addBtn.type = 'button';
  addBtn.textContent = '+';
  container.appendChild(addBtn);
  function addRow(res = '', qty = '') {
    const row = document.createElement('div');
    row.className = 'cost-row';
    const sel = document.createElement('select');
    const blank = document.createElement('option');
    blank.value = '';
    sel.appendChild(blank);
    resourceSelect.forEach(o => {
      const op = document.createElement('option');
      op.value = o.id;
      op.textContent = o.name;
      if (o.id === res) op.selected = true;
      sel.appendChild(op);
    });
    const qtyInput = document.createElement('input');
    qtyInput.type = 'number';
    qtyInput.min = '0';
    qtyInput.value = qty;
    const removeBtn = document.createElement('button');
    removeBtn.type = 'button';
    removeBtn.textContent = '-';
    removeBtn.addEventListener('click', () => row.remove());
    row.appendChild(sel);
    row.appendChild(qtyInput);
    row.appendChild(removeBtn);
    list.appendChild(row);
  }
  addBtn.addEventListener('click', () => addRow());
  try {
    const obj = JSON.parse(val || '{}');
    const entries = Object.entries(obj);
    if (entries.length) {
      entries.forEach(([r, q]) => addRow(r, q));
    } else {
      addRow();
    }
  } catch (e) {
    addRow();
  }
  container.getValue = () => {
    const res = {};
    list.querySelectorAll('.cost-row').forEach(rw => {
      const k = rw.querySelector('select').value;
      const q = parseInt(rw.querySelector('input[type="number"]').value, 10);
      if (k && q) {
        res[k] = q;
      }
    });
    return JSON.stringify(res);
  };
  return container;
}

function makeEffectsInput(val, context = 'barony') {
  return EffectEditor.create(val, { context, resources: resourceSelect, pages: pageSelect,
    buildings: buildingPropsSelect, infrastructures: infraPropsSelect, createCostEditor });
}

function buildTable(list, showMax = false, inv = {}, production = {}, productionDetails = {}, capacity = {}, editable = false) {
  let html = '<tr><th>Ressource</th><th>Quantité</th><th>Production</th>';
  if (showMax) html += '<th>Maximum</th>';
  html += '</tr>';
  for (const [key, label] of list) {
    const qty = inv[key] ?? 0;
    const rows = (productionDetails[key] || []).map(detail => ({
      label: detail.building ? `${formatDetailLabel(detail.label)} → ${detail.building}` : formatDetailLabel(detail.label),
      amount: detail.amount
    }));
    const total =
      production[key] !== undefined
        ? production[key]
        : rows.reduce((sum, s) => sum + s.amount, 0);
    let prodHtml = '';
    if (total) {
      if (rows.length) {
        const tableRows = rows.map(r => `<tr><td>${escapeHtml(r.label)}</td><td>${spanAmount(r.amount)}</td></tr>`);
        prodHtml = `<span class="tooltip">${spanAmount(total)}<table class="tooltip-table">${tableRows.join('')}</table></span>`;
      } else {
        prodHtml = spanAmount(total);
      }
    }
    const qtyHtml = editable ? `<input type="number" class="resource-input" data-key="${key}" value="${qty}">` : qty;
    html += `<tr><td>${label}</td><td>${qtyHtml}</td><td>${prodHtml}</td>`;
    if (showMax) {
      const delta = capacity[key] - MilitaryRules.capacity;
      const details = (gameState.capacityDetails?.[key] || []).map(item =>
        `<tr><td>${escapeHtml(item.label)} : ${item.amount > 0 ? '+' : ''}${item.amount}</td></tr>`).join('');
      const value = key === 'hommes_darmes' && delta
        ? `<span class="tooltip" tabindex="0"><strong>${capacity[key]}</strong><table class="tooltip-table"><tr><td>Base : ${MilitaryRules.capacity}</td></tr>${details || `<tr><td>Modificateurs : ${delta > 0 ? '+' : ''}${delta}</td></tr>`}</table></span>`
        : capacity[key] ?? '';
      html += `<td>${value}</td>`;
    }
    html += '</tr>';
  }
  return html;
}

function spanAmount(val, suffix = '') {
  const sign = val > 0 ? '+' : '';
  const cls = val > 0 ? 'prod-positive' : 'prod-negative';
  return `<span class="${cls}">${sign}${val}${suffix}</span>`;
}

function formatDetailLabel(label) {
  return label === 'Baronnie' ? 'Bonus Baronnie' : label;
}

function formatRestriction(name, qty) {
  if (qty === 1) {
    const article = name.trim().endsWith('e') ? 'une' : 'un';
    return `Nécessite ${article} ${name}`;
  }
  return `Avoir au moins ${qty} ${name}`;
}

function formatEffectText(e) {
  if (!e || typeof e !== 'object') return '';
  if (e.type === 'barony_limit_bonus') return `Champs et pêche : +${e.amount} % des limites initiales`;
  if (e.type === 'revolt_theft_reduction') return `Vols en révolte : −${e.amount} %`;
  if (e.type === 'monthly_production_bonus') return `${resourceLabels[e.resource] || e.resource} : +${e.amount} utilisations par mois`;
  if (e.type === 'domiciliation_bonus') return `Bonus domiciliation : +${e.amount} habitants par carte`;
  if (AuctionRules.effectLabels[e.type]) return `${AuctionRules.effectLabels[e.type]} : ${e.amount}${e.type.endsWith('_discount') ? ' points' : e.type === 'auction_duration_bonus' ? ' périodes' : ''}`;
  switch (e.type) {
    case 'storage':
      return `Stockage +${e.amount} ${resourceLabels[e.resource] || e.resource}`;
    case 'production':
      return `+${e.amount} ${resourceLabels[e.resource] || e.resource}`;
    case 'building_production': {
      const bp = gameState.bpMap ? gameState.bpMap[String(e.building)] : null;
      const lbl = bp ? (bp.label || bp.type) : e.building;
      return `+${e.amount} ${lbl}`;
    }
    case 'infra_production': {
      const ip = gameState.ipMap ? gameState.ipMap[String(e.infrastructure)] : null;
      const lbl = ip ? (ip.label || ip.type) : e.infrastructure;
      return `x${e.multiplier || e.amount} ${lbl}`;
    }
    case 'idh':
      return `IDH +${e.amount}`;
    case 'instant_production':
      return `${e.amount} ${resourceLabels[e.resource] || e.resource}`;
    case 'variable_workers':
      return `${e.amount} ${resourceLabels[e.resource] || e.resource}/travailleur`;
    case 'unlock_page':
      return `Débloque ${pageSelect.find(page => page.id === e.page)?.name || e.page}`;
    case 'spell_success':
      return `Réussite sort +${e.amount}%`;
    case 'spell_basic_discount':
      return `Réduc. sort basique +${e.amount}%`;
    case 'spell_advanced_discount':
      return `Réduc. sort avancé +${e.amount}%`;
    case 'spell_range':
      return `Portée sort +${e.amount}`;
    case 'university_magic':
      return 'Sort avancé aléatoire à la construction et accès à l’apprentissage';
    case 'advanced_spell_max':
      return 'Ancien réglage du grimoire';
    case 'spell_max_per_month':
      return `Sorts max +${e.amount}/mois`;
    case 'variable_production':
      return `Production ${resourceLabels[e.resource] || e.resource} ratio ${e.ratio} max ${e.max}`;
    case 'random_luxury':
      return `+${e.amount} ressource de luxe aléatoire`;
    default:
      return e.type || '';
  }
}

function buildPropsTable(props, isAdmin) {
  const effects = safeParse(props.effects, []);
  const effectText = effects.map(formatEffectText).filter(Boolean).join(', ');
  let html = '<table class="admin-table"><tr><th>Propriété</th><th>Valeur</th></tr>';
  for (const [key, label] of Object.entries(baronyPropLabels)) {
    if (key === 'effects') continue;
    let val = props[key];
    if (isAdmin) {
      if (baronyPropBoolFields.includes(key)) {
        const yesSel = val ? 'selected' : '';
        const noSel = !val ? 'selected' : '';
        html += `<tr><td>${label}</td><td><select class="prop-input" data-field="${key}"><option value="1" ${yesSel}>Oui</option><option value="0" ${noSel}>Non</option></select></td></tr>`;
      } else {
        const v = val !== undefined && val !== null ? val : '';
        html += `<tr><td>${label}</td><td><input type="number" class="prop-input" data-field="${key}" value="${v}"></td></tr>`;
      }
    } else {
      if (baronyPropBoolFields.includes(key)) {
        val = val ? 'Oui' : 'Non';
      } else if (val === undefined || val === null) {
        val = '';
      }
      html += `<tr><td>${label}</td><td>${val}</td></tr>`;
    }
  }
  if (isAdmin) {
    html += `<tr><td>Autres bonus</td><td><span id="effectsSummary">${effectText}</span> <button id="editEffectsBtn">Modifier</button></td></tr>`;
  } else {
    html += `<tr><td>Autres bonus</td><td>${effectText}</td></tr>`;
  }
  html += '</table>';
  return html;
}

async function castSpell(id) {
  try {
    const qtyInput = document.querySelector(`input.spell-qty[data-id="${id}"]`);
    if (qtyInput && !qtyInput.reportValidity()) return;
    const amount = qtyInput ? Number(qtyInput.value) : 0;
    const targetSelect = document.getElementById('spellTargetSelect');
    const targetSeigneurieId = targetSelect ? parseInt(targetSelect.value, 10) : 0;
    const playerId = currentSeigneurieId;
    const spell = currentSpells.find(s => String(s.id) === String(id));
    const payload = { id, amount, target_seigneurie_id: targetSeigneurieId };
    if (currentSeigneurieId) payload.seigneurie_id = currentSeigneurieId;
    const resp = await fetch('/api/cast_spell', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    if (currentSeigneurieId !== playerId) return;
    if (resp.ok) {
      const data = await resp.json();
      showSpellResult(data.success, spell, amount, null, data.randomLuxury, data.variableAmounts);
      await loadAndRender(currentSeigneurieId);
    } else {
      const data = await resp.json().catch(() => ({}));
      showSpellResult(false, spell, amount, data.error || 'Impossible de lancer le sort');
    }
  } catch (e) {
    console.error('Erreur lancement sort', e);
    const spell = currentSpells.find(s => String(s.id) === String(id));
    showSpellResult(false, spell, 0, 'Impossible de lancer le sort');
  }
}

function renderSpellInfo() {
  const container = document.getElementById('spellInfo');
  if (!container) return;
  const { spellSuccess = 75, basicSpellDiscount = 0, advancedSpellDiscount = 0, spellRange = 5, spellMax = 0, spellsCast = 0,
    spellSuccessDetails = [], basicSpellDiscountDetails = [], advancedSpellDiscountDetails = [], spellRangeDetails = [], spellMaxDetails = [], inv = {}, capacities = {} } = gameState;
  const pmVal = (inv.points_magique || 0) + ' / ' + (capacities.points_magique || 0);
  container.innerHTML = `<table class="admin-table"><tr><th colspan="2">Informations générales</th></tr>
    <tr><td>Points magiques</td><td>${buildTooltipValue(pmVal, [])}</td></tr>
    <tr><td>Taux de réussite des sorts de base</td><td>${buildTooltipValue(spellSuccess + '%', spellSuccessDetails, '%')}</td></tr>
    <tr><td>Rabais sur les sorts de base</td><td>${buildTooltipValue(basicSpellDiscount + '%', basicSpellDiscountDetails, '%')}</td></tr>
    <tr><td>Rabais sur les sorts avancés</td><td>${buildTooltipValue(advancedSpellDiscount + '%', advancedSpellDiscountDetails, '%')}</td></tr>
    <tr><td>Portée des sorts</td><td>${buildTooltipValue(spellRange, spellRangeDetails)}</td></tr>
    <tr><td>Sorts jettables</td><td>${buildTooltipValue(spellsCast + ' / ' + spellMax, spellMaxDetails)}</td></tr>
  </table>`;
}

function showUniversitySpells(spells) {
  const dialog = document.createElement('dialog');
  dialog.className = 'popup';
  dialog.setAttribute('aria-labelledby', 'universitySpellsTitle');
  dialog.innerHTML = `<h2 id="universitySpellsTitle">${spells.length === 1 ? 'Sort avancé appris' : 'Sorts avancés appris'}</h2>
    <p>${spells.map(spell => escapeHtml(spell.label)).join('<br>')}</p>
    <form method="dialog"><button class="control-btn">Fermer</button></form>`;
  dialog.addEventListener('close', () => dialog.remove(), { once: true });
  document.body.appendChild(dialog);
  dialog.showModal();
}

function renderSpells(spells, grimoire) {
  currentSpells = spells;
  const container = document.getElementById('spellList');
  if (!container) return;
  const playerId = currentSeigneurieId;
  const learned = new Set(grimoire?.learned);
  const row = s => {
    const variable = variableSpellEffect(s);
    const costStr = renderSpellCost(s, variable, 0);
    const effStr = renderSpellDescription(s, variable);
    let qtyField = '';
    if (variable) {
      const signed = s.type === 'base';
      const bounds = variable.max ? `max="${variable.max}" ${signed ? `min="-${variable.max}"` : ''}` : '';
      qtyField = `<input type="number" class="spell-qty" data-id="${s.id}" ${bounds} ${signed ? '' : 'min="1"'}
        aria-label="Quantité pour ${escapeHtml(s.label)}" title="${signed ? 'Une valeur négative retire des ressources à la cible.' : 'Quantité produite'}">`;
    }
    return `<tr><td>${escapeHtml(s.label)}</td><td class="spell-cost" data-id="${s.id}">${costStr}</td><td>${effStr}</td><td>${qtyField}</td>
      <td><button class="cast-spell" data-id="${s.id}">Lancer</button></td></tr>`;
  };
  const targetOptions = spellTargets.map(target => {
    const isOrigin = Number(target.seigneurie_id) === Number(gameState.s && gameState.s.id);
    const distance = Number.isFinite(target.distance) ? ` · ${target.distance}` : '';
    const ownLabel = isOrigin ? ' (vous)' : '';
    const label = `(#${target.baronnie_id}) ${target.barony_name || 'Baronnie inconnue'}${ownLabel}${distance}`;
    return `<option value="${target.seigneurie_id}">${escapeHtml(label)}</option>`;
  }).join('');
  const targetControl = targetOptions
    ? `<div class="spell-target-control"><label for="spellTargetSelect">Baronnie cible :</label><select id="spellTargetSelect">${targetOptions}</select><span>Portée : ${gameState.spellRange ?? 5}</span></div>`
    : '<p class="empty-state">Aucune seigneurie à portée ne peut recevoir un sort.</p>';
  const spellTable = rows => `<table class="admin-table"><tr><th>Nom</th><th>Coût</th><th>Effets</th><th>Quantité</th><th></th></tr>${rows}</table>`;
  const base = spells.filter(spell => spell.type === 'base');
  const advanced = spells.filter(spell => spell.type === 'advanced');
  container.innerHTML = `${targetControl}
    <section aria-labelledby="baseSpellsTitle"><h2 id="baseSpellsTitle">Sorts de base</h2>${spellTable(base.map(row).join(''))}</section>
    <section id="grimoireSection" aria-labelledby="advancedSpellsTitle"><h2 id="advancedSpellsTitle">Sorts avancés</h2></section>`;
  renderGrimoire(container.querySelector('#grimoireSection'), advanced, grimoire, spellTable, row, learned);
  container.querySelectorAll('button.cast-spell').forEach(btn => {
    btn.disabled ||= !targetOptions;
    btn.addEventListener('click', () => { if (currentSeigneurieId === playerId) castSpell(btn.dataset.id); });
  });
  container.querySelectorAll('input.spell-qty').forEach(input => {
    input.addEventListener('input', () => updateSpellCost(input.dataset.id));
  });
}

function renderGrimoire(section, catalog, grimoire, spellTable, row, learned) {
  if (!grimoire) {
    section.insertAdjacentHTML('beforeend', '<p>Le grimoire est temporairement indisponible.</p>');
    return;
  }
  const known = catalog.filter(spell => learned.has(spell.id));
  section.insertAdjacentHTML('beforeend', known.length
    ? spellTable(known.map(row).join(''))
    : '<p>Aucun sort avancé appris.</p>');
  const available = catalog.filter(spell => !learned.has(spell.id));
  if (!available.length) return;
  if (!grimoire.canLearn) {
    section.insertAdjacentHTML('beforeend', '<p>Construisez une université pour apprendre de nouveaux sorts avancés.</p>');
    return;
  }

  const form = document.createElement('form');
  const status = document.createElement('p');
  status.setAttribute('role', 'status');
  const submit = document.createElement('button');
  submit.type = 'submit';
  submit.className = 'control-btn';
  const select = document.createElement('select');
  select.id = 'spellToLearn';
  for (const spell of available) {
    const cost = formatCosts(GameRules.spellLearningCosts(safeParse(spell.learning_costs, {}) || {}));
    select.add(new Option(`${spell.label} — ${cost}`, spell.id));
  }
  const label = document.createElement('label');
  label.htmlFor = select.id;
  label.textContent = 'Sort à apprendre ';
  submit.textContent = 'Apprendre le sort';
  form.append(label, select, submit, status);
  section.append(form);
  const playerId = currentSeigneurieId;
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (currentSeigneurieId !== playerId) return;
    submit.disabled = true;
    try {
      const body = { spell_ids: [Number(select.value)] };
      if (gameState.isAdmin && playerId) body.seigneurie_id = playerId;
      const response = await fetch('/api/grimoire/learn', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      if (currentSeigneurieId === playerId) await loadAndRender(playerId);
    } catch (error) {
      status.textContent = error.message || 'Impossible de modifier le grimoire.';
      submit.disabled = false;
    }
  });
}

function formatCosts(costs) {
  return Object.entries(costs).map(([r, a]) => `${a} ${resourceLabels[r] || r}`).join(', ');
}

function spellDiscount(spell) {
  return (spell.type === 'base' ? gameState.basicSpellDiscount : gameState.advancedSpellDiscount) || 0;
}

function variableSpellEffect(spell) {
  const effects = safeParse(spell.effects, []);
  return Array.isArray(effects) ? effects.find(effect => effect?.type === 'variable_production') : undefined;
}

function spellDiscountModifiers(spell) {
  const details = (spell.type === 'base' ? gameState.basicSpellDiscountDetails : gameState.advancedSpellDiscountDetails) || [];
  const sources = details.filter(detail => detail.label !== 'Base' && detail.amount);
  return sources.length ? sources.map(detail => ({ label: detail.label, value: `${detail.amount} %` }))
    : [{ label: 'Modificateur du coût', value: `${spellDiscount(spell)} %` }];
}

function renderSpellCost(spell, variable, amount) {
  const configured = safeParse(spell.costs, {}) || {};
  const base = GameRules.spellCastQuote(configured, variable, amount, 0).costs;
  const { costs } = GameRules.spellCastQuote(configured, variable, amount, spellDiscount(spell));
  if (!Object.keys(costs).length) return variable ? 'Choisir une quantité' : '—';
  return Object.entries(costs).map(([resource, quantity]) => {
    const unit = resourceLabels[resource] || resource;
    const value = `${quantity} ${unit}`;
    return renderModifiedValue(value, `${base[resource]} ${unit}`,
      quantity === base[resource] ? [] : spellDiscountModifiers(spell));
  }).join(', ');
}

function renderSpellDescription(spell, variable) {
  const description = spell.description || '';
  if (!variable) return escapeHtml(description);
  const factor = GameRules.spellDiscountFactor(spellDiscount(spell));
  const formatRate = ratio => Number(ratio).toLocaleString('fr-CA', { maximumSignificantDigits: 6 });
  const ratio = variable.ratio || 1;
  const unit = resourceLabels[variable.resource] || variable.resource;
  const base = `${formatRate(ratio)} ${unit}/PM`;
  const rate = factor ? `${formatRate(ratio / factor)} ${unit}/PM` : 'Aucun coût variable en PM';
  const value = renderModifiedValue(rate, base, rate === base ? [] : spellDiscountModifiers(spell));
  const sign = spell.type === 'base' ? '± ' : '+ ';
  const max = variable.max ? ` (maximum ${escapeHtml(variable.max)})` : '';
  const note = description.replace(/^\s*(?:\+\s*(?:ou\s*[-–]\s*)?|±\s*)?[\d.,]+\s+[^/\n]+\/\s*PM\b\s*(?:\(max[^)]*\))?\s*/i, '');
  return `${factor ? sign : ''}${value}${max}${note ? ` · ${escapeHtml(note)}` : ''}`;
}

function updateSpellCost(id) {
  const cell = document.querySelector(`.spell-cost[data-id="${id}"]`);
  const input = document.querySelector(`input.spell-qty[data-id="${id}"]`);
  const spell = currentSpells.find(spell => String(spell.id) === String(id));
  if (!cell || !input || !spell) return;
  const variable = variableSpellEffect(spell);
  cell.innerHTML = renderSpellCost(spell, variable, parseInt(input.value, 10) || 0);
}

function formatEffectSummary(e, amount, luxuryName) {
  if (e.type === 'production') {
    return `${e.amount} ${resourceLabels[e.resource] || e.resource}`;
  }
  if (e.type === 'variable_production') {
    return `${Math.abs(amount)} ${resourceLabels[e.resource] || e.resource}${amount < 0 ? ' retirés' : ''}`;
  }
  if (e.type === 'unlock_page') {
    return `Débloque ${e.page}`;
  }
  if (e.type === 'idh') {
    return `IDH ${e.amount}`;
  }
  if (e.type === 'random_luxury') {
    if (luxuryName) return `${e.amount} ${resourceLabels[luxuryName] || luxuryName}`;
    return `${e.amount} ressource de luxe aléatoire`;
  }
  return e.type;
}

function showSpellResult(success, spell, amount, error, randomLuxury, variableAmounts) {
  const overlay = document.createElement('div');
  overlay.className = 'popup-overlay';
  const popup = document.createElement('div');
  popup.className = `popup ${success ? 'spell-success' : 'spell-failure'}`;
  const title = document.createElement('h2');
  title.textContent = success ? 'Sort réussi' : 'Échec du sort';
  popup.appendChild(title);
  const content = document.createElement('div');
  if (success) {
    const effs = safeParse(spell.effects, []);
    let luxIdx = 0;
    let variableIdx = 0;
    const items = effs.map(e => {
      let luxName;
      if (e.type === 'random_luxury' && Array.isArray(randomLuxury)) {
        luxName = randomLuxury[luxIdx++] || null;
      }
      const actual = e.type === 'variable_production' ? variableAmounts?.[variableIdx++] ?? amount : amount;
      const summary = amount < 0 && actual === 0 && e.type === 'variable_production'
        ? 'Aucune ressource disponible à retirer.' : formatEffectSummary(e, actual, luxName);
      return `<li>${escapeHtml(summary)}</li>`;
    }).join('');
    content.innerHTML = `<ul>${items}</ul>`;
  } else {
    content.textContent = error || 'Le sort a échoué.';
  }
  popup.appendChild(content);
  const btn = document.createElement('button');
  btn.textContent = 'Fermer';
  btn.addEventListener('click', () => overlay.remove());
  popup.appendChild(btn);
  overlay.appendChild(popup);
  document.body.appendChild(overlay);
}

let tradeMapCore = null;
let tradeAdjacency = {};
let tradeBaronies = null;
let seigneurNameMap = {};
let newRouteMode = false;
let eligibleTargets = {};
let currentTradeBaronyId = null;
let seaZoneAdjacency = {};
let zoneBaronies = {};
let baronyZones = {};

let tradeLinksState = [];
let tradeRouteDialogData = { target: null, methods: [], method: 'land', landSelections: [], seaSelections: [] };
let tradePreviewState = null;
let maritimeZonePixelsState = {};
let maritimeZoneMapState = {};

async function ensureTradeData() {
  if (tradeBaronies && Object.keys(maritimeZoneMapState).length) return;
  try {
    const [barRes, seiRes, zoneRes] = await Promise.all([
      fetch('/api/baronies'),
      fetch('/api/seigneurs'),
      fetch('/api/maritime_zones')
    ]);
    if (!barRes.ok || !seiRes.ok || !zoneRes.ok) throw new Error('Données commerciales indisponibles.');
    const barData = await barRes.json();
    const seigs = await seiRes.json();
    const zones = await zoneRes.json();
    if (![barData, seigs, zones].every(Array.isArray)) throw new Error('Données commerciales invalides.');
    seigneurNameMap = Object.fromEntries(seigs.map(s => [s.id, s.name]));
    tradeBaronies = barData.map(b => ({
      id: b.id,
      name: b.name,
      seigneur_id: b.seigneur_id,
      seigneur_name: seigneurNameMap[b.seigneur_id]
    }));
    maritimeZoneMapState = Object.fromEntries(zones.map(z => [z.id, z]));
  } catch (error) {
    tradeBaronies = [];
    maritimeZoneMapState = {};
    throw error;
  }
}

function computeShortestTradePath(startId, endId, adjacency) {
  if (!startId || !endId) return null;
  if (startId === endId) return { path: [startId], distance: 0 };
  const dist = { [startId]: 0 };
  const prev = {};
  const queue = [{ id: startId, dist: 0 }];
  while (queue.length) {
    let bestIndex = 0;
    for (let i = 1; i < queue.length; i += 1) {
      if (queue[i].dist < queue[bestIndex].dist) bestIndex = i;
    }
    const current = queue.splice(bestIndex, 1)[0];
    if (!current || current.dist !== dist[current.id]) continue;
    if (current.id === endId) break;
    (adjacency[current.id] || []).forEach(next => {
      const nextId = parseInt(next.id, 10);
      if (!nextId) return;
      const weight = parseInt(next.distance, 10) || 1;
      const nextDist = current.dist + weight;
      if (dist[nextId] == null || nextDist < dist[nextId]) {
        dist[nextId] = nextDist;
        prev[nextId] = current.id;
        queue.push({ id: nextId, dist: nextDist });
      }
    });
  }
  if (dist[endId] == null) return null;
  const path = [];
  let cursor = endId;
  while (cursor != null) {
    path.push(cursor);
    if (cursor === startId) break;
    cursor = prev[cursor];
  }
  if (path[path.length - 1] !== startId) return null;
  path.reverse();
  return { path, distance: dist[endId] };
}

function computePathDistance(path, adjacency) {
  if (!Array.isArray(path) || path.length < 2) return 0;
  let total = 0;
  for (let i = 0; i < path.length - 1; i += 1) {
    const edge = (adjacency[path[i]] || []).find(item => parseInt(item.id, 10) === path[i + 1]);
    if (!edge) return null;
    total += parseInt(edge.distance, 10) || 1;
  }
  return total;
}

function getTradeBaronyById(id) {
  return (tradeBaronies || []).find(b => b.id === id) || null;
}

function formatTradeBaronyLabel(barony) {
  if (!barony) return '';
  return `${barony.name || `Baronnie ${barony.id}`} (#${barony.id})`;
}

function formatTradeZoneLabel(zoneId) {
  const zone = maritimeZoneMapState[zoneId];
  return zone ? `${zone.name || `Zone ${zone.id}`} (#${zone.id})` : `Zone ${zoneId}`;
}

function buildFullLandPath(link) {
  const stored = Array.isArray(link.path) ? link.path.slice() : [];
  return link.barony_id_1 === currentTradeBaronyId
    ? [link.barony_id_1, ...stored, link.barony_id_2]
    : [link.barony_id_2, ...stored.slice().reverse(), link.barony_id_1];
}

function buildFullSeaPath(link) {
  return link.barony_id_1 === currentTradeBaronyId ? link.path.slice() : link.path.slice().reverse();
}

function getTradeLinkDistance(link) {
  return link.type === 'land'
    ? (computePathDistance(buildFullLandPath(link), tradeAdjacency) || 0)
    : (computePathDistance(buildFullSeaPath(link), seaZoneAdjacency) || 0);
}

function buildTradeLinkSummary(link) {
  return (link.type === 'land'
    ? buildFullLandPath(link).map(id => formatTradeBaronyLabel(getTradeBaronyById(id)))
    : buildFullSeaPath(link).map(id => formatTradeZoneLabel(id))
  ).join(' -> ');
}

// Les couches se composent en source-over ; les extrémités gardent leur couleur de carte.
function drawTradePreview(ctx) {
  if (!tradePreviewState || !tradeMapCore) return;
  const endpoints = new Set(tradePreviewState.flatMap(path => [String(currentTradeBaronyId),String(path.partnerId)]));
  const colors = ['255, 180, 0', '133, 85, 220', '0, 175, 160'];
  ctx.save();
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = 0.75;
  tradePreviewState.forEach((path,index) => {
    ctx.fillStyle = path.type === 'naval' ? 'rgb(0, 128, 255)' : 'rgb('+colors[index % colors.length]+')';
    const pixels = path.type === 'land'
      ? path.landPath.filter(id => !endpoints.has(String(id))).flatMap(id => tradeMapCore.pixelData[id] || [])
      : path.seaPath.flatMap(id => maritimeZonePixelsState[id] || []);
    const painted = new Set();
    pixels.forEach(([x,y]) => {
      if (endpoints.has(String(tradeMapCore.pixelMap[y]?.[x]))) return;
      const key=x+','+y;
      if (painted.has(key)) return; painted.add(key);
      ctx.fillRect(x,y,1,1);
    });
  });
  ctx.restore();
}

async function initTradeMap() {
  if (tradeMapCore) return;
  const base = document.getElementById('tradeBaseMap');
  const canvas = document.getElementById('tradeCanvas');
  if (!base || !canvas) return;
  const baseLoaded = base.complete ? Promise.resolve() : new Promise((resolve, reject) => {
    base.addEventListener('load', resolve, { once: true });
    base.addEventListener('error', () => reject(new Error('La carte commerciale est indisponible.')), { once: true });
  });
  await baseLoaded;
  if (!base.naturalWidth) throw new Error('La carte commerciale est indisponible.');
  canvas.width = base.naturalWidth;
  canvas.height = base.naturalHeight;
  canvas.style.width = '100%';
  canvas.style.height = '100%';
  tradeMapCore = mapCore.init({
    canvas,
    enablePan: false,
    enableZoom: false,
    staticMap: true,
    onSelect: handleTradeMapSelect,
    drawOverlay: drawTradePreview,
    fetchData: async () => {
      const [pixels, connections, zoneConns, zoneBars, zonePixels] = await Promise.all([
        fetch('/api/barony_pixels').then(r => r.json()),
        fetch('/api/barony_connections').then(r => r.json()),
        fetch('/api/maritime_zone_connections').then(r => r.json()),
        fetch('/api/maritime_zone_baronies').then(r => r.json()),
        fetch('/api/maritime_zone_pixels').then(r => r.json())
      ]);
      tradeAdjacency = {};
      connections.forEach(c => {
        const dist = parseInt(c.distance, 10) || 1;
        if (!tradeAdjacency[c.barony_id_1]) tradeAdjacency[c.barony_id_1] = [];
        if (!tradeAdjacency[c.barony_id_2]) tradeAdjacency[c.barony_id_2] = [];
        tradeAdjacency[c.barony_id_1].push({ id: c.barony_id_2, distance: dist });
        tradeAdjacency[c.barony_id_2].push({ id: c.barony_id_1, distance: dist });
      });
      seaZoneAdjacency = {};
      zoneConns.forEach(c => {
        const dist = parseInt(c.distance, 10) || 1;
        if (!seaZoneAdjacency[c.zone_id_1]) seaZoneAdjacency[c.zone_id_1] = [];
        if (!seaZoneAdjacency[c.zone_id_2]) seaZoneAdjacency[c.zone_id_2] = [];
        seaZoneAdjacency[c.zone_id_1].push({ id: c.zone_id_2, distance: dist });
        seaZoneAdjacency[c.zone_id_2].push({ id: c.zone_id_1, distance: dist });
      });
      zoneBaronies = {};
      baronyZones = {};
      zoneBars.forEach(zb => {
        if (!zoneBaronies[zb.zone_id]) zoneBaronies[zb.zone_id] = [];
        zoneBaronies[zb.zone_id].push(zb.barony_id);
        if (!baronyZones[zb.barony_id]) baronyZones[zb.barony_id] = [];
        baronyZones[zb.barony_id].push(zb.zone_id);
      });
      maritimeZonePixelsState = zonePixels || {};
      return { mapWidth: base.naturalWidth, mapHeight: base.naturalHeight, pixelData: pixels };
    }
  });
  await tradeMapCore.ready;
  window.tradeMapCore = tradeMapCore;
  let hovered = null;
  canvas.addEventListener('pointermove', event => {
    const rect = canvas.getBoundingClientRect();
    const x = Math.floor((event.clientX-rect.left)*canvas.width/rect.width), y = Math.floor((event.clientY-rect.top)*canvas.height/rect.height);
    const id = tradeMapCore.pixelMap[y]?.[x];
    if (id === hovered) return; hovered = id;
    setTradePreview(tradeLinksState.filter(link => link.partner_id===Number(id)));
  });
  canvas.addEventListener('pointerleave', () => { hovered=null; setTradePreview(null); });
}

function setTradePreview(links = null) {
  const paths = (Array.isArray(links) ? links : links ? [links] : []).slice().sort((a,b) => a.type.localeCompare(b.type) || a.id-b.id);
  tradePreviewState = paths.length ? paths.map(link => ({
    type: link.type, partnerId: link.partner_id,
    landPath: link.type === 'land' ? buildFullLandPath(link) : [],
    seaPath: link.type === 'naval' ? buildFullSeaPath(link) : []
  })) : null;
  let caption = document.getElementById('tradePreviewCaption');
  if (!caption) {
    caption = document.createElement('p'); caption.id='tradePreviewCaption'; caption.className='trade-preview-caption';
    document.getElementById('tradeSection')?.after(caption);
  }
  caption.textContent = paths.length ? paths.map(link => (link.type==='land'?'Trajet terrestre : ':'Trajet maritime : ')+buildTradeLinkSummary(link)).join(' · ')
    : 'Survolez une destination ou une ligne pour voir son trajet.';
  if (!tradeMapCore) return;
  tradeMapCore.setSelectedBaronies([]);
  tradeMapCore.drawAll();
}

async function updateTradeMap(baronyId, links) {
  await initTradeMap();
  if (!tradeMapCore) return;
  const normalizedLinks = Array.isArray(links) ? links : [];
  const bg = [...mapCore.terrainColor, 100];
  const landColor = [128, 0, 128, 100];
  const seaColor = [0, 128, 255, 100];
  const currentColor = [255, 237, 0, 180];
  const colorMap = {};
  const patternMap = {};
  Object.keys(tradeMapCore.pixelData).forEach(id => { colorMap[id] = [...bg]; });
  if (baronyId) {
    const landSet = new Set(normalizedLinks.filter(link => link.type === 'land').map(link => link.partner_id));
    const seaSet = new Set(normalizedLinks.filter(link => link.type === 'naval').map(link => link.partner_id));
    landSet.forEach(id => { colorMap[String(id)] = [...landColor]; });
    seaSet.forEach(id => {
      if (landSet.has(id)) {
        delete colorMap[String(id)];
        patternMap[String(id)] = [landColor, seaColor];
      } else {
        colorMap[String(id)] = [...seaColor];
      }
    });
    colorMap[String(baronyId)] = [...currentColor];
  }
  tradeMapCore.setColorMap(colorMap);
  tradeMapCore.setCanonicalPatterns(patternMap);
}

function getAvailableMethods(targetId) {
  return tradeLinksState
    .filter(link => link.partner_id === targetId)
    .filter(link => (
      (link.type === 'land' && gameState.landTransactions < gameState.landTxMax) ||
      (link.type === 'naval' && gameState.navalTransactions < gameState.navalTxMax)
    ))
    .map(link => link.type);
}

function getBuildMethods(targetId) {
  const methods = [];
  const landPath = computeShortestTradePath(currentTradeBaronyId, targetId, tradeAdjacency);
  if (landPath && landPath.path && landPath.path.length >= 2) methods.push('land');
  const seaPossible = (baronyZones[currentTradeBaronyId] || []).some(startZone =>
    (baronyZones[targetId] || []).some(endZone => {
      const path = computeShortestTradePath(startZone, endZone, seaZoneAdjacency);
      return path && path.path && path.path.length;
    })
  );
  if (seaPossible) methods.push('naval');
  return methods;
}

function buildTradeRoutePath(selections) {
  return Array.isArray(selections) && selections.length ? selections.slice(0, -1) : [];
}

function isTradeRoutePathComplete(startId, endId, selections) {
  return !!(startId && endId && Array.isArray(selections) && selections.length && selections[selections.length - 1] === endId);
}

function isTradeLinePathComplete(startId, endId, selections) {
  if (!startId || !endId || !Array.isArray(selections) || !selections.length) return false;
  const startZones = new Set(baronyZones[startId] || []);
  const endZones = new Set(baronyZones[endId] || []);
  return startZones.has(selections[0]) && endZones.has(selections[selections.length - 1]);
}

function autoPopulateTradeRouteDialog() {
  const target = tradeRouteDialogData.target;
  if (!target) return;
  if (tradeRouteDialogData.method === 'land') {
    const computed = computeShortestTradePath(currentTradeBaronyId, target.id, tradeAdjacency);
    tradeRouteDialogData.landSelections = computed && computed.path ? computed.path.slice(1) : [];
    return;
  }
  const startZones = baronyZones[currentTradeBaronyId] || [];
  const endZones = baronyZones[target.id] || [];
  let bestPath = null;
  startZones.forEach(startZone => {
    endZones.forEach(endZone => {
      const computed = computeShortestTradePath(startZone, endZone, seaZoneAdjacency);
      if (!computed || !computed.path || !computed.path.length) return;
      if (!bestPath || computed.distance < bestPath.distance) bestPath = computed;
    });
  });
  tradeRouteDialogData.seaSelections = bestPath && bestPath.path ? bestPath.path.slice() : [];
}

function renderTradeRouteDialogSteps() {
  const steps = document.getElementById('tradeRoutePathSteps');
  if (!steps) return;
  steps.innerHTML = '';
  const target = tradeRouteDialogData.target;
  if (!target || !currentTradeBaronyId) return;
  if (tradeRouteDialogData.method === 'land') {
    const rendered = tradeRouteDialogData.landSelections.slice();
    if (!rendered.length || rendered[rendered.length - 1] !== target.id) rendered.push(null);
    const used = new Set([currentTradeBaronyId]);
    rendered.forEach((selected, index) => {
      const previousId = index === 0 ? currentTradeBaronyId : rendered[index - 1];
      if (!previousId) return;
      const select = document.createElement('select');
      select.dataset.index = String(index);
      select.innerHTML = '<option value=""></option>';
      (tradeAdjacency[previousId] || []).map(item => item.id).filter(id => !used.has(id)).forEach(id => {
        const option = document.createElement('option');
        option.value = String(id);
        option.textContent = formatTradeBaronyLabel(getTradeBaronyById(id));
        select.appendChild(option);
      });
      if (selected) select.value = String(selected);
      select.addEventListener('change', event => {
        const idx = parseInt(event.target.dataset.index, 10);
        const value = parseInt(event.target.value, 10);
        const nextSelections = tradeRouteDialogData.landSelections.slice(0, idx);
        if (value) nextSelections[idx] = value;
        tradeRouteDialogData.landSelections = nextSelections;
        renderTradeRouteDialogSteps();
        updateTradeRouteDialogHint();
      });
      steps.appendChild(select);
      if (selected) used.add(selected);
    });
    return;
  }
  const rendered = tradeRouteDialogData.seaSelections.slice();
  const startZones = new Set(baronyZones[currentTradeBaronyId] || []);
  const endZones = new Set(baronyZones[tradeRouteDialogData.target.id] || []);
  if (!(rendered.length && endZones.has(rendered[rendered.length - 1]))) rendered.push(null);
  const used = new Set();
  rendered.forEach((selected, index) => {
    const previousId = index === 0 ? null : rendered[index - 1];
    const select = document.createElement('select');
    select.dataset.index = String(index);
    select.innerHTML = '<option value=""></option>';
    const options = index === 0 ? [...startZones] : (seaZoneAdjacency[previousId] || []).map(item => item.id).filter(id => !used.has(id));
    options.forEach(id => {
      const option = document.createElement('option');
      option.value = String(id);
      option.textContent = formatTradeZoneLabel(id);
      select.appendChild(option);
    });
    if (selected) select.value = String(selected);
    select.addEventListener('change', event => {
      const idx = parseInt(event.target.dataset.index, 10);
      const value = parseInt(event.target.value, 10);
      const nextSelections = tradeRouteDialogData.seaSelections.slice(0, idx);
      if (value) nextSelections[idx] = value;
      tradeRouteDialogData.seaSelections = nextSelections;
      renderTradeRouteDialogSteps();
      updateTradeRouteDialogHint();
    });
    steps.appendChild(select);
    if (selected) used.add(selected);
  });
}

function updateTradeRouteDialogHint(message = '') {
  const hint = document.getElementById('tradeRouteHint');
  const saveBtn = document.getElementById('tradeRouteSave');
  if (!hint || !saveBtn) return;
  const target = tradeRouteDialogData.target;
  let text = message;
  let disabled = false;
  let cost = null, resource = '', journey = '';
  if (!target || !currentTradeBaronyId) {
    text = 'Aucune destination sélectionnée.';
    disabled = true;
  } else if (tradeRouteDialogData.method === 'land') {
    if (!isTradeRoutePathComplete(currentTradeBaronyId, target.id, tradeRouteDialogData.landSelections)) {
      text = text || 'Le chemin terrestre doit atteindre la baronnie cible.';
      disabled = true;
    } else {
      const path = [currentTradeBaronyId, ...buildTradeRoutePath(tradeRouteDialogData.landSelections), target.id];
      const steps = path.length - 1;
      cost = GameRules.tradeLinkCost('land', path.length).cost;
      resource = 'Pierres'; journey = `${steps} baronnie${steps > 1 ? 's' : ''} hors départ`;
    }
  } else if (!isTradeLinePathComplete(currentTradeBaronyId, target.id, tradeRouteDialogData.seaSelections)) {
    text = text || 'Le chemin maritime doit partir d’une zone locale et finir sur une zone de destination.';
    disabled = true;
  } else {
    const zones = tradeRouteDialogData.seaSelections.length;
    cost = GameRules.tradeLinkCost('naval', zones).cost; resource = 'Rhums'; journey = `${zones} zone${zones > 1 ? 's' : ''} maritime${zones > 1 ? 's' : ''}`;
  }
  if (cost !== null && !message) {
    const quote = tradeRouteDialogData.influenceQuote;
    if (!quote) { text = tradeRouteDialogData.quoteError || 'Calcul du coût en influence…'; disabled = true; }
    else {
      hint.innerHTML = `<div class="trade-cost-card"><div class="trade-cost-heading"><strong>Coût de création</strong><span>${escapeHtml(journey)}</span></div>
        <dl><div><dt>${resource}</dt><dd>${cost}</dd></div>${quote.map(item => `<div><dt>${escapeHtml(influenceLabel(item.name))}</dt><dd>${item.amount}</dd></div>`).join('')}</dl></div>`;
    }
  }
  if (text || disabled) hint.textContent = text;
  saveBtn.disabled = disabled;
}

function ensureTradeRouteDialog() {
  const dialog = document.getElementById('tradeRouteDialog');
  const methodSelect = document.getElementById('tradeRouteMethod');
  const cancelBtn = document.getElementById('tradeRouteCancel');
  const saveBtn = document.getElementById('tradeRouteSave');
  if (!dialog || dialog.dataset.ready) return;
  if (methodSelect) {
    methodSelect.addEventListener('change', () => {
      tradeRouteDialogData.method = methodSelect.value === 'naval' ? 'naval' : 'land';
      autoPopulateTradeRouteDialog();
      renderTradeRouteDialogSteps();
      updateTradeRouteDialogHint();
    });
  }
  if (cancelBtn) cancelBtn.addEventListener('click', () => dialog.close());
  if (saveBtn) {
    saveBtn.addEventListener('click', async () => {
      const target = tradeRouteDialogData.target;
      if (!target) return;
      const selectedSeigneurieId = currentSeigneurieId;
      const payload = { barony_id: target.id, type: tradeRouteDialogData.method };
      if (gameState.isAdmin) payload.seigneurie_id = selectedSeigneurieId;
      if (tradeRouteDialogData.method === 'land') {
        if (!isTradeRoutePathComplete(currentTradeBaronyId, target.id, tradeRouteDialogData.landSelections)) {
          updateTradeRouteDialogHint('Le chemin terrestre doit être complet.');
          return;
        }
        // Un trajet direct doit rester explicite, même si un détour est moins long en distance pondérée.
        payload.path = [currentTradeBaronyId, ...tradeRouteDialogData.landSelections];
      } else {
        if (!isTradeLinePathComplete(currentTradeBaronyId, target.id, tradeRouteDialogData.seaSelections)) {
          updateTradeRouteDialogHint('Le chemin maritime doit être complet.');
          return;
        }
        payload.path = tradeRouteDialogData.seaSelections.slice();
      }
      try {
        const res = await fetch('/api/users/me/trade_links/build', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
        if (!res.ok) {
          const err = await res.json().catch(() => ({}));
          alert(err.error || 'Construction impossible');
          return;
        }
        dialog.close();
        newRouteMode = false;
        eligibleTargets = {};
        await loadAndRender(selectedSeigneurieId);
      } catch {
        alert('Construction impossible');
      }
    });
  }
  dialog.dataset.ready = 'true';
}

function openTradeRouteDialog(target) {
  const dialog = document.getElementById('tradeRouteDialog');
  const targetText = document.getElementById('tradeRouteDialogTarget');
  const methodSelect = document.getElementById('tradeRouteMethod');
  if (!dialog || !target || !methodSelect) return;
  ensureTradeRouteDialog();
  tradeRouteDialogData.target = target;
  tradeRouteDialogData.influenceQuote = null;
  tradeRouteDialogData.quoteError = '';
  const existingTypes = new Set(tradeLinksState.filter(link => !link.neighbor && link.partner_id === target.id).map(link => link.type));
  tradeRouteDialogData.methods = getBuildMethods(target.id).filter(method => !existingTypes.has(method));
  if (!tradeRouteDialogData.methods.length) {
    alert('Aucun trajet valide vers cette baronnie.');
    return;
  }
  tradeRouteDialogData.method = tradeRouteDialogData.methods.includes('land') ? 'land' : tradeRouteDialogData.methods[0];
  tradeRouteDialogData.landSelections = [];
  tradeRouteDialogData.seaSelections = [];
  if (targetText) targetText.textContent = `Destination : ${formatTradeBaronyLabel(target)}${target.seigneur_name ? `, gérée par ${target.seigneur_name}` : ''}`;
  methodSelect.innerHTML = tradeRouteDialogData.methods.map(method => `<option value="${method}">${method === 'land' ? 'Route terrestre' : 'Ligne maritime'}</option>`).join('');
  methodSelect.value = tradeRouteDialogData.method;
  methodSelect.disabled = tradeRouteDialogData.methods.length <= 1;
  autoPopulateTradeRouteDialog();
  renderTradeRouteDialogSteps();
  updateTradeRouteDialogHint();
  dialog.showModal();
  const version = gestionLoadVersion;
  const query = new URLSearchParams({ barony_id: target.id });
  if (gameState.isAdmin) query.set('seigneurie_id', currentSeigneurieId);
  fetch(`/api/seigneurie/influence/link_influence?${query}`, { cache: 'no-store' }).then(async response => {
    if (!response.ok) throw new Error(await readApiError(response, 'Coût en influence indisponible.'));
    const quote = await response.json();
    if (!Array.isArray(quote.influence) || !quote.influence.length) throw new Error('Coût en influence indisponible.');
    if (version !== gestionLoadVersion || tradeRouteDialogData.target !== target || !dialog.open) return;
    tradeRouteDialogData.influenceQuote = quote.influence;
    updateTradeRouteDialogHint();
  }).catch(error => {
    if (version !== gestionLoadVersion || tradeRouteDialogData.target !== target || !dialog.open) return;
    tradeRouteDialogData.quoteError = error.message;
    updateTradeRouteDialogHint();
  });
}

async function startTradeRouteCreation() {
  const status = document.getElementById('tradeCreationStatus');
  const button = document.getElementById('newTradeRouteBtn');
  const version = gestionLoadVersion;
  if (button.disabled) return;
  if (!currentTradeBaronyId) {
    status.textContent = 'Aucune baronnie sélectionnée. Attendez le chargement du personnage ou sélectionnez-en un.';
    return;
  }
  button.disabled = true;
  status.textContent = 'Chargement des destinations…';
  try {
  await ensureTradeData();
  await initTradeMap();
  if (tradeMapCore) await tradeMapCore.ready;
  if (version !== gestionLoadVersion) return;
  eligibleTargets = {};
  tradeBaronies.forEach(b => {
    if (!b.seigneur_id || b.id === currentTradeBaronyId) return;
    const existingTypes = new Set(tradeLinksState.filter(link => !link.neighbor && link.partner_id === b.id).map(link => link.type));
    const methods = getBuildMethods(b.id).filter(method => !existingTypes.has(method));
    if (!methods.length) return;
    eligibleTargets[b.id] = { ...b, methods };
  });
  if (!Object.keys(eligibleTargets).length) {
    status.textContent = 'Aucune nouvelle destination accessible parmi les baronnies gérées par un seigneur. Vérifiez les connexions terrestres ou maritimes et les liaisons déjà construites.';
    return;
  }
  const dialog = document.getElementById('tradeDestinationDialog');
  const select = document.getElementById('tradeDestinationSelect');
  select.replaceChildren();
  Object.values(eligibleTargets).sort((a, b) => formatTradeBaronyLabel(a).localeCompare(formatTradeBaronyLabel(b), 'fr')).forEach(target => {
    const option = document.createElement('option');
    option.value = target.id;
    option.textContent = `${formatTradeBaronyLabel(target)}${target.seigneur_name ? ' — ' + target.seigneur_name : ''}`;
    select.append(option);
  });
  document.getElementById('tradeDestinationCancel').onclick = () => dialog.close();
  document.getElementById('tradeDestinationContinue').onclick = () => {
    if (version !== gestionLoadVersion) { dialog.close(); return; }
    const target = eligibleTargets[select.value];
    dialog.close();
    openTradeRouteDialog(target);
  };
  status.textContent = 'Choisissez une destination pour créer une route terrestre ou une ligne maritime.';
  dialog.showModal();
  } catch (error) {
    if (version === gestionLoadVersion) status.textContent = 'Impossible de charger les destinations commerciales. Réessayez après avoir vérifié votre connexion.';
    console.error('Chargement des destinations commerciales', error);
  } finally { button.disabled = false; }
}

async function handleTradeMapSelect(id) {
  if (!id) return;
  if (!newRouteMode) {
    const idNum = parseInt(id, 10);
    const methods = getAvailableMethods(idNum);
    if (!methods.length) {
      if (tradeMapCore && tradeMapCore.colorMap[id]) {
        tradeMapCore.colorMap[id][3] = 100;
        tradeMapCore.currentSelectedId = null;
        tradeMapCore.drawAll();
      }
      return;
    }
    await ensureTradeData();
    const bar = tradeBaronies.find(b => b.id === idNum);
    const result = await showTradeDialog(bar ? bar.seigneur_name : '', methods);
    if (result) {
      await sendTransaction(idNum, result.resources, result.reason, result.method);
      await loadAndRender(currentSeigneurieId);
      await renderTradeRoutes(currentTradeBaronyId);
    }
    tradeMapCore.drawAll();
    return;
  }
  if (!eligibleTargets[id]) return;
  const target = eligibleTargets[id];
  newRouteMode = false;
  eligibleTargets = {};
  await updateTradeMap(currentTradeBaronyId, tradeLinksState);
  openTradeRouteDialog(target);
}

function renderTradeLimits() {
  const table = document.getElementById('tradeLimitsTable');
  if (!table || !gameState) return;
  table.innerHTML =
    '<tr><th>Type</th><th>Effectuées</th><th title="Limite par mise à jour">Limite / MàJ</th></tr>' +
    `<tr><td>Terrestres</td><td>${gameState.landTransactions || 0}</td><td>${gameState.landTxMax || 0}</td></tr>` +
    `<tr><td>Maritimes</td><td>${gameState.navalTransactions || 0}</td><td>${gameState.navalTxMax || 0}</td></tr>`;
}

async function fetchEstablishedTradeLinks(baronyId) {
  const query = new URLSearchParams({ barony_id: baronyId });
  const responses = await Promise.all([
    fetch(`/api/trade_routes?${query}`, { cache: 'no-store' }),
    fetch(`/api/trade_lines?${query}`, { cache: 'no-store' })
  ]);
  if (responses.some(response => !response.ok)) throw new Error('Liaisons commerciales indisponibles.');
  const [land, naval] = await Promise.all(responses.map(response => response.json()));
  if (!Array.isArray(land) || !Array.isArray(naval)) throw new Error('Liaisons commerciales invalides.');
  const touchesBarony = link => Number(link.barony_id_1) === Number(baronyId) ||
    Number(link.barony_id_2) === Number(baronyId);
  return { land: land.filter(touchesBarony), naval: naval.filter(touchesBarony) };
}

async function renderTradeRoutes(baronyId) {
  const container = document.getElementById('tradeRoutes');
  if (!container) return;
  renderTradeLimits();
  container.textContent = '';
  if (!baronyId) {
    container.textContent = 'Aucune baronnie sélectionnée';
    await updateTradeMap(null, []);
    return;
  }
  currentTradeBaronyId = baronyId;
  try {
    await ensureTradeData();
    const { land: landRoutes, naval: seaRoutes } = await fetchEstablishedTradeLinks(baronyId);
    const landLinks = landRoutes.map(route => {
      const partnerId = route.barony_id_1 === baronyId ? route.barony_id_2 : route.barony_id_1;
      const partner = getTradeBaronyById(partnerId) || { id: partnerId };
      return { ...route, type: 'land', partner_id: partnerId, partner_name: partner.name || '', seigneur_name: partner.seigneur_name || '', path: Array.isArray(route.path) ? route.path : [] };
    });
    const seaLinks = seaRoutes.map(line => {
      const partnerId = line.barony_id_1 === baronyId ? line.barony_id_2 : line.barony_id_1;
      const partner = getTradeBaronyById(partnerId) || { id: partnerId };
      return { ...line, type: 'naval', partner_id: partnerId, partner_name: partner.name || '', seigneur_name: partner.seigneur_name || '', path: Array.isArray(line.path) ? line.path : [] };
    });
    await initTradeMap();
    const neighbors = (tradeAdjacency[baronyId] || []).filter(edge => !landLinks.some(link => link.partner_id === edge.id)).map(edge => {
      const partner = getTradeBaronyById(edge.id);
      return partner && partner.seigneur_id ? { id: -edge.id, type: 'land', neighbor: true, barony_id_1: baronyId, barony_id_2: edge.id, partner_id: edge.id, partner_name: partner.name, seigneur_name: partner.seigneur_name || '', path: [] } : null;
    }).filter(Boolean);
    const groups = [
      { id: 'neighbors', label: 'Voisins sans route commerciale', links: neighbors },
      { id: 'land', label: 'Routes terrestres', links: landLinks },
      { id: 'naval', label: 'Lignes maritimes', links: seaLinks }
    ].filter(group => group.links.length);
    groups.forEach(group => group.links.sort((a, b) => a.partner_id - b.partner_id));
    tradeLinksState = groups.flatMap(group => group.links);
    setTradePreview(null);
    await updateTradeMap(baronyId, tradeLinksState);
    if (!tradeLinksState.length) {
      container.textContent = 'Aucune route commerciale';
      return;
    }
    function renderLinkRow(link) {
      const limitReached = link.type === 'land'
        ? (gameState.landTransactions >= (gameState.landTxMax || 0))
        : (gameState.navalTransactions >= (gameState.navalTxMax || 0));
      const quotaReason = limitReached
        ? `Quota ${link.type === 'land' ? 'terrestre' : 'maritime'} atteint : ${link.type === 'land' ? gameState.landTransactions : gameState.navalTransactions}/${link.type === 'land' ? gameState.landTxMax : gameState.navalTxMax} échanges utilisés pour cette mise à jour. Le compteur sera réinitialisé à la prochaine mise à jour.`
        : '';
      const tradeButton = `<button class="trade-btn control-btn" data-id="${link.partner_id}" data-method="${link.type}"${limitReached ? ' disabled' : ''}>Commercer</button>`;
      return `<tr class="trade-link-row" data-link-id="${link.id}" data-link-type="${link.type}">
        <td>${link.partner_id}</td>
        <td>${escapeHtml(link.partner_name)}</td>
        <td>${escapeHtml(link.seigneur_name)}</td>
        <td>${getTradeLinkDistance(link)}</td>
        <td>${limitReached ? `<span class="tooltip trade-action-blocked" tabindex="0" aria-label="${escapeHtml(quotaReason)}">${tradeButton}<table class="tooltip-table"><tr><td>${escapeHtml(quotaReason)}</td></tr></table></span>` : tradeButton}</td>
      </tr>`;
    }
    const sections = groups.map(group => `<tbody class="trade-group-${group.id}">
      <tr class="trade-group-heading"><th scope="rowgroup" colspan="5">${group.label}</th></tr>
      ${group.links.map(renderLinkRow).join('')}
    </tbody>`).join('');
    container.innerHTML = `<table class="admin-table"><thead><tr><th scope="col">#</th><th scope="col">Baronnie</th><th scope="col">Propriétaire</th><th scope="col">Distance</th><th scope="col">Action</th></tr></thead>${sections}</table>`;
    container.querySelectorAll('.trade-link-row').forEach(row => {
      row.addEventListener('mouseenter', () => {
        const link = tradeLinksState.find(item => item.id === parseInt(row.dataset.linkId, 10) && item.type === row.dataset.linkType);
        setTradePreview(link || null);
      });
      row.addEventListener('mouseleave', () => setTradePreview(null));
      row.tabIndex = 0;
      row.addEventListener('focus', () => row.dispatchEvent(new Event('mouseenter')));
      row.addEventListener('blur', () => setTradePreview(null));
    });
    container.querySelectorAll('.trade-btn').forEach(btn => {
      if (!btn.disabled) btn.addEventListener('click', () => openTradeDialog(btn.dataset.id, btn.dataset.method));
    });
  } catch {
    container.textContent = 'Erreur de chargement';
    await updateTradeMap(baronyId, []);
  }
}

async function openTradeDialog(baronyId, forcedMethod = null) {
  await ensureTradeData();
  const idNum = parseInt(baronyId, 10);
  const methods = forcedMethod ? [forcedMethod] : getAvailableMethods(idNum);
  const bar = tradeBaronies.find(b => b.id === idNum);
  const name = bar ? bar.seigneur_name : '';
  const result = await showTradeDialog(name, methods);
  if (!result) return;
  await sendTransaction(idNum, result.resources, result.reason, result.method);
}

function showTradeDialog(seigneurName, methods) {
  return new Promise(resolve => {
    const dialog = document.getElementById('tradeDialog');
    const header = document.getElementById('tradeHeader');
    const list = document.getElementById('tradeList');
    const addBtn = document.getElementById('tradeAddRow');
    const cancelBtn = document.getElementById('tradeCancel');
    const sendBtn = document.getElementById('tradeSend');
    const reasonInput = document.getElementById('tradeReason');
    header.textContent = `Envoyer des ressources à ${seigneurName} par la `;
    const methodSel = document.createElement('select');
    methods.forEach(m => {
      const op = document.createElement('option');
      op.value = m;
      op.textContent = m === 'land' ? 'Terre' : 'Mer';
      methodSel.appendChild(op);
    });
    methodSel.disabled = methods.length <= 1;
    header.appendChild(methodSel);
    list.innerHTML = '';
    if (reasonInput) reasonInput.value = '';
    function addRow() {
      const row = document.createElement('div');
      const sel = document.createElement('select');
      const blank = document.createElement('option');
      blank.value = '';
      sel.appendChild(blank);
      resourceSelect.filter(o => o.id !== 'domiciliations' || gameState.s.type === 'mercenaire').forEach(o => {
        const op = document.createElement('option');
        op.value = o.id;
        op.textContent = o.name;
        sel.appendChild(op);
      });
      const qty = document.createElement('input');
      qty.type = 'number';
      qty.min = '0';
      sel.addEventListener('change', () => {
        const max = gameState.inv[sel.value] || 0;
        qty.max = String(max);
        if (parseInt(qty.value, 10) > max) qty.value = max;
      });
      row.appendChild(sel);
      row.appendChild(qty);
      list.appendChild(row);
      sel.dispatchEvent(new Event('change'));
    }
    addRow();
    addBtn.onclick = () => addRow();
    cancelBtn.onclick = () => { dialog.close(); resolve(null); };
    sendBtn.onclick = () => {
      const res = {};
      let valid = true;
      list.querySelectorAll('div').forEach(r => {
        const sel = r.querySelector('select');
        const inp = r.querySelector('input');
        const key = sel.value;
        const val = parseInt(inp.value, 10) || 0;
        if (key && val > 0) {
          const total = (res[key] || 0) + val;
          if (total > (gameState.inv[key] || 0)) valid = false;
          else res[key] = total;
        }
      });
      if (!valid || !Object.keys(res).length) {
        alert('Quantités invalides');
        return;
      }
      const reason = reasonInput ? reasonInput.value.trim() : '';
      const method = methodSel.value;
      dialog.close();
      resolve({ resources: res, reason, method });
    };
    dialog.showModal();
  });
}

async function sendTransaction(baronyId, resources, reason, method) {
  try {
    const payload = { target_barony_id: baronyId, resources, type: method, reason };
    if (currentSeigneurieId) payload.seigneurie_id = currentSeigneurieId;
    const res = await fetch('/api/send_transaction', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    if (res.ok) {
      await loadAndRender(currentSeigneurieId);
    } else {
      const err = await res.json().catch(() => ({}));
      alert(err.error || 'Transaction impossible');
    }
  } catch {
    alert('Transaction impossible');
  }
}

async function renderPendingTransactions() {
  const tables = document.querySelectorAll('#pendingTxTable, #commerceTxTable');
  if (!tables.length) return;
  const playerId = currentSeigneurieId;
  const header = '<thead><tr><th>Ressources</th><th>Origine</th><th>Mise à jour</th><th>Date</th><th>Raison</th><th>Statut</th></tr></thead>';
  try {
    const url = currentSeigneurieId
      ? `/api/trade_transactions?seigneurie_id=${currentSeigneurieId}`
      : '/api/trade_transactions';
    const res = await fetch(url);
    if (!res.ok) throw new Error('Transactions indisponibles');
    const txs = await res.json();
    if (currentSeigneurieId !== playerId) return;
    const rows = [];
    txs.forEach(tx => {
      const resSummary = Object.entries(tx.resources || {}).map(([k, v]) => `${escapeHtml(v)} ${escapeHtml(resourceLabels[k] || k)}`).join(', ');
      const origin = `${escapeHtml(tx.origin_name)} (${escapeHtml(tx.origin_barony_name)})`;
      const updateLabel = escapeHtml(tx.origin_update_label);
      const date = `<span class="timeago" datetime="${escapeHtml(tx.received_at || tx.created_at)}"></span>`;
      const status = tx.received ? 'Reçu' : 'À venir';
      rows.push(`<tr><td>${resSummary}</td><td>${origin}</td><td>${updateLabel}</td><td>${date}</td><td>${escapeHtml(tx.reason)}</td><td>${status}</td></tr>`);
    });
    for (const table of tables) {
      table.innerHTML = `${header}<tbody>${rows.join('') || '<tr><td colspan="6" class="table-empty-state">Aucun envoi à venir ou reçu cette période.</td></tr>'}</tbody>`;
      renderTransactionDates(table);
    }
  } catch (error) {
    console.error('Erreur de chargement des transactions commerciales', error);
    if (currentSeigneurieId !== playerId) return;
    for (const table of tables) {
      table.innerHTML = `${header}<tbody><tr><td colspan="6" class="table-empty-state prod-negative">Impossible de charger les transactions. Rechargez la page.</td></tr></tbody>`;
    }
  }
}

function initTradeHistory() {
  const dialog = document.getElementById('tradeHistoryDialog');
  const table = document.getElementById('tradeHistoryTable');
  const status = document.getElementById('tradeHistoryStatus');
  const more = document.getElementById('tradeHistoryMore');
  if (!dialog || !table || !status || !more) return;
  let rows = [], generation = 0, loading = false, context = null;
  const dateCell = value => {
    if (!value) return '—';
    const utc = GameRules.utcTimestamp(value);
    const date = new Date(utc);
    const title = Number.isNaN(date.getTime()) ? '' : date.toLocaleString('fr-CA', { dateStyle: 'medium', timeStyle: 'short' });
    return `<time class="timeago" datetime="${escapeHtml(utc)}" title="${escapeHtml(title)}"></time>`;
  };
  function render() {
    const headings = ['Sens', 'Joueur', 'Ressources', 'Raison', 'Date d’envoi', 'Date de réception ou de refus', 'Statut'];
    table.innerHTML = `<thead><tr>${headings.map(label => `<th>${label}</th>`).join('')}</tr></thead><tbody>${rows.map(tx => {
      const outgoing = tx.direction === 'outgoing';
      const name = outgoing ? tx.dest_name : tx.origin_name;
      const barony = outgoing ? tx.dest_barony_name : tx.origin_barony_name;
      const resources = Object.entries(tx.resources || {}).map(([key, value]) => `${escapeHtml(value)} ${escapeHtml(resourceLabels[key] || key)}`).join(', ');
      const state = tx.state === 'Approuvée' ? (tx.received ? 'Réception effectuée' : 'Acceptée — en attente de réception')
        : tx.state === 'Refusée' ? (tx.returned ? 'Refusée — ressources retournées' : 'Refusée — ressources à récupérer') : 'En attente de réception';
      const direction = `<span class="trade-history-direction ${outgoing ? 'outgoing' : 'incoming'}" role="img" aria-label="${outgoing ? 'Envoi' : 'Réception'}" title="${outgoing ? 'Envoi' : 'Réception'}"><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="${outgoing ? 'M4 12h16M13 5l7 7-7 7' : 'M20 12H4M11 5l-7 7 7 7'}"/></svg></span>`;
      const cells = [direction, `${escapeHtml(name || 'Joueur indisponible')}${barony ? `<small>${escapeHtml(barony)}</small>` : ''}`,
        resources || '—', escapeHtml(tx.reason || '—'), dateCell(tx.created_at), dateCell(tx.received_at || (tx.state === 'Refusée' ? tx.decision_time : null)), escapeHtml(state)];
      return `<tr data-id="${tx.id}">${cells.map((value, index) => `<td data-label="${headings[index]}">${value}</td>`).join('')}</tr>`;
    }).join('')}</tbody>`;
    table.hidden = !rows.length;
    renderTransactionDates(table);
  }
  async function load() {
    if (loading || !dialog.open) return;
    loading = true; const token = generation;
    more.disabled = true; status.textContent = 'Chargement de l’historique…';
    const query = new URLSearchParams({ limit: '50' });
    if (context) query.set('seigneurie_id', context);
    if (rows.length) query.set('before', rows[rows.length - 1].id);
    try {
      const response = await fetch(`/api/trade_transactions/history?${query}`, { cache: 'no-store' });
      const data = await response.json();
      if (token !== generation || !dialog.open) return;
      if (!response.ok) throw new Error(data.error || 'Impossible de charger l’historique.');
      rows.push(...data.transactions); render();
      status.textContent = rows.length ? '' : 'Aucune transaction pour le moment.';
      more.hidden = !data.has_more; more.textContent = 'Voir les transactions précédentes';
    } catch (error) {
      if (token === generation && dialog.open) {
        status.textContent = error.message || 'Impossible de charger l’historique.';
        more.hidden = false; more.textContent = 'Réessayer';
      }
    } finally { if (token === generation) { loading = false; more.disabled = false; } }
  }
  document.getElementById('tradeHistoryBtn')?.addEventListener('click', () => {
    generation++; rows = []; loading = false;
    context = currentUser?.is_admin && currentUser.act_as_admin !== false ? currentSeigneurieId : null;
    render(); more.hidden = true; dialog.showModal(); load();
  });
  document.getElementById('tradeHistoryClose')?.addEventListener('click', () => dialog.close());
  more.addEventListener('click', load);
  dialog.addEventListener('close', () => { generation++; loading = false; rows = []; table.innerHTML = ''; });
  document.addEventListener('gestion:player-context', () => { if (dialog.open) dialog.close(); });
}

async function openTransactionPopup(id) {
  try {
    const context = currentUser?.is_admin && currentUser.act_as_admin !== false && currentSeigneurieId
      ? `?seigneurie_id=${encodeURIComponent(currentSeigneurieId)}` : '';
    const res = await fetch(`/api/trade_transactions/${id}${context}`);
    if (!res.ok) throw new Error('Erreur');
    const tx = await res.json();
    const dialog = document.getElementById('txDialog');
    const content = document.getElementById('txContent');
    const buttons = document.getElementById('txButtons');
    const closeBtn = document.getElementById('txClose');
    const items = Object.entries(tx.resources || {}).map(([k, v]) => `<li>${escapeHtml(v)} ${escapeHtml(resourceLabels[k] || k)}</li>`).join('');
    const typeLabel = tx.type === 'naval' ? 'cargaison' : 'caravane';
    const originUpdate = { year: Number(tx.origin_update_year), number: Number(tx.origin_update_number) };
    closeBtn.style.display = 'none';

    if (tx.state === 'Refusée' && Number(tx.origin_id) === Number(currentSeigneurieId)) {
      let claim = { returned: tx.resources, lost: {} };
      if (!tx.returned) {
        try {
          const cRes = await fetch(`/api/trade_transactions/${id}/claim${context}`, { method: 'POST' });
          if (cRes.ok) {
            claim = await cRes.json();
            await loadAndRender(currentSeigneurieId);
          }
        } catch {}
      }
      const retItems = Object.entries(claim.returned || {}).map(([k, v]) => `<li>${escapeHtml(v)} ${escapeHtml(resourceLabels[k] || k)}</li>`).join('');
      let lossHtml = '';
      if (claim.lost && Object.keys(claim.lost).length) {
        const lossItems = Object.entries(claim.lost).map(([k, v]) => `<li>${escapeHtml(v)} ${escapeHtml(resourceLabels[k] || k)}</li>`).join('');
        lossHtml = `<p>Pertes :</p><ul>${lossItems}</ul>`;
      }
      content.innerHTML = `
        <p>Votre ${typeLabel} a destination de ${escapeHtml(tx.dest_name)} a ete refusee.</p>
        <p>Les ressources suivantes vous ont ete retournees :</p>
        <ul>${retItems}</ul>
        ${lossHtml}`;
      buttons.style.display = '';
      closeBtn.style.display = '';
      closeBtn.onclick = () => dialog.close();
    } else {
      const arrival = tx.received ? 'Les ressources ont été reçues.' :
        `Les ressources seront livrées à partir de ${tx.origin_update_label || formatUpdateStatusLabel(originUpdate)}.`;
      content.innerHTML = `
        <p>${escapeHtml(tx.origin_name)} (${escapeHtml(tx.origin_barony_name)}) vous a envoyé une ${typeLabel}.</p>
        <p><strong>Mise à jour d’envoi</strong> ${escapeHtml(tx.origin_update_label || formatUpdateStatusLabel(originUpdate))}</p>
        <p><strong>Raison</strong> ${escapeHtml(tx.reason || 'Aucune raison')}</p>
        <ul>${items}</ul>
        <p>${escapeHtml(arrival)}</p>`;
      buttons.style.display = '';
      closeBtn.style.display = '';
      closeBtn.onclick = () => dialog.close();
    }
    dialog.showModal();
    renderTransactionDates(dialog);
  } catch {}
}

async function setupAdminSelector(selectedId){
  const isAdmin = currentUser && currentUser.is_admin && currentUser.act_as_admin !== false;
  if(!isAdmin) return;
  const container = document.getElementById('adminSeigneurieSelect');
  if(!container) return;
  container.innerHTML = '';
  container.style.display = 'block';
  const select = document.createElement('select');
  const placeholder = document.createElement('option');
  placeholder.value = '';
  placeholder.textContent = 'Sélectionner une seigneurie';
  select.appendChild(placeholder);
  try{
    const [seigneursRes, seigneuriesRes] = await Promise.all([
      fetch('/api/seigneurs'),
      fetch('/api/seigneuries')
    ]);
    const seigneurs = seigneursRes.ok ? await seigneursRes.json() : [];
    const seigneuries = seigneuriesRes.ok ? await seigneuriesRes.json() : [];
    seigneuries.forEach(s => {
      const seigneur = seigneurs.find(p => p.id === s.seigneur_id);
      if(!seigneur) return;
      const opt = document.createElement('option');
      opt.value = s.id;
      opt.textContent = `${seigneur.name} - ${s.baronnie_id}`;
      select.appendChild(opt);
    });
    if(selectedId) select.value = selectedId;
  } catch{}
  select.addEventListener('change', () => {
    const id = select.value || null;
    const params = new URLSearchParams(location.search);
    if(id) params.set('seigneurie_id', id); else params.delete('seigneurie_id');
    history.replaceState(null, '', `gestion.html${params.toString()?`?${params.toString()}`:''}`);
    loadAndRender(id);
  });
  container.appendChild(select);
}

function getGestionTooltipPosition(anchor, size, viewport) {
  const margin = 12;
  const gap = 6;
  const topBoundary = Math.max(0, viewport.top || 0);
  const width = Math.min(size.width, Math.max(0, viewport.width - margin * 2));
  const below = Math.max(0, viewport.height - anchor.bottom - margin - gap);
  const above = Math.max(0, anchor.top - topBoundary - margin - gap);
  const placeBelow = size.height <= below || below >= above;
  const height = Math.min(size.height, placeBelow ? below : above);
  return {
    left: Math.max(margin, Math.min(anchor.left + anchor.width / 2 - width / 2, viewport.width - margin - width)),
    top: placeBelow ? anchor.bottom + gap : anchor.top - gap - height,
    width,
    height
  };
}

function initGestionTooltips() {
  const popup = document.createElement('div');
  popup.id = 'gestionTooltip';
  popup.className = 'gestion-tooltip';
  popup.setAttribute('role', 'tooltip');
  popup.tabIndex = -1;
  popup.hidden = true;
  const usesPopover = typeof popup.showPopover === 'function';
  if (usesPopover) popup.setAttribute('popover', 'manual');
  document.body.appendChild(popup);
  let active = null;
  let hideTimer;

  function hide() {
    clearTimeout(hideTimer);
    if (active) active.removeAttribute('aria-describedby');
    active = null;
    if (usesPopover && popup.matches(':popover-open')) popup.hidePopover();
    popup.hidden = true;
  }
  function scheduleHide() {
    clearTimeout(hideTimer);
    hideTimer = setTimeout(hide, 150);
  }
  function positionPopup() {
    if (!active) return;
    const anchor = active.getBoundingClientRect();
    const topBoundary = Math.max(0,
      document.querySelector('.app-header')?.getBoundingClientRect().bottom || 0,
      document.querySelector('.tab-buttons')?.getBoundingClientRect().bottom || 0);
    if (!active.isConnected || anchor.bottom <= topBoundary || anchor.top >= window.innerHeight) { hide(); return; }
    popup.style.maxHeight = '360px';
    const position = getGestionTooltipPosition(anchor, popup.getBoundingClientRect(), {
      width: window.innerWidth, height: window.innerHeight, top: topBoundary
    });
    popup.style.left = `${position.left}px`;
    popup.style.top = `${position.top}px`;
    popup.style.width = `${position.width}px`;
    popup.style.maxHeight = `${position.height}px`;
  }
  function show(trigger) {
    clearTimeout(hideTimer);
    if (active === trigger && !popup.hidden) return;
    const source = trigger.querySelector('.tooltip-table');
    if (!source) return;
    hide();
    active = trigger;
    const table = source.cloneNode(true);
    table.className = 'gestion-tooltip-table';
    popup.replaceChildren(table);
    trigger.setAttribute('aria-describedby', popup.id);
    popup.style.maxHeight = '360px';
    popup.style.width = '';
    popup.hidden = false;
    if (usesPopover) popup.showPopover();
    positionPopup();
    popup.scrollTop = 0;
  }
  document.addEventListener('pointerover', event => {
    if (popup.contains(event.target)) { clearTimeout(hideTimer); return; }
    const trigger = event.target.closest('.tooltip');
    if (trigger) show(trigger);
  });
  document.addEventListener('pointerout', event => {
    if (active && (active.contains(event.target) || popup.contains(event.target))) {
      if (event.relatedTarget && (active.contains(event.relatedTarget) || popup.contains(event.relatedTarget))) return;
      scheduleHide();
    }
  });
  document.addEventListener('focusin', event => {
    if (popup.contains(event.target)) { clearTimeout(hideTimer); return; }
    const trigger = event.target.closest('.tooltip');
    if (trigger) show(trigger); else hide();
  });
  document.addEventListener('focusout', event => {
    if (active && (active.contains(event.target) || popup.contains(event.target))) scheduleHide();
  });
  document.addEventListener('click', event => {
    const trigger = event.target.closest('.tooltip');
    if (trigger) {
      if (trigger.closest('summary')) event.preventDefault();
      show(trigger);
    } else if (!popup.contains(event.target)) hide();
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && active) {
      const trigger = active;
      const restoreFocus = popup.contains(document.activeElement);
      if (restoreFocus) trigger.focus();
      hide();
    } else if (event.target.closest('.tooltip') && ['Enter', ' ', 'ArrowDown'].includes(event.key)) {
      event.preventDefault();
      show(event.target.closest('.tooltip'));
      popup.focus();
    }
  });
  // Follow scrolling anchors, but never keep a popup from a previous render or tab.
  document.addEventListener('scroll', event => {
    if (event.target !== popup && !popup.contains(event.target)) positionPopup();
  }, true);
  document.addEventListener('gestion:refresh', hide);
  window.addEventListener('resize', hide);
}

function formatEffectNumber(value) {
  return Number(value).toLocaleString('fr-CA', { maximumFractionDigits: 3 });
}

function renderModifiedValue(value, base, modifiers) {
  if (!modifiers.length) return escapeHtml(value);
  const rows = [{ label: 'Base', value: base }, ...modifiers].map(({ label, value }) =>
    `<tr><td>${escapeHtml(formatDetailLabel(label))}</td><td>${escapeHtml(value)}</td></tr>`).join('');
  return `<span class="tooltip" tabindex="0">${escapeHtml(value)}<table class="tooltip-table">${rows}</table></span>`;
}

function renderConstructionMaximum(property, barony, maximum, populationLimit, effects) {
  if (!Number.isFinite(maximum)) return '';
  const key = property.max;
  if (!['field_limit', 'fishing_limit', 'high_sea_boat_limit'].includes(key) ||
      barony[key] == null || maximum === Math.min(Number(barony[key]), populationLimit)) return maximum;
  const base = GameRules.baronyLimit(barony, key, 0);
  let percent = 0;
  let previous = base;
  const modifiers = effects.details.filter(detail => detail.amount).map(detail => {
    percent += detail.amount;
    const next = GameRules.baronyLimit(barony, key, percent);
    const delta = next - previous;
    previous = next;
    return { label: detail.label, value: `+${formatEffectNumber(delta)} (+${formatEffectNumber(detail.amount)} % de la base)` };
  });
  if (maximum < previous) modifiers.push({ label: 'Limite de population', value: formatEffectNumber(populationLimit) });
  return renderModifiedValue(formatEffectNumber(maximum), formatEffectNumber(base), modifiers);
}

function buildTooltipValue(val, details, suffix = '') {
  if (!details || !details.length) return val;
  const rows = details
    .map(d => `<tr><td>${formatDetailLabel(d.label)}</td><td>${spanAmount(d.amount, suffix)}</td></tr>`).join('');
  return `<div class="tooltip">${val}<table class="tooltip-table">${rows}</table></div>`;
}

function renderDomiciliationMetrics() {
  const q = gameState.domiciliation;
  if (!q) return '';
  const details = [{ label: 'Base', amount: q.base }, ...(q.bonusDetails || [])];
  const tooltipRows = details.map(detail => `<tr><td>${escapeHtml(detail.label)}</td><td>${spanAmount(detail.amount)}</td></tr>`).join('');
  return `<dl class="update-domiciliations">
    <div><dt>Cartes de domiciliation</dt><dd>${gameState.isAdmin ? `<input id="domiciliationStock" aria-label="Cartes de domiciliation" type="number" min="0" step="1" value="${q.cards}" required>` : `<span data-domiciliation="stock">${q.cards}</span>`}</dd></div>
    <div><dt>${q.automatic ? 'Habitants par carte' : 'Miliciens par carte'}</dt><dd><span class="tooltip" tabindex="0" aria-label="Détail du rendement par carte">${q.perCard}<table class="tooltip-table">${tooltipRows}</table></span></dd></div>
    <div><dt>Gain de population</dt><dd><span class="tooltip" tabindex="0" aria-label="Détail du gain de population">+${q.automatic ? q.populationGain : 0}<table class="tooltip-table"><tr><td>${q.automatic ? `${q.cards} cartes × ${q.perCard} habitants. Les nouveaux habitants consomment des vivres dès leur arrivée.` : 'Recrutement volontaire dans l’onglet Ost. Les cartes sont conservées à la mise à jour.'}</td></tr></table></span></dd></div>
  </dl><p class="domiciliation-status" role="status" hidden></p>`;
}

function renderHappinessSoldiers(ost) {
  if (!ost) return;
  ost.querySelector('#happinessSoldiers')?.remove();
  if (gameState.s.type !== 'seigneur') return;
  const reserve = Number(gameState.inv.soldats_idh_en_reserve) || 0;
  const militia = Number(gameState.s.miliciens) || 0;
  if (!reserve && !militia) return;
  const section = document.createElement('section');
  section.id = 'happinessSoldiers';
  section.className = 'domiciliation-recruitment';
  section.innerHTML = `<p>Miliciens : <strong>${militia}</strong></p>${reserve ? `<h2>Soldats gratuits</h2><p>${reserve} soldats à placer.</p>
    <form><label>Soldats à placer <input name="quantity" type="number" min="1" max="${reserve}" step="1" value="1" required></label>
    <button type="submit" class="control-btn">Placer les soldats</button><p class="prod-negative" role="alert"></p></form>` : ''}`;
  ost.appendChild(section);
  section.querySelector('form')?.addEventListener('submit', async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector('button');
    if (button.disabled) return;
    button.disabled = true;
    const context = currentSeigneurieId;
    const loadVersion = gestionLoadVersion;
    const body = { quantity: form.elements.quantity.valueAsNumber };
    if (gameState.isAdmin && context) body.seigneurie_id = context;
    try {
      const response = await fetch('/api/seigneurie/soldats_idh', { method: 'POST',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Impossible de placer les soldats.');
      if (gestionLoadVersion === loadVersion) await loadAndRender(context);
    } catch (error) {
      if (form.isConnected) form.querySelector('[role="alert"]').textContent = error.message;
    } finally {
      if (form.isConnected) button.disabled = false;
    }
  });
}

function renderDomiciliationRecruitment() {
  const ost = document.getElementById('tab-ost');
  if (!ost) return;
  ost.querySelector('.domiciliation-recruitment')?.remove();
  const q = gameState.domiciliation;
  if (!q || q.automatic) return;
  const section = document.createElement('section');
  section.className = 'domiciliation-recruitment';
  section.innerHTML = `<h2>Recrutement de miliciens</h2><p>Miliciens recrutés : ${q.miliciens || 0}. Une carte permet de recruter ${q.perCard} miliciens.</p>
    <form id="domiciliationConvert"><label>Cartes à convertir <input name="amount" type="number" min="1" max="${q.cards}" step="1" value="1" required></label><button type="submit" class="control-btn" ${q.cards ? '' : 'disabled'}>Recruter des miliciens</button></form><p class="domiciliation-status" role="status" hidden></p>`;
  ost.appendChild(section);
  initDomiciliationControls(section);
}

function initDomiciliationControls(container) {
  const q = gameState.domiciliation;
  if (!q) return;
  const version = gestionLoadVersion, context = currentSeigneurieId;
  const save = async (input, method, suffix, button) => {
    if (!input.reportValidity()) return;
    const amount = Number(input.value);
    if (method === 'PUT' && amount === q.cards) return;
    input.disabled = true;
    if (button) button.disabled = true;
    const status = container.querySelector('.domiciliation-status');
    status.hidden = true;
    try {
      const body = { amount, expected: q.cards };
      if (gameState.isAdmin && context) body.seigneurie_id = context;
      if (method !== 'PUT') body.expected_update = { year: Number(gameState.s.update_year), number: Number(gameState.s.update_number) };
      const response = await fetch('/api/seigneurie/domiciliations' + suffix, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Opération impossible.');
      if (version === gestionLoadVersion) await loadAndRender(context);
    } catch (error) {
      if (version === gestionLoadVersion && status.isConnected) { status.textContent = error.message; status.hidden = false; }
    } finally {
      if (input.isConnected) input.disabled = false;
      if (button?.isConnected) button.disabled = !q.cards;
    }
  };
  container.querySelector('#domiciliationStock')?.addEventListener('change', event => save(event.currentTarget, 'PUT', ''));
  container.querySelector('#domiciliationConvert')?.addEventListener('submit', event => {
    event.preventDefault();
    const form = event.currentTarget;
    if (form.reportValidity()) save(form.elements.amount, 'POST', '/convert', form.querySelector('button'));
  });
}
