export const BASE_CAMERA_FOV = 38;
export const FIRST_PERSON_FOV = 68;
export const FIRST_PERSON_MAX_PITCH = 1.1;

/** Eye height for a character of the given standing height. */
export function firstPersonEyeHeight(speciesHeight: number) {
  return Math.max(0.32, speciesHeight * 0.88);
}

export function clampFirstPersonPitch(value: number) {
  return Math.max(-FIRST_PERSON_MAX_PITCH, Math.min(FIRST_PERSON_MAX_PITCH, value));
}

/** Camera eye position and look point for a character facing `yaw`. */
export function firstPersonPose(
  position: { x: number; y: number; z: number },
  yaw: number,
  speciesHeight: number,
  yawOffset = 0,
  pitch = 0,
) {
  const eye = firstPersonEyeHeight(speciesHeight);
  const forwardX = Math.sin(yaw);
  const forwardZ = Math.cos(yaw);
  const eyePosition = {
    x: position.x + forwardX * 0.08,
    y: position.y + eye,
    z: position.z + forwardZ * 0.08,
  };
  const lookYaw = yaw + yawOffset;
  const horizontal = Math.cos(clampFirstPersonPitch(pitch));
  const vertical = Math.sin(clampFirstPersonPitch(pitch));
  return {
    position: eyePosition,
    lookAt: {
      x: eyePosition.x + Math.sin(lookYaw) * horizontal * 10,
      y: eyePosition.y + vertical * 10,
      z: eyePosition.z + Math.cos(lookYaw) * horizontal * 10,
    },
  };
}
