// node .audit/lang/check.mjs [honk|quack] — sound-word texture per language, saved as .audit/lang/<model>-<lang>.png
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { launch } from '../../tools/chrome.mjs';

const model = process.argv[2] ?? 'honk';
const species = model === 'quack' ? 'ente' : 'gans';
const browser = await launch();
try {
  const page = await browser.newPage({ viewport: { width: 1000, height: 700 } });
  await page.goto(process.env.BASE || 'http://localhost:5199');
  await page.waitForFunction(() => window.__pw);

  const captures = [];
  for (const lang of ['de', 'en', 'de']) {
    await page.evaluate(() => __pw.toMenu());
    await page.locator(`label:has(input[name="lang"][value="${lang}"])`).click();
    assert.equal(await page.locator('html').getAttribute('lang'), lang);

    const url = await page.evaluate(async ({ model, species }) => {
      __pw.select(species); __pw.app.test = true; __pw.startMatch(); __pw.game.autopilot = true;
      const find = () => [...__pw.game.summons, ...__pw.game.projectiles].find(s => s.model === model);
      for (let i = 0; i < 300 && !find(); i++) await new Promise(r => setTimeout(r, 100));
      const prop = find();
      if (!prop) throw new Error(`Timed out waiting for ${model}`);
      let url;
      prop.mesh.traverse(o => { if (o.isSprite) url = o.material.map.image.toDataURL(); });
      return url;
    }, { model, species });
    assert.ok(url, `Missing ${model} texture for ${lang}`);
    captures.push({ lang, url });
  }

  assert.notEqual(captures[0].url, captures[1].url, 'German and English textures should differ');
  assert.equal(captures[0].url, captures[2].url, 'Switching back should restore the German texture');
  for (const { lang, url } of captures) {
    writeFileSync(`.audit/lang/${model}-${lang}.png`, Buffer.from(url.split(',')[1], 'base64'));
  }
  console.log(model, captures.map(({ lang }) => lang).join(' > '), 'ok: word follows the language');
} finally {
  await browser.close();
}
