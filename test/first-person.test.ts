import assert from "node:assert/strict";
import test from "node:test";
import {
  BASE_CAMERA_FOV, FIRST_PERSON_FOV, clampFirstPersonPitch, firstPersonEyeHeight, firstPersonPose,
} from "../src/scene/firstPerson.js";

test("first-person camera sits at the character's eye and looks along their facing", () => {
  const eye = firstPersonEyeHeight(1.8);
  assert.ok(Math.abs(eye - 1.584) < 1e-9);
  assert.ok(firstPersonEyeHeight(0.2) >= 0.32);
  const pose = firstPersonPose({ x: 2, y: 0.5, z: -3 }, Math.PI / 2, 1.8);
  assert.ok(Math.abs(pose.position.x - 2.08) < 1e-9);
  assert.equal(pose.position.y, 0.5 + eye);
  assert.ok(Math.abs(pose.position.z + 3) < 1e-9);
  assert.ok(pose.lookAt.x > pose.position.x);
  assert.ok(Math.abs(pose.lookAt.y - pose.position.y) < 1e-9);
});

test("first-person look offsets pitch and yaw around the character", () => {
  const straight = firstPersonPose({ x: 0, y: 0, z: 0 }, 0, 1.7);
  const looked = firstPersonPose({ x: 0, y: 0, z: 0 }, 0, 1.7, Math.PI / 2, 0.4);
  assert.ok(looked.lookAt.x > straight.lookAt.x);
  assert.ok(looked.lookAt.y > straight.lookAt.y);
  assert.equal(clampFirstPersonPitch(9), 1.1);
  assert.equal(clampFirstPersonPitch(-9), -1.1);
  assert.ok(FIRST_PERSON_FOV > BASE_CAMERA_FOV);
});
