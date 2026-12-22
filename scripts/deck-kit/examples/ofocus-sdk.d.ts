/**
 * The part of `@ofocus/sdk` 0.8.0 the examples use, as its published
 * typings declare it (`dist/types.d.ts`, `dist/query/types.d.ts`,
 * `dist/commands/tasks.d.ts`, `dist/commands/complete.d.ts`). The package is
 * not a dependency of this repository, so the examples' type-check reads
 * this in its place. Keep it a faithful subset: a field added here that the
 * package does not have would let an example teach an API that does not
 * exist.
 */
declare module "@ofocus/sdk" {
  export interface CliError {
    code: string;
    message: string;
    details?: string;
  }

  export interface CliOutput<T> {
    success: boolean;
    data: T | null;
    error: CliError | null;
  }

  export interface OFTask {
    id: string;
    name: string;
    note: string | null;
    flagged: boolean;
    completed: boolean;
    dueDate: string | null;
    deferDate: string | null;
    completionDate: string | null;
    projectId: string | null;
    projectName: string | null;
    tags: string[];
    estimatedMinutes: number | null;
  }

  export type QueryResult<T> =
    | { kind: "list"; items: T[]; totalCount: number; returnedCount: number; hasMore: boolean; offset: number; limit: number }
    | { kind: "count"; count: number }
    | { kind: "ids"; ids: string[] };

  export interface TaskQueryOptions {
    all?: boolean | undefined;
    fields?: string[] | undefined;
    effectivelyCompleted?: boolean | undefined;
    effectivelyDropped?: boolean | undefined;
    limit?: number | undefined;
    notCompleted?: boolean | undefined;
    notDropped?: boolean | undefined;
    count?: boolean | undefined;
    dueBefore?: string | undefined;
    dueAfter?: string | undefined;
  }

  export interface CompleteResult {
    taskId: string;
    taskName: string;
    completed: boolean;
  }

  export function queryTasks(options?: TaskQueryOptions): Promise<CliOutput<QueryResult<OFTask>>>;
  export function completeTask(taskId: string): Promise<CliOutput<CompleteResult>>;
}
