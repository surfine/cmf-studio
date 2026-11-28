// A product-photography light for the studio: softboxes and strips around the
// device, rendered once into an environment map, plus a lamp close to the
// device. It is laid out for a camera at -z looking at the device, and the
// studio turns it with the camera every frame (Studio#followCamera), the way a
// photographer sets the light for each shot: the key is on the viewer's upper
// left in every view, front, back or side. It replaces the AR scene's EXR as
// the default light because the reference is Apple's Store photography, not its
// AR viewer: with the EXR alone the back of a phone was lit 2-3.6x darker than
// the Store photos (measured 2026-11-27 against MKD54).
//
// Calibration is by light layers: one linear frame per group (tone mapping off),
// then the weights that best reproduce the Store photo's regions through the
// Neutral curve. Against MKD54 (iPhone 18 Pro, Chambray Blue case, back view)
// the mean error over fifteen regions is 5.3 (8-bit: the back from top to
// bottom and side to side, the camera plateau, the bezel, the knit band on
// every edge, the lens glass and its rings), refined on real app frames with
// the logo's pressed line as a target: 4.5. Earlier hand-tuned levels gave
// 13.6, the AR EXR 68.3.

import {
  BackSide,
  BoxGeometry,
  type Camera,
  CircleGeometry,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  Quaternion,
  Scene,
  Vector3,
} from "three";

export interface StudioLightLevels {
  /** Overhead softbox. */
  readonly top: number;
  /** Key softbox high on the viewer's left, on the camera's side. */
  readonly keyNear: number;
  /** Softbox high behind the device, on the viewer's right: a rim. */
  readonly keyFar: number;
  /** Tall strip on the viewer's left: the light on the knit band round the edges. */
  readonly stripLeft: number;
  /** Tall strip on the viewer's right. */
  readonly stripRight: number;
  /** Width of each strip. The Store photos light the side band almost as bright as the back. */
  readonly stripWidth: number;
  /** Floor card bouncing light up into lower edges. */
  readonly floor: number;
  /** The dark room everything sits in. */
  readonly room: number;
  /** Large diffusion frame behind the camera: the photo's bright plateau. */
  readonly fillNear: number;
  /** Large diffusion frame behind the device. */
  readonly fillFar: number;
  /**
   * Radius of the black flag on the camera's axis, in front of the near frame:
   * the camera seen through the diffuser, the dark centre every Store photo
   * shows in the lenses.
   */
  readonly flag: number;
}

export const STUDIO_LIGHT: StudioLightLevels = {
  top: 2.491,
  keyNear: 0,
  // Nothing in a back-view photo constrains the lights behind the device; dark, as on a sweep.
  keyFar: 0,
  stripLeft: 9.534,
  stripRight: 8.821,
  stripWidth: 6,
  floor: 3.247,
  room: 0,
  fillNear: 1.128,
  fillFar: 0,
  flag: 0.6,
};

function panel(scene: Scene, width: number, height: number, level: number, position: Vector3): void {
  const material = new MeshBasicMaterial();
  material.color.setScalar(level);
  const mesh = new Mesh(new PlaneGeometry(width, height), material);
  mesh.position.copy(position);
  mesh.lookAt(0, 0, 0);
  scene.add(mesh);
}

/** The light scene for a camera at -z (the viewer's left is +x); render it with PMREMGenerator.fromScene. */
export function studioLightScene(levels: StudioLightLevels = STUDIO_LIGHT): Scene {
  const scene = new Scene();
  const roomMaterial = new MeshBasicMaterial({ side: BackSide });
  roomMaterial.color.setScalar(levels.room);
  scene.add(new Mesh(new BoxGeometry(24, 24, 24), roomMaterial));
  panel(scene, 10, 10, levels.top, new Vector3(0, 9, 0));
  panel(scene, 7, 5, levels.keyNear, new Vector3(4, 5, -8));
  panel(scene, 7, 5, levels.keyFar, new Vector3(-4, 5, 8));
  panel(scene, 14, 10, levels.fillNear, new Vector3(0, 1, -11));
  if (levels.flag > 0) {
    const flag = new Mesh(new CircleGeometry(levels.flag, 48), new MeshBasicMaterial({ color: 0x000000 }));
    flag.position.set(0, 0, -10.9);
    flag.lookAt(0, 0, 0);
    scene.add(flag);
  }
  panel(scene, 14, 10, levels.fillFar, new Vector3(0, 1, 11));
  panel(scene, levels.stripWidth, 10, levels.stripLeft, new Vector3(9, 1, 0));
  panel(scene, levels.stripWidth, 10, levels.stripRight, new Vector3(-9, 1, 0));
  panel(scene, 12, 12, levels.floor, new Vector3(0, -9, 0));
  return scene;
}

/** Disposes the light scene's geometry and materials after it has been baked. */
export function disposeLightScene(scene: Scene): void {
  scene.traverse((object) => {
    const mesh = object as Partial<Mesh>;
    mesh.geometry?.dispose();
    const material = mesh.material;
    if (Array.isArray(material)) for (const entry of material) entry.dispose();
    else material?.dispose();
  });
}

/** The camera the light scene is laid out for: at -z, looking at the device, up +y. */
const LAYOUT_CAMERA = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), Math.PI);
const INVERSE_LAYOUT = LAYOUT_CAMERA.clone().invert();

/** The rotation that carries the light scene from its layout camera to this camera. */
export function lightRotationFor(camera: Camera, out: Quaternion = new Quaternion()): Quaternion {
  return out.copy(camera.quaternion).multiply(INVERSE_LAYOUT);
}

export interface NearLightLevels {
  /** Candela per square metre of device size: the light scales with the device. */
  readonly intensity: number;
  /** Height above the device's centre, in the camera's up direction, in device heights. */
  readonly above: number;
  /** Distance from the device's centre toward the camera, in device heights. */
  readonly out: number;
  /** Offset toward the viewer's left, in device heights (the Store key is upper left). */
  readonly side: number;
}

export const NEAR_LIGHT: NearLightLevels = { intensity: 9.49, above: 1.4, out: 0.6, side: 0.4 };

const axis = new Vector3();

/**
 * Where the lamp near the device stands for this camera. An environment map is
 * infinitely far away, so it lights a flat back evenly; a photographer's lamp
 * is close, and its fall-off is the top-to-bottom gradient across every Store
 * photo (MKD54: the back darkens 36 % in linear light from 55 mm to 135 mm
 * below the top).
 */
export function nearLightPosition(
  centre: Vector3,
  height: number,
  camera: Camera,
  levels: NearLightLevels,
  out: Vector3 = new Vector3(),
): Vector3 {
  out.copy(centre);
  out.addScaledVector(axis.set(1, 0, 0).applyQuaternion(camera.quaternion), -levels.side * height);
  out.addScaledVector(axis.set(0, 1, 0).applyQuaternion(camera.quaternion), levels.above * height);
  out.addScaledVector(axis.set(0, 0, 1).applyQuaternion(camera.quaternion), levels.out * height);
  return out;
}
