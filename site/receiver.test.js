import assert from "node:assert/strict";
import test from "node:test";
import { camera, mesh, motion, rest } from "./public/plates.js";

test("the receiver fits a single 16-bit indexed draw", () => {
  const { vertices, indices, bounds } = mesh();
  assert.equal(bounds.length, 40 * 4);
  assert.ok(vertices.every(Number.isFinite));
  assert.ok(vertices.length / 12 < 65536);
  assert.ok(indices.every(index => index < vertices.length / 12));
});

test("the two runs accelerate toward the amber band", () => {
  const animate = motion();
  const landed = time => animate(time).filter((value, index) => index % 4 === 0 && value === 0).length;
  assert.equal(landed(0), 0);
  assert.equal(landed(.3), 2);
  assert.ok(landed(1.9) - landed(1.3) > landed(.9) - landed(.3));
  const meeting = animate(2.08);
  assert.equal(landed(2.08), 39);
  assert.ok(meeting[17 * 4] > 0);
});

test("the pulse travels back out before the camera settles", () => {
  const animate = motion();
  const peak = (time, plate) => animate(time)[plate * 4 + 3];
  assert.ok(peak(2.11, 17) > .99);
  assert.ok(peak(2.37, 7) > .99 && peak(2.37, 27) > .99);
  assert.ok(peak(2.37, 17) < .01);
  assert.ok(rest < 5);
  assert.ok(animate(rest).every(value => Math.abs(value) < 1e-6));
  const settled = camera(rest, 0, 0);
  assert.equal(settled.distance, 12.6);
  assert.equal(settled.shift, .4);
  assert.deepEqual(settled, camera(rest + 1, 0, 0));
});
