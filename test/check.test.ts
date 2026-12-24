import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inspect, lineOf, type Finding } from '../src/check.ts';
import { LONGEST_REQUEST, REQUESTS } from '../src/requests.ts';
import { createShapes } from '../src/shapes.ts';

const color = '#c08060';
type Api = ReturnType<typeof createShapes>['api'];
/** A trunk and an arm that starts inside it. */
const person = (api: Api, arm = color) => {
  api.ellipsoid({ name: 'corps', color, center: [0, 50, 0], radius: [10, 30, 8] });
  api.tube({ name: 'bras', color: arm, points: [[6, 60, 0, 2], [20, 60, 0, 2]] });
};
const texts = (list: Finding[]) => list.map((f) => f.text).join('\n');

test('finds nothing on a character in good order', async () => {
  const { api, finish, rig } = createShapes();
  person(api);
  assert.deepEqual(await inspect(finish(), rig()), []);
});

test('finds a hole and a shape that hangs in the air', async () => {
  const { api, finish, rig } = createShapes();
  person(api);
  api.ellipsoid({ name: 'main', color, center: [26, 60, 0], radius: [3, 3, 3] });
  const parts = finish();
  const hand = parts.find((p) => p.id === 'main')!;
  // Its far end is taken away.
  hand.indices = hand.indices.filter((_, i, all) => [0, 1, 2].every((k) => hand.positions[all[i - (i % 3) + k] * 3] < 27.5));
  const found = await inspect(parts, rig());
  assert.match(texts(found), /« main » n’est relié à rien : il manque environ \d,\d unité/);
  assert.match(texts(found), /« main » est ouvert, sur \d,\d unités/);
  assert.ok(found.every((f) => f.sure && f.shapes[0] === 'main'));
});

test('does not mind few points where two shapes cross', async () => {
  const { api, finish, rig } = createShapes();
  api.ellipsoid({ name: 'corps', color, center: [0, 40, 0], radius: [30, 40, 30] });
  api.tube({ name: 'cou', color, points: [[0, 60, 0, 4], [0, 100, 0, 4]] });
  assert.doesNotMatch(texts(await inspect(finish(), rig())), /relié/);
});

test('finds a shape given twice', async () => {
  const { api, finish, rig } = createShapes();
  person(api);
  api.tube({ name: 'copie', color, points: [[6, 60, 0, 2], [20, 60, 0, 2]] });
  assert.match(texts(await inspect(finish(), rig())), /contiennent la même surface/);
});

test('finds a joint that opens and skin through the clothes in a pose', async () => {
  const { api, finish, rig } = createShapes();
  person(api);
  // The same skin goes on: both follow the same surface on a few units.
  api.tube({ name: 'suite du bras', color, bone: 'coude', points: [[12, 60, 0, 2], [30, 60, 0, 2]] });
  api.ellipsoid({ name: 'manteau', color: '#203050', center: [0, 50, 0], radius: [11.5, 32, 9.5], bone: 'bassin' });
  api.bone({ name: 'bassin', at: [0, 40, 0], to: [0, 60, 0] });
  api.bone({ name: 'buste', at: [0, 50, 0], to: [0, 80, 0], parent: 'bassin' });
  api.bone({ name: 'coude', at: [20, 60, 0], to: [30, 60, 0], parent: 'buste' });
  api.pose({ name: 'plié', bones: { coude: { turn: [0, 0, 60] }, buste: { turn: [35, 0, 0] } } });
  const found = await inspect(finish(), rig());
  const joint = found.find((f) => /Le raccord de .*« suite du bras ».* s’écarte/.test(f.text));
  assert.deepEqual(joint?.when, { pose: 'plié' }, texts(found));
  assert.match(lineOf(joint!), /Pose « plié »\. Endroit : x \d+,\d/);
  assert.match(texts(found), /« corps » traverse « manteau »/);
});

test('finds a small change of colour at a joint, not one that is meant', async () => {
  const found = async (next: string) => {
    const { api, finish, rig } = createShapes();
    person(api);
    api.tube({ name: 'suite du bras', color: next, points: [[12, 60, 0, 2], [30, 60, 0, 2]] });
    return texts(await inspect(finish(), rig()));
  };
  assert.match(await found('#a06848'), /La couleur change au raccord/);
  assert.equal(await found('#2040f0'), '');
});

test('writes requests that Claude can take whole', () => {
  const subject = { name: 'Héros', path: 'C:\\Documents\\3DO-Box\\Héros.3dobox', model: true, divided: false, bones: true };
  const findings = Array.from({ length: 40 }, (): Finding => ({ sure: true, shapes: ['a'], text: `« ${'n'.repeat(80)} » est ouvert.`, at: [1, 2, 3], when: { animation: 'Marche', time: 0.5 } }));
  for (const { write } of Object.values(REQUESTS)) {
    const whole = write(subject, findings);
    assert.ok(whole.includes(subject.path) && whole.includes('check') && whole.includes('Et 20 de plus'));
    assert.ok(whole.length < LONGEST_REQUEST * 0.8, `${whole.length}`);
    assert.ok(!write(subject, []).includes('a trouvé ceci'));
  }
});
