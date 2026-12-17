// Exécuté uniquement dans le serveur temporaire de gestionServer.test.js.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

module.exports = async function validate(port, player, administrator) {
  const url = 'http://127.0.0.1:' + port;
  const output = path.resolve(process.env.UI_SCREENSHOT_DIR || 'output/ost');
  fs.mkdirSync(output, { recursive: true });
  const browser = await chromium.launch({ executablePath: process.env.UI_BROWSER_PATH, headless: true });
  try {
    for (const admin of [false, true]) for (const width of [1440, 390]) {
      const page = await browser.newPage({ viewport: { width, height: 940 }, hasTouch: width === 390 });
      const errors = [];
      page.on('pageerror', err => errors.push(err.message));
      page.setDefaultTimeout(6000);
      const [name, value] = (admin ? administrator : player).split('=');
      await page.context().addCookies([{ name, value, url }]);
      await page.route('https://**', route => route.abort());
      const shot = name => page.screenshot({ path: path.join(output, `${admin ? 'admin' : 'joueur'}-${width}-${name}.png`) });
      await page.goto(url + '/gestion.html' + (admin ? '?seigneurie_id=1' : ''));
      await page.locator('#recruitment').waitFor({ state: 'attached' });
      await page.locator('[data-tab=ost]').click();
      const form = page.locator('#recruitment');
      await form.locator('input').fill('999');
      assert.ok(await form.locator('[type=submit]').isDisabled());
      await form.locator('[type=button]').click();
      assert.ok(await form.locator('[type=submit]').isEnabled());
      await form.locator('input').fill('1');
      await form.scrollIntoViewIfNeeded();
      await shot('ost');
      const response = page.waitForResponse(r => r.url().endsWith('/api/seigneurie/recruit'));
      await form.locator('[type=submit]').click();
      assert.equal((await response).status(), 200);
      if (admin && width === 390) {
        await form.getByText(/Il manque .*armureries/).waitFor();
        assert.ok(await form.locator('[type=submit]').isDisabled());
      } else await page.locator('#recruitment [type=submit]:enabled').waitFor();
      await page.locator('[data-tab=infraMili]').click();
      const table = page.locator('#militaryInfraTable');
      await table.locator('[data-action=repair]:enabled').waitFor();
      assert.equal(await table.locator('[data-action=transform]:enabled').count(), 1);
      const damaged = table.locator('tr').filter({ hasText: 'Tour (brisé)' });
      assert.match(await damaged.locator('td.multi-col:last-child').innerText(), /Réparer[\s\S]*Or : 2/);
      assert.equal(await damaged.locator('[data-action=build]').count(), 0);
      assert.equal(await table.locator('.infra-break-btn').count(), admin ? 1 : 0);
      await table.locator('[data-action=repair]').scrollIntoViewIfNeeded();
      await shot('fortifications');
      if (admin && width === 390) {
        for (const action of ['transform', 'repair']) {
          const result = page.waitForResponse(r => r.url().endsWith('/api/infrastructure'));
          await table.locator('[data-action=' + action + ']').click();
          assert.equal((await result).status(), 200);
          await table.locator('[data-action=' + action + ']:enabled').waitFor({ state: 'detached' });
        }
        await page.reload();
        await page.locator('[data-tab=infraMili]').click();
        for (const [label, expected] of [['Château', '0'], ['Château-Fort', '1'], ['Tour', '1']]) {
          const row = table.locator('tr').filter({ has: page.getByRole('cell', { name: label, exact: true }) });
          assert.equal(await row.locator('.infra-built-input').inputValue(), expected);
          assert.equal(await row.locator('.infra-broken').count(), 0);
        }
      }
      if (admin) {
        await page.goto(url + '/admin.html');
        await page.locator('#updatePolicyForm option').first().waitFor({ state: 'attached' });
        await page.locator('[data-tab=batiments]').click();
        const catalog = page.locator('#tableInfraProps');
        const ratio = catalog.getByLabel('Ratio de réparation (0 à 1)').last();
        await ratio.waitFor();
        assert.equal(await ratio.inputValue(), '0.25');
        await ratio.fill('0.4');
        await ratio.evaluate(input => input.scrollIntoView({ inline: 'center', block: 'center' }));
        await shot('catalogue');
        if (width === 390) {
          const saved = page.waitForResponse(r => r.request().method() === 'PUT' && r.url().includes('/api/infrastructure_properties/'));
          await ratio.locator('xpath=ancestor::tr[1]').getByRole('button', { name: 'Enregistrer', exact: true }).click();
          const response = await saved;
          assert.ok(response.ok(), await response.text());
          await page.reload();
          await page.locator('#updatePolicyForm option').first().waitFor({ state: 'attached' });
          await page.locator('[data-tab=batiments]').click();
          assert.equal(await ratio.inputValue(), '0.4');
        }
      }
      assert.deepEqual(errors, []);
      await page.close();
    }
  } finally { await browser.close(); }
};
