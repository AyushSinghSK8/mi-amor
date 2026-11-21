import { FlowerModel, FlowerType, FLOWER_DEFINITIONS, FlowerInfo } from "./types";
import { LilyModelAdapter } from "./LilyModelAdapter";
import { DaisyModel } from "./DaisyModel";
import { RoseModel } from "./RoseModel";
import { TulipModel } from "./TulipModel";

export function createFlowerModel(
  type: FlowerType,
  options?: { isGardenScene?: boolean; bloomScale?: number },
): FlowerModel {
  switch (type) {
    case "lily":
      return new LilyModelAdapter(options);
    case "rose":
      return new RoseModel(options);
    case "daisy":
      return new DaisyModel(options);
    case "tulip":
      return new TulipModel(options);
    default:
      return new LilyModelAdapter(options);
  }
}

export function getFlowerInfo(type: FlowerType): FlowerInfo {
  return FLOWER_DEFINITIONS[type] || FLOWER_DEFINITIONS.lily;
}
