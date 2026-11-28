// The phones' studio light turns with the camera: whichever side the reader
// looks from, the key lamp is on their upper left and toward them.

import { OrthographicCamera, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { lightRotationFor, NEAR_LIGHT, nearLightPosition } from "../../src/render/studio-light.ts";

function cameraAt(position: [number, number, number]): OrthographicCamera {
  const camera = new OrthographicCamera();
  camera.position.set(...position);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  return camera;
}

/** The lamp in the camera's own frame: x right, y up, z toward the viewer. */
function lampSeenFrom(camera: OrthographicCamera): Vector3 {
  const lamp = nearLightPosition(new Vector3(), 1, camera, NEAR_LIGHT);
  return lamp.applyQuaternion(camera.quaternion.clone().invert());
}

describe("studio light", () => {
  it("keeps the near lamp on the viewer's upper left, from the back, the front and the side", () => {
    for (const position of [
      [0, 0, -10],
      [0, 0, 10],
      [10, 0, 0],
    ] as [number, number, number][]) {
      const lamp = lampSeenFrom(cameraAt(position));
      expect(lamp.x).toBeLessThan(0);
      expect(lamp.y).toBeGreaterThan(0);
      expect(lamp.z).toBeGreaterThan(0);
    }
  });

  it("leaves the light where it was laid out for the back view, and turns it half round for the front", () => {
    const back = lightRotationFor(cameraAt([0, 0, -10]));
    expect(back.angleTo(back.clone().identity())).toBeCloseTo(0, 5);
    const front = lightRotationFor(cameraAt([0, 0, 10]));
    expect(front.angleTo(front.clone().identity())).toBeCloseTo(Math.PI, 5);
  });
});
