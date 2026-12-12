import { createHash } from "crypto";
import { AppSettings, Project } from "@/types/project";
import { artifactVersion } from "@/lib/workbuddy/artifactMatch";
import { scanWorkBuddyInbox } from "@/lib/workbuddy/bridge";

export async function reviewVersions(project: Project, settings: AppSettings) {
  const { artifacts } = await scanWorkBuddyInbox();
  const { id, name, form, plan, resources, budget, proposal, handbooks, userDirectives } = project;
  const input = [id, name, form, plan, resources, budget, proposal, handbooks, userDirectives,
    settings.primaryRatio, settings.middleRatio, settings.maxDailyHoursPrimary, settings.maxDailyHoursMiddle];
  return {
    inputVersion: createHash("sha256").update(JSON.stringify(input)).digest("hex"),
    artifactsVersion: artifactVersion(artifacts, project),
  };
}
