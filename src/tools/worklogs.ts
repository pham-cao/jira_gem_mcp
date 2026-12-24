import { z } from "zod";
import { paged, slimWorklog, toJiraDate } from "../jira/format.js";
import { defineTool, issueKey, numericId, type ToolContext } from "./define.js";

/* eslint-disable @typescript-eslint/no-explicit-any -- Jira payloads are untyped JSON */

const key = z.string().trim().min(1).describe("Issue key, e.g. ABC-123");
const worklogId = numericId.describe("Worklog id from jira_get_worklogs");
const newEstimate = z.string().optional().describe("Required when adjustEstimate=new");

/** Throws when the chosen adjustEstimate mode is missing its companion parameter. */
function requireEstimateParam(args: Record<string, unknown>, mode: "new" | "manual", param: string): void {
  if (args.adjustEstimate === mode && !args[param]) throw new Error(`adjustEstimate=${mode} cần ${param}.`);
}

export function register(ctx: ToolContext): void {
  const { client } = ctx;

  defineTool(ctx, "jira_get_worklogs", { description: "List work logs of an issue.", input: { issueKey: key } }, async (args) => {
    const res = await client.get<any>(`/rest/api/2/issue/${issueKey(args.issueKey)}/worklog`);
    return paged(res.worklogs.map(slimWorklog), { total: res.total, startAt: res.startAt, maxResults: res.maxResults });
  });

  defineTool(
    ctx,
    "jira_add_worklog",
    {
      description: "Log work on an issue. timeSpent like \"2h 30m\"; started is ISO-8601 (default now).",
      input: {
        issueKey: key,
        timeSpent: z.string().min(1),
        started: z.string().optional().describe("ISO-8601, e.g. 2026-10-08T09:00:00+07:00"),
        comment: z.string().optional(),
        adjustEstimate: z.enum(["auto", "leave", "new", "manual"]).optional(),
        newEstimate,
        reduceBy: z.string().optional().describe("Required when adjustEstimate=manual"),
      },
      write: true,
    },
    async (args) => {
      requireEstimateParam(args, "new", "newEstimate");
      requireEstimateParam(args, "manual", "reduceBy");
      const res = await client.post<any>(
        `/rest/api/2/issue/${issueKey(args.issueKey)}/worklog`,
        { timeSpent: args.timeSpent, started: toJiraDate(args.started), ...(args.comment ? { comment: args.comment } : {}) },
        { adjustEstimate: args.adjustEstimate, newEstimate: args.newEstimate, reduceBy: args.reduceBy },
      );
      return { id: res.id, timeSpent: res.timeSpent, started: res.started };
    },
  );

  defineTool(
    ctx,
    "jira_update_worklog",
    {
      description: "Update an existing worklog. Only the given fields change; pass at least one of timeSpent, started, comment.",
      input: {
        issueKey: key,
        worklogId,
        timeSpent: z.string().min(1).optional().describe('New total like "2h 30m", not a delta'),
        started: z.string().optional().describe("ISO-8601, e.g. 2026-10-08T09:00:00+07:00"),
        comment: z.string().optional().describe("Replaces the whole comment; empty string clears it"),
        adjustEstimate: z.enum(["auto", "leave", "new"]).optional(),
        newEstimate,
      },
      write: true,
    },
    async (args) => {
      const { timeSpent, started, comment } = args;
      if (timeSpent === undefined && started === undefined && comment === undefined) {
        throw new Error("Cần ít nhất một trong các trường: timeSpent, started, comment.");
      }
      requireEstimateParam(args, "new", "newEstimate");
      const res = await client.put<any>(
        `/rest/api/2/issue/${issueKey(args.issueKey)}/worklog/${args.worklogId}`,
        { timeSpent, started: started === undefined ? undefined : toJiraDate(started), comment },
        { adjustEstimate: args.adjustEstimate, newEstimate: args.newEstimate },
      );
      return { id: res.id, timeSpent: res.timeSpent, started: res.started };
    },
  );

  defineTool(
    ctx,
    "jira_delete_worklog",
    {
      description: "Permanently delete a worklog. Cannot be undone: show the worklog to the user and get their confirmation first.",
      input: {
        issueKey: key,
        worklogId,
        adjustEstimate: z.enum(["auto", "leave", "new", "manual"]).optional(),
        newEstimate,
        increaseBy: z.string().optional().describe("Required when adjustEstimate=manual"),
      },
      write: true,
    },
    async (args) => {
      requireEstimateParam(args, "new", "newEstimate");
      requireEstimateParam(args, "manual", "increaseBy");
      return client.delete(`/rest/api/2/issue/${issueKey(args.issueKey)}/worklog/${args.worklogId}`, {
        adjustEstimate: args.adjustEstimate,
        newEstimate: args.newEstimate,
        increaseBy: args.increaseBy,
      });
    },
  );
}
