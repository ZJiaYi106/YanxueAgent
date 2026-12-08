export * from "./system";
export * from "./copywriting";
export * from "./intake";
export * from "./planner";
export * from "./reasoning";
export * from "./resource";
export * from "./proposal";
export * from "./handbook";
export * from "./reflection";
export * from "./fix";

export function renderPrompt(template: string, variables: Record<string, string | number | undefined | null>): string {
  return template.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_, key: string) => {
    const val = variables[key];
    return val !== undefined && val !== null ? String(val) : "";
  });
}
