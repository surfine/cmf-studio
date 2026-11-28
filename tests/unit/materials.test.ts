// Live finishes on a loaded model: which surfaces a recipe paints and what the
// product shot corrects. Built from plain three.js meshes, no renderer needed.

import { Box3, BoxGeometry, Color, Group, Mesh, MeshPhysicalMaterial, Texture } from "three";
import { describe, expect, it } from "vitest";
import { modelSpec } from "../../src/model/models.ts";
import { applyFinishes, prepareLiveMaterials } from "../../src/render/materials.ts";

function mesh(name: string, material: MeshPhysicalMaterial, size: [number, number, number] = [1, 1, 1]): Mesh {
  const result = new Mesh(new BoxGeometry(...size), material);
  result.name = name;
  return result;
}

const air = modelSpec("iphone-air");
const neo = modelSpec("macbook-neo");

describe("prepareLiveMaterials", () => {
  it("tags a surface named for its part and paints it with the recipe", () => {
    const shared = new MeshPhysicalMaterial({ name: "/Looks/body__frame_1", color: "#808080" });
    const model = new Group().add(mesh("a", shared));
    prepareLiveMaterials(model, new Box3().setFromObject(model), air, { frame: "skyBlueAir" });
    const owned = (model.children[0] as Mesh).material as MeshPhysicalMaterial;
    expect(owned).not.toBe(shared);
    expect(owned.userData.cmfPart).toBe("frame");
    expect(applyFinishes(model, air, { frame: "skyBlueAir" })).toBe(1);
    const sky = air.colors.find((color) => color.id === "skyBlueAir")?.hex;
    expect(owned.color.getHexString()).toBe(new Color(sky).getHexString());
  });

  it("recognises the MacBook's trackpad and maps a known mesh by name", () => {
    const pad = new MeshPhysicalMaterial({ name: "deck__trackpad_x" });
    const byMesh = new MeshPhysicalMaterial({ name: "unnamed" });
    const model = new Group().add(mesh("pad", pad), mesh("TJrncXRMBNoKueV", byMesh));
    prepareLiveMaterials(model, new Box3().setFromObject(model), neo, { trackpad: "citrusNeo" });
    const parts = model.children.map((child) => ((child as Mesh).material as MeshPhysicalMaterial).userData.cmfPart);
    expect(parts).toEqual(["trackpad", "trackpad"]);
  });

  it("leaves black trim alone, as the export does", () => {
    const trim = new MeshPhysicalMaterial({ name: "ring", color: "#000000" });
    const model = new Group().add(mesh("TJrncXRMBNoKueV", trim));
    prepareLiveMaterials(model, new Box3().setFromObject(model), neo, { trackpad: "citrusNeo" });
    expect((model.children[0] as Mesh).material).toBe(trim);
    expect(applyFinishes(model, neo, { trackpad: "citrusNeo" })).toBe(0);
  });

  it("keeps a phone's baked occlusion and keeps transparent layers from punching holes", () => {
    const ao = new Texture();
    ao.channel = 1;
    const glass = new MeshPhysicalMaterial({ name: "body__backGlass_1", aoMap: ao, transparent: true });
    const model = new Group().add(mesh("a", glass));
    prepareLiveMaterials(model, new Box3().setFromObject(model), air, { backGlass: "skyBlueAir" });
    expect(glass.aoMap).toBe(ao);
    const owned = (model.children[0] as Mesh).material as MeshPhysicalMaterial;
    expect([owned.aoMap, owned.depthWrite]).toEqual([ao, false]);
  });

  it("drops the MacBook Neo's occlusion map, which blackens its chamfers", () => {
    const ao = new Texture();
    ao.channel = 1;
    const lid = new MeshPhysicalMaterial({ name: "body__lid_1", aoMap: ao });
    const model = new Group().add(mesh("a", lid));
    prepareLiveMaterials(model, new Box3().setFromObject(model), neo, { lid: "silverNeo" });
    expect(lid.aoMap).toBeNull();
    const owned = (model.children[0] as Mesh).material as MeshPhysicalMaterial;
    expect(owned.aoMap).toBeNull();
  });

  it("gives a lens cover its reflection back, but not the display's cover glass", () => {
    const glass = () =>
      new MeshPhysicalMaterial({ name: "cover", transparent: true, opacity: 0.175, roughness: 0.001 });
    const lens = mesh("lens", glass(), [0.007, 0.007, 0.001]);
    const display = mesh("display", glass(), [0.07, 0.15, 0.001]);
    const model = new Group().add(lens, display);
    prepareLiveMaterials(model, new Box3().setFromObject(model), air, {});
    const coats = (target: Mesh) => target.children.filter((child) => child.userData.cmfCoatLayer).length;
    expect([coats(lens), coats(display)]).toEqual([1, 0]);
    // Run twice (a re-prepared model) and it still has one coat.
    prepareLiveMaterials(model, new Box3().setFromObject(model), air, {});
    expect(coats(lens)).toBe(1);
  });

  it("deepens the painted metal's grain only on a device that asks for it", () => {
    const pro18 = modelSpec("iphone-18-pro");
    const metal = () => new MeshPhysicalMaterial({ name: "/Looks/body__frame_1", normalMap: new Texture() });
    const grained = new Group().add(mesh("a", metal()));
    const plain = new Group().add(mesh("a", metal()));
    prepareLiveMaterials(grained, new Box3().setFromObject(grained), pro18, { frame: pro18.colors[0]?.id ?? "" });
    prepareLiveMaterials(plain, new Box3().setFromObject(plain), air, { frame: "skyBlueAir" });
    const scale = (group: Group) => ((group.children[0] as Mesh).material as MeshPhysicalMaterial).normalScale.x;
    expect(scale(grained)).toBeCloseTo(pro18.surfaceRelief ?? 1);
    expect(scale(plain)).toBe(1);
  });

  it("shows a display's picture as authored when its emissive scale is above 1", () => {
    const screen = new MeshPhysicalMaterial({
      name: "display",
      emissiveMap: new Texture(),
      emissive: 0xffffff,
      emissiveIntensity: 1.75,
    });
    const model = new Group().add(mesh("screen", screen));
    prepareLiveMaterials(model, new Box3().setFromObject(model), air, {});
    expect(screen.emissiveIntensity).toBeCloseTo(1);
  });

  it("damps a lit display's specular and clearcoat and keeps it out of tone mapping", () => {
    const screen = new MeshPhysicalMaterial({ name: "display", emissiveMap: new Texture(), clearcoat: 0.25 });
    const model = new Group().add(mesh("screen", screen));
    prepareLiveMaterials(model, new Box3().setFromObject(model), neo, {});
    expect([screen.specularIntensity, screen.clearcoat, screen.toneMapped]).toEqual([0.15, 0.04, false]);
  });

  it("gives the MacBook's aluminium a satin metal response", () => {
    const lid = new MeshPhysicalMaterial({ name: "shell__lid_1", metalness: 0.1, roughness: 0.9 });
    const model = new Group().add(mesh("lid", lid));
    prepareLiveMaterials(model, new Box3().setFromObject(model), neo, { lid: "silverNeo" });
    const owned = (model.children[0] as Mesh).material as MeshPhysicalMaterial;
    expect([owned.metalness, owned.roughness]).toEqual([0.8, 0.32]);
  });
});
