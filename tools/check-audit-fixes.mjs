// Run against the single-file build: node tools/check-audit-fixes.mjs [path-to-html]
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { launch } from './chrome.mjs';
import { OUTLINE } from '../src/zoopark.js';

const url = pathToFileURL(resolve(process.argv[2] || 'dist/zoo-park-warfare.html')).href;
const browser = await launch();

async function openPage(options = {}, init) {
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 }, reducedMotion: 'reduce', ...options });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  if (init) await page.addInitScript(init);
  await page.goto(url);
  await page.waitForFunction(() => window.__pw, null, { timeout: 20000 });
  return { page, errors };
}

try {
  {
    const { page, errors } = await openPage({}, () => {
      Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('Storage blocked', 'SecurityError'); } });
    });
    assert.equal(await page.locator('input[name=diff]:checked').inputValue(), 'mittel');
    assert.equal(await page.evaluate(() => __pw.app.selected), 'gans');
    await page.locator('label:has(input[name=lang][value=en])').click();
    await page.locator('label:has(input[name=diff][value=leicht])').click();
    await page.locator('[data-id="schwan"]').click();
    assert.deepEqual(await page.evaluate(() => ({
      language: document.documentElement.lang,
      difficulty: __pw.game.diff.id,
      species: __pw.app.selected,
    })), { language: 'en', difficulty: 'leicht', species: 'schwan' });
    await page.locator('label:has(input[name=lang][value=de])').click();
    await page.locator('[data-id="mensch"]').click();
    await page.getByRole('radio', { name: 'Weiblich' }).click();
    assert.equal(await page.locator('#detail h2').textContent(), 'Parkbesucherin');
    await page.locator('#go').click();
    assert.equal(await page.evaluate(() => __pw.game.player.gender), 'f');
    assert.deepEqual(errors, []);
    await page.close();
    console.log('PASS blocked storage defaults and in-session preferences');
  }

  {
    const { page, errors } = await openPage({}, () => {
      const nativeLock = HTMLElement.prototype.requestPointerLock;
      window.restorePointerLock = () => { HTMLElement.prototype.requestPointerLock = nativeLock; };
      HTMLElement.prototype.requestPointerLock = function () {
        setTimeout(() => document.dispatchEvent(new Event('pointerlockerror')), 0);
      };
    });
    await page.locator('#go').click();
    await page.waitForFunction(() => __pw.app.paused && !document.querySelector('#pause').hidden);
    const frozen = await page.evaluate(async () => {
      const before = { phase: __pw.game.phase, time: __pw.game.time, countdown: __pw.game.phaseT };
      for (let i = 0; i < 5; i++) await new Promise(requestAnimationFrame);
      return { before, after: { phase: __pw.game.phase, time: __pw.game.time, countdown: __pw.game.phaseT } };
    });
    assert.equal(frozen.before.phase, 'countdown');
    assert.deepEqual(frozen.after, frozen.before);
    assert.ok(await page.evaluate(() => __pw.game.actors.every(actor =>
      actor.model.root.position.equals(actor.pos) && actor.ring.position.x === actor.pos.x && actor.ring.position.z === actor.pos.z
    )), 'the frozen scene shows actors and rings at their team spawns');
    await page.evaluate(() => window.restorePointerLock());
    await page.locator('#resume').click();
    await page.waitForFunction(() => document.pointerLockElement && !__pw.app.paused);
    await page.waitForFunction(t => __pw.game.time > t, frozen.before.time);
    assert.deepEqual(errors, []);
    await page.close();
    console.log('PASS pointer-lock denial freezes countdown and retry resumes');
  }

  {
    const { page, errors } = await openPage();
    await page.locator('#go').click();
    await page.waitForFunction(() => document.pointerLockElement?.id === 'view' && __pw.game.time > 0);
    await page.evaluate(() => {
      const info = __pw.renderer.info;
      const reset = info.reset.bind(info);
      window.renders = 0;
      info.reset = () => { window.renders++; reset(); };
      document.exitPointerLock();
    });
    await page.locator('#pause').waitFor({ state: 'visible' });

    const sample = () => page.evaluate(async () => {
      for (let i = 0; i < 5; i++) await new Promise(requestAnimationFrame);
      const { game, renderer, camera } = __pw;
      const { width, height } = renderer.domElement;
      return { renders: window.renders, calls: renderer.info.render.calls, time: game.time, width, height, aspect: camera.aspect };
    });
    const paused = await sample();
    assert.deepEqual(await sample(), paused, 'a paused match submits no frames');

    await page.setViewportSize({ width: 1000, height: 700 });
    await page.waitForFunction(before => window.renders > before, paused.renders);
    const resized = await sample();
    assert.equal(resized.renders, paused.renders + 1, 'a paused resize draws one frame');
    assert.deepEqual([resized.width, resized.height, resized.aspect], [1000, 700, 1000 / 700]);
    assert.equal(resized.time, paused.time, 'redrawing leaves game time frozen');
    assert.ok(resized.calls > 0, 'the resized frame draws the scene');

    await page.locator('#resume').click();
    await page.waitForFunction(() => document.pointerLockElement?.id === 'view' && !__pw.app.paused);
    const resumed = await sample();
    assert.ok(resumed.renders > resized.renders + 1 && resumed.time > resized.time, 'resume restarts continuous rendering and the simulation');
    assert.deepEqual(errors, []);
    await page.close();
    console.log('PASS pause stops rendering, resize redraws once, and Resume restarts rendering');
  }

  {
    const { page, errors } = await openPage({ viewport: { width: 900, height: 500 } });
    await page.evaluate(() => document.querySelector('#view').addEventListener('gotpointercapture', () => { window.capturedDrag = true; }, { once: true }));
    await page.mouse.move(450, 250);
    await page.mouse.down();
    await page.mouse.move(480, 250);
    await page.mouse.up();
    assert.equal(await page.evaluate(() => window.capturedDrag), true, 'menu drag captures pointer');
    await page.mouse.wheel(0, 1200);
    await page.waitForFunction(() => document.querySelector('#menu').scrollTop > 0);
    await page.locator('[data-id="sittich"]').scrollIntoViewIfNeeded();
    const animal = page.locator('[data-id="sittich"]');
    const box = await animal.boundingBox();
    assert.ok(box && box.y >= 0 && box.y + box.height <= 500, 'animal is visible after scrolling');
    assert.equal(await page.evaluate(({ x, y }) => !!document.elementFromPoint(x, y)?.closest('[data-id="sittich"]'), {
      x: box.x + box.width / 2, y: box.y + box.height / 2,
    }), true, 'animal receives pointer events');
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    assert.equal(await page.evaluate(() => __pw.app.selected), 'sittich');
    const difficulty = page.locator('label:has(input[name=diff][value=leicht])');
    await difficulty.scrollIntoViewIfNeeded();
    const diffBox = await difficulty.boundingBox();
    assert.ok(diffBox);
    await page.mouse.click(diffBox.x + diffBox.width / 2, diffBox.y + diffBox.height / 2);
    assert.equal(await page.evaluate(() => __pw.game.diff.id), 'leicht');
    await page.locator('#go').scrollIntoViewIfNeeded();
    const go = await page.locator('#go').boundingBox();
    assert.ok(go && go.y >= 0 && go.y + go.height <= 500, 'start button is visible');
    assert.equal(await page.evaluate(({ x, y }) => !!document.elementFromPoint(x, y)?.closest('#go'), {
      x: go.x + go.width / 2, y: go.y + go.height / 2,
    }), true, 'start button receives pointer events');
    await page.mouse.click(go.x + go.width / 2, go.y + go.height / 2);
    await page.waitForFunction(() => __pw.app.mode === 'play');
    assert.deepEqual(errors, []);
    await page.close();
    console.log('PASS 900x500 menu scrolling and mouse controls');
  }

  {
    const { page, errors } = await openPage({ viewport: { width: 390, height: 420 } });
    await page.waitForFunction(() => document.activeElement?.dataset.id === 'gans');
    for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowRight');
    const visibleFocus = () => page.evaluate(() => {
      const card = document.activeElement;
      const { top, bottom } = card.getBoundingClientRect();
      return card.dataset.id === 'sittich' && top >= 0 && bottom <= innerHeight;
    });
    assert.ok(await visibleFocus(), 'arrow navigation scrolls the focused species into view');
    await page.reload();
    await page.waitForFunction(() => document.activeElement?.dataset.id === 'sittich');
    assert.ok(await visibleFocus(), 'the saved species is visible when initially focused');
    assert.deepEqual(errors, []);
    await page.close();
    console.log('PASS compact menu keeps keyboard focus visible');
  }

  {
    const { page, errors } = await openPage();
    await page.locator('#go').click();
    await page.waitForFunction(() => document.pointerLockElement);
    await page.evaluate(() => {
      const { app, game } = __pw;
      app.paused = true;
      game.skipToBoss();
      game.autopilot = true;
      for (let i = 0; i < 500 && game.phase !== 'boss'; i++) game.update(1 / 60, null);
      game.autopilot = false;
      app.paused = false;
      document.exitPointerLock();
    });
    assert.equal(await page.evaluate(() => __pw.game.phase), 'boss');
    await page.waitForFunction(() => !document.querySelector('#pause').hidden);
    await page.locator('#quit').click();
    await page.evaluate(() => document.querySelector('#go').addEventListener('click', () => {
      __pw.app.paused = true;
      window.startDistances = __pw.game.actors.map(actor => {
        const spawn = __pw.game.spawns[actor.team];
        return Math.hypot(actor.pos.x - spawn.x, actor.pos.z - spawn.z);
      });
    }, { once: true }));
    await page.locator('#go').click();
    const spawns = await page.evaluate(() => window.startDistances);
    assert.equal(spawns.length, 15);
    for (const distance of spawns) assert.ok(Math.abs(distance - 2.2) < 0.001, `bad team spawn distance ${distance}`);
    console.log('PASS quit from boss and restart at team spawns');

    const combat = await page.evaluate(() => {
      const { game, app } = __pw;
      function prep(id) {
        __pw.toMenu();
        __pw.select(id);
        app.test = true;
        __pw.startMatch();
        app.paused = true;
        game.phase = 'match';
        game.shake = game.hitstop = 0;
        for (const actor of game.actors.slice(1)) { actor.alive = false; actor.respawnT = 1e6; }
        const player = game.player;
        return { player, ctl: { wish: player.pos.clone().set(0, 0, 0), aim: player.pos.clone(), jump: false, hold: false, primary: true, special: false } };
      }
      function lunge(start, end) {
        const { player, ctl } = prep('schwan');
        player.pos.set(start, 0, -44.5); // at the playground swing
        ctl.aim.set(end, 0.8, -44.5);
        game.update(1 / 60, ctl);
        return player.pos.x;
      }
      function spawnShot(x, targetX) {
        const { player, ctl } = prep('sittich');
        player.pos.set(x, 0, -44.5);
        player.model.root.position.copy(player.pos);
        ctl.aim.set(targetX, 0.8, -44.5);
        game.update(0, ctl);
        const projectile = game.projectiles[0];
        if (!projectile) throw new Error('No projectile spawned');
        ctl.primary = false;
        return { ctl, projectile };
      }
      function shot(start, targetX, height = 0) {
        const { ctl, projectile } = spawnShot(-21, targetX);
        const target = game.actors.find(a => a.team === 1);
        target.alive = true;
        target.pos.set(targetX, height, -44.5);
        target.stunT = 5;
        target.invulnT = 0;
        projectile.pos.set(start, height + target.model.height * 0.5, -44.5);
        projectile.vel.set(40, 0, 0);
        const before = target.hp;
        game.update(0.05, ctl);
        return { before, after: target.hp };
      }
      function nearestShot() {
        const { ctl, projectile } = spawnShot(-28, -18);
        const far = game.actors.find(a => a.team === 1);
        const near = game.actors.find(a => a.team === 2);
        for (const [actor, x] of [[far, -19.6], [near, -20.5]]) {
          actor.alive = true;
          actor.pos.set(x, 1 - actor.model.height * 0.5, -44.5);
          actor.stunT = 5;
          actor.invulnT = 0;
        }
        projectile.pos.set(-22, 1, -44.5);
        projectile.vel.set(60, 0, 0);
        const before = [near.hp, far.hp];
        game.update(0.05, ctl);
        return { before, after: [near.hp, far.hp] };
      }
      function islandShot() {
        const { ctl, projectile } = spawnShot(-21, -14);
        projectile.pos.set(10.28, -0.12, -7.3);
        projectile.vel.set(40, -0.275, 0);
        game.update(0.05, ctl);
        return { active: game.projectiles.includes(projectile), x: projectile.pos.x };
      }
      return {
        blockedLunge: lunge(-20, -14), openLunge: lunge(-20, -24),
        blockedShot: shot(-19.7, -17.7), openShot: shot(-21.7, -19.7),
        aboveCover: shot(-19.7, -17.7, 4), nearest: nearestShot(), island: islandShot(),
      };
    });
    assert.ok(combat.blockedLunge < -19.1, `lunge crossed obstacle: ${combat.blockedLunge}`);
    assert.ok(combat.openLunge < -21, `open lunge failed: ${combat.openLunge}`);
    assert.equal(combat.blockedShot.after, combat.blockedShot.before, 'shot hit through obstacle');
    assert.ok(combat.openShot.after < combat.openShot.before, 'open shot missed');
    assert.ok(combat.aboveCover.after < combat.aboveCover.before, 'shot above cover missed');
    assert.ok(combat.nearest.after[0] < combat.nearest.before[0], 'shot missed nearest actor');
    assert.equal(combat.nearest.after[1], combat.nearest.before[1], 'shot hit farther actor first');
    assert.equal(combat.island.active, false, 'a shot with both frame endpoints in water still hits the island');
    assert.ok(Math.abs(combat.island.x - 10.566) < 0.001, 'the shot stops at the first island contact');
    assert.deepEqual(errors, []);
    await page.close();
    console.log('PASS blocked and open melee lunges and shots');
  }

  {
    const { page, errors } = await openPage();
    // run and lunge into the border from three areas in 24 directions
    const ends = await page.evaluate(() => {
      const { game, app } = __pw, ends = [];
      app.test = true;
      __pw.select('schwan');
      __pw.startMatch();
      app.paused = true;
      game.phase = 'match';
      for (const actor of game.actors.slice(1)) { actor.alive = false; actor.respawnT = 1e6; }
      const player = game.player;
      for (const [x, z] of [[-15, -20], [50, -20], [-20, 45]]) for (let i = 0; i < 24; i++) {
        const wish = player.pos.clone().set(Math.cos(i * Math.PI / 12), 0, Math.sin(i * Math.PI / 12));
        player.pos.set(x, 0, z);
        player.vel.set(0, 0, 0);
        for (let n = 0; n < 900; n++) {
          game.phaseT = 60;
          game.update(1 / 60, { wish, aim: player.pos.clone().addScaledVector(wish, 5), jump: false, hold: false, primary: true, special: false });
        }
        ends.push([player.pos.x, player.pos.z]);
      }
      return ends;
    });
    const inside = ([x, z]) => OUTLINE.reduce((odd, [ax, az], i) => {
      const [bx, bz] = OUTLINE.at(i - 1);
      return (az > z) !== (bz > z) && x < (bx - ax) * (z - az) / (bz - az) + ax ? !odd : odd;
    }, false);
    for (const end of ends) assert.ok(inside(end), `left the park at ${end}`);
    assert.deepEqual(errors, []);
    await page.close();
    console.log('PASS the park border holds against running and lunging');
  }

  {
    const { page, errors } = await openPage();
    const hits = await page.evaluateHandle(() => {
      const { app, game } = __pw;
      app.test = true;
      __pw.select('sittich');
      __pw.startMatch();
      game.phase = 'match';
      const [a, b] = game.actors.filter(actor => actor.team === 1);
      for (const actor of game.actors.slice(1)) {
        actor.alive = actor === a || actor === b;
        actor.respawnT = 100;
        actor.stunT = 100;
      }
      a.pos.set(-15, 0, -14);
      b.pos.set(-15, 0, -2);
      const player = game.player;
      player.pos.set(-15, 0, -20);
      player.model.root.position.copy(player.pos);
      const ctl = { wish: player.pos.clone().set(0, 0, 0), aim: a.pos.clone(), primary: false };
      function hit(target, amount) {
        ctl.primary = true;
        player.cdP = 0;
        game.update(0, ctl);
        const projectile = game.projectiles[0];
        projectile.pos.copy(game.center(target));
        projectile.dmg = amount;
        ctl.primary = false;
        game.update(0, ctl);
      }
      hit(a, 6);
      return { hit, a, b, first: document.querySelector('#plates .num') };
    });
    await page.waitForFunction(() => document.querySelector('#plates .num')?.style.opacity === '0');
    const labels = await hits.evaluate(({ hit, a, b, first }) => {
      __pw.app.paused = true;
      hit(b, 7);
      const reused = first.textContent === '7';
      hit(a, 11);
      hit(a, 13);
      return { reused, values: [...document.querySelectorAll('#plates .num')].map(n => Number(n.textContent)) };
    });
    assert.deepEqual(labels, { reused: true, values: [7, 24] }, 'reused damage labels must aggregate only on their current target');
    assert.deepEqual(errors, []);
    await page.close();
    console.log('PASS reused damage labels keep their targets and aggregate consecutive hits');
  }

  {
    const { page, errors } = await openPage();
    const pace = await page.evaluate(() => {
      const { app, game } = __pw;
      app.test = true;
      __pw.select('kraehe');
      let rival;
      do {
        __pw.startMatch();
        rival = game.actors.find(actor => actor.team > 0 && actor.spec.primary.kind === 'shot');
      } while (!rival);
      app.paused = true;
      game.phase = 'match';
      const player = game.player;
      for (const actor of game.actors) if (actor !== player && actor !== rival) { actor.alive = false; actor.respawnT = 1e6; }
      player.pos.set(-15, 0, -20);
      rival.pos.set(-15, 0, -12);
      rival.cdS = 1e6;
      rival.ai.react = 0; // used up in an earlier fight
      const ctl = { wish: player.pos.clone().set(0, 0, 0), aim: rival.pos.clone(), primary: false };
      const launchSpeed = ({ vel, owner }) => Math.hypot(vel.x, vel.y - 1.2, vel.z) / owner.spec.primary.speed;
      let wait = 0;
      for (; !game.projectiles.length && wait < 5; wait += 1 / 60) game.update(1 / 60, ctl);
      const enemy = launchSpeed(game.projectiles[0]);
      ctl.primary = true;
      game.update(1 / 60, ctl);
      return { wait, enemy, player: launchSpeed(game.projectiles.find(shot => shot.owner === player)), expected: game.diff.speed };
    });
    assert.ok(Math.abs(pace.enemy - pace.expected) < 0.01, `enemy shots fly at the difficulty's speed, got ${pace.enemy}`);
    assert.ok(Math.abs(pace.player - 1) < 0.01, `player shots keep full speed, got ${pace.player}`);
    assert.ok(pace.wait >= 0.25, `an enemy hesitates before shooting at a new target, waited ${pace.wait}`);
    assert.deepEqual(errors, []);
    await page.close();
    console.log('PASS enemy shots are slowed, player shots are not, and enemies hesitate on a new target');
  }

  {
    const { page, errors } = await openPage();
    const flashes = await page.evaluate(() => {
      const { app, game } = __pw;
      app.test = true;
      __pw.select('sittich');
      __pw.startMatch();
      app.paused = true;
      const player = game.player, ally = game.actors[1];
      const ctl = { wish: player.pos.clone().set(0, 0, 0), aim: player.pos.clone(), primary: false };
      game.skipToBoss();
      for (let i = 0; i < 600 && game.phase !== 'boss'; i++) game.update(1 / 60, ctl);
      for (const actor of game.actors) if (actor !== player && !actor.isBoss) { actor.alive = false; actor.respawnT = 1e6; }
      player.invulnT = 1e6;
      const boss = game.boss, meshes = [];
      boss.model.root.traverse(o => o.isMesh && meshes.push(o));
      const body = meshes[0], normal = body.material;
      function hit(owner) {
        ctl.primary = true;
        player.cdP = 0;
        game.update(0, ctl);
        ctl.primary = false;
        const shot = game.projectiles.find(p => p.owner === player);
        shot.owner = owner;
        shot.pos.copy(game.center(boss));
      }
      function count(owner, frames, every) {
        const hp = boss.hp;
        let n = 0, white = false;
        for (let i = 0; i < frames; i++) {
          if (i % every === 0) hit(owner);
          game.update(1 / 60, ctl);
          const now = body.material !== normal;
          if (now && !white) n++;
          white = now;
        }
        if (boss.hp >= hp) throw new Error('No shot hit the boss');
        return n;
      }
      return { ally: count(ally, 60, 10), single: count(player, 60, 60), rapid: count(player, 180, 5) };
    });
    assert.equal(flashes.ally, 0, 'the boss does not flash when someone else hits it');
    assert.equal(flashes.single, 1, 'one player hit makes the boss flash once');
    assert.ok(flashes.rapid >= 6 && flashes.rapid <= 9, `rapid player hits flash at most 3 times per second, got ${flashes.rapid} in 3 s`);
    assert.deepEqual(errors, []);
    await page.close();
    console.log('PASS the boss flashes once per player hit, at most 3 times per second');
  }
} finally {
  await browser.close();
}
