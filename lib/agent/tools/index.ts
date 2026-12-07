import { globalToolRegistry, ToolRegistry } from "../mcp/registry";
import { searchSupplierTool } from "./searchSupplier";
import { getSupplierDetailTool } from "./getSupplierDetail";
import { searchKnowledgeTool } from "./searchKnowledge";
import { calcBudgetTool } from "./calcBudget";
import { estimateTravelTimeTool } from "./estimateTravelTime";
import { getWeatherTool } from "./getWeather";

let initialized = false;

export function getInitializedToolRegistry(): ToolRegistry {
  if (!initialized) {
    globalToolRegistry.register(searchSupplierTool);
    globalToolRegistry.register(getSupplierDetailTool);
    globalToolRegistry.register(searchKnowledgeTool);
    globalToolRegistry.register(calcBudgetTool);
    globalToolRegistry.register(estimateTravelTimeTool);
    globalToolRegistry.register(getWeatherTool);
    initialized = true;
  }
  return globalToolRegistry;
}

export * from "./calcBudget";
