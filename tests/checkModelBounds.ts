import * as THREE from "three";
import { createFlowerModel } from "../src/components/garden/flowers/FlowerFactory";
import { FlowerType } from "../src/components/garden/flowers/types";

const flowers: FlowerType[] = ["lily", "rose", "daisy", "tulip"];

for (const type of flowers) {
  const model = createFlowerModel(type, { isGardenScene: false });
  if (model.setBloomProgress) model.setBloomProgress(1.0);
  model.update(15.0);

  const box = new THREE.Box3().setFromObject(model.group);
  console.log(`=== ${type.toUpperCase()} ===`);
  console.log("Min:", box.min.x.toFixed(1), box.min.y.toFixed(1), box.min.z.toFixed(1));
  console.log("Max:", box.max.x.toFixed(1), box.max.y.toFixed(1), box.max.z.toFixed(1));
  console.log("Center:", ((box.min.x + box.max.x) / 2).toFixed(1), ((box.min.y + box.max.y) / 2).toFixed(1), ((box.min.z + box.max.z) / 2).toFixed(1));
  console.log("Height:", (box.max.y - box.min.y).toFixed(1));
}
