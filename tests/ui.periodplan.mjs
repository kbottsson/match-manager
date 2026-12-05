/**
 * A period starts on the plan, and the plan stays visible mid-match.
 *
 * The coach's complaint: "when I start the second period, the roster does not
 * update according to the plan" and "I need the ability to look at the plan for
 * the next period when I'm in a match".
 *
 * Run: node tests/ui.periodplan.mjs
 */
import { Phone, sleep } from './lib/phone.mjs';

const PORT = 8803;
const BASE = `http://127.0.0.1:${PORT}`;

let failures = 0;
const ok = (name, cond, extra = '') => {
  if (cond) console.log(`  ✔ ${name}`);
  else { failures++; console.log(`  ✖ ${name}${extra ? ' — ' + extra : ''}`); }
};

const PITCH = `Object.keys(__mm.proj().onField)
  .map((sl) => sl + ':' + (__mm.state.people.find((p) => p.id === __mm.proj().onField[sl]) || {}).name)
  .sort().join(' ')`;

const plannedBlock = (period, index) => `(() => {
  const blocks = __mm.blockLayout(__mm.config()).filter((b) => b.period === ${period});
  const blk = blocks[${index}];
  if (!blk) return 'no such block';
  return Object.keys(__mm.proj().onField)
    .map((sl) => sl + ':' + (__mm.state.people.find((p) => p.id === __mm.planCell(blk.blockIndex, sl)) || {}).name)
    .sort().join(' ');
})()`;

const phone = new Phone(PORT + 10, 'periodplan');
await phone.launch();

try {
  await phone.goto(`${BASE}/?seed=1`);
  await phone.waitFor(() => phone.js("document.querySelectorAll('.view .list .row').length > 5"), 'the live screen');
  const fromPeriod = await phone.js('__mm.proj().period');
  ok('the seeded match is live', (await phone.js('__mm.proj().state')) === 'running', `period ${fromPeriod}`);

  /* ---- end the period being played, start the next one ---- */
  await phone.click('[data-act="periodsheet"]');
  await sleep(300);
  await phone.click('[data-act="endperiod"]');
  await sleep(500);
  ok('the period is over', (await phone.js('__mm.proj().state')) === 'ended');

  await phone.click('[data-act="clock:start"]');
  await sleep(800);
  const nowPeriod = await phone.js('__mm.proj().period');
  ok(`period ${fromPeriod + 1} is running`, nowPeriod === fromPeriod + 1
    && (await phone.js('__mm.proj().state')) === 'running', `period ${nowPeriod}`);

  const planned = await phone.js(plannedBlock(nowPeriod, 0));
  const pitch = await phone.js(PITCH);
  ok('the plan for the new period is not empty', planned.split(' ').length === 7, planned);
  ok('…and the pitch matches it without a tap', pitch === planned, `pitch ${pitch} · plan ${planned}`);
  ok('…and it said so', /plan/i.test(await phone.js("document.querySelector('.toast')?.innerText || ''")));

  /* ---- the plan for the next period is readable mid-match ---- */
  await phone.click('[data-act="plansheet"]');
  await sleep(500);
  const sheet = (await phone.js("document.querySelector('.sheet')?.innerText || ''")).replace(/\s+/g, ' ');
  ok('the plan sheet opens on the period being played',
    new RegExp(`period ${nowPeriod}`, 'i').test(sheet), sheet.slice(0, 80));
  const periodCount = await phone.js('__mm.config().periodCount');
  if (nowPeriod < periodCount) {
    ok('…and shows the next period without tapping anything',
      new RegExp(`period ${nowPeriod + 1}`, 'i').test(sheet), sheet.slice(0, 120));
  } else {
    // Last period of the match: there is no next one, so the sheet must not
    // pretend otherwise.
    ok('…and claims no period that does not exist',
      !new RegExp(`period ${nowPeriod + 1}`, 'i').test(sheet));
  }
  ok('…with the cells filled in, not just a header',
    (await phone.js("document.querySelectorAll('.sheet .ptable tr td.cell').length")) > 20);

  // a period you have played collapses, but can be opened
  await phone.click('.scrim');
  await sleep(300);
  await phone.click('[data-act="plansheet"]');
  await sleep(400);
  const closed = await phone.js("document.querySelector('[data-act^=\"plantoggle:\"]')?.dataset.act || ''");
  ok('a period you are not in is collapsed', closed.startsWith('plantoggle:'), closed);
  if (closed) {
    const beforeTables = await phone.js("document.querySelectorAll('.sheet .ptable').length");
    await phone.click(`[data-act="${closed}"]`);
    await sleep(400);
    const afterTables = await phone.js("document.querySelectorAll('.sheet .ptable').length");
    ok('…and opens when asked', afterTables === beforeTables + 1, `${beforeTables} → ${afterTables}`);
  }
  await phone.click('.scrim');
  await sleep(300);

  /* ---- changing a player who is on the field ---- */
  const before = await phone.js(PITCH);
  await phone.click('.view .list .row [data-act^="player:"]');
  await sleep(400);
  const acts = await phone.js("Array.from(document.querySelectorAll('.sheet [data-act]')).map((e) => e.dataset.act).join(' ')");
  ok('an on-field player can change position', /position:/.test(acts), acts);
  ok('…and offers no second way to do the same thing', !/swap:/.test(acts), acts);

  await phone.click('.sheet [data-act^="position:"]');
  await sleep(400);
  const grid = await phone.js("document.querySelectorAll('.sheet .grid2 .gbtn').length");
  ok('the position grid offers every slot', grid === 7, `${grid} slots`);

  // pick a slot held by someone else: the two trade places
  const target = await phone.js(`(() => {
    const me = __mm.state.sheet?.playerId;
    const p = __mm.proj();
    const mine = Object.keys(p.onField).find((sl) => p.onField[sl] === me);
    const other = Object.keys(p.onField).find((sl) => sl !== mine);
    return other;
  })()`);
  await phone.js(`(() => {
    const btn = [...document.querySelectorAll('.sheet .grid2 .gbtn')]
      .find((b) => b.dataset.act === 'moveto:${target}');
    btn.click();
    return true;
  })()`);
  await sleep(500);
  const after = await phone.js(PITCH);
  ok('moving onto an occupied slot swaps the two players', before !== after);
  ok('…and there are still seven on the field', after.split(' ').length === 7, after);

  /* ---- and the bench still works ---- */
  const benchSub = await phone.js(`(() => {
    const rows = Array.from(document.querySelectorAll('.view .list .row'));
    const bench = rows[rows.length - 1];
    return bench.querySelector('[data-act^="sub:"]') ? 'yes' : 'no';
  })()`);
  ok('a bench player can still come on', benchSub === 'yes');
} finally {
  phone.close();
}

console.log(failures ? `\n${failures} failure(s)` : '\nall period-plan checks passed');
process.exit(failures ? 1 : 0);
