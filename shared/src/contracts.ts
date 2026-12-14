export type Role = "owner" | "guest";
export * from "./coaching.js";
export * from "./coaching-decode.js";
export * from "./lap-comparison.js";

export type Project = {
  id: string;
  name: string;
  description: string | null;
  shareToken: string | null;
  createdAt: string;
};

export type WorkflowStatus = "review" | "rework" | "done";

export type Clip = {
  id: string;
  projectId: string;
  name: string;
  videoFilename: string | null;
  videoMime: string | null;
  videoSize: number | null;
  videoDurationSeconds: number | null;
  videoFrameRate: { numerator: number; denominator: number } | null;
  videoWidth: number | null;
  videoHeight: number | null;
  videoAvailable: boolean;
  thumbFilename: string | null;
  workflowStatus: WorkflowStatus;
  sortOrder: number;
  data: ClipDataSummary | null;
  createdAt: string;
};

export type ClipDataSummary = {
  filename: string;
  mime: string;
  size: number;
  format: "aim_csv" | "racebox_csv" | "gopro_te" | "generic_csv" | "aim_xrk_unconverted" | null;
  rowCount: number;
  duration: number;
  syncOffsetSeconds: number;
  channels: Array<{
    key: string;
    display: string;
    unit: string;
    rawHeader: string;
    color: string;
    group: string;
    min: number;
    max: number;
  }>;
};

/**
 * A lap. `startT` / `endT` are in DATA time — add the clip's
 * `data.syncOffsetSeconds` to get video time. See lib/laps.ts for the helpers
 * that do that so no component has to remember the transform.
 */
export type Lap = {
  id: string;
  clipId: string;
  lapNumber: number;
  startT: number;
  endT: number | null;
  /** Seconds, or null when the lap never completed (recording stopped mid-lap). */
  lapTime: number | null;
  source: "telemetry" | "manual";
  /** Classification computed server-side across the whole set — see wireLaps. */
  isOutLap: boolean;
  isSuspicious: boolean;
  isBest: boolean;
  createdAt: string;
};

/** A named range over VIDEO time. */
export type Chapter = {
  id: string;
  clipId: string;
  title: string;
  startT: number;
  endT: number;
  createdAt: string;
};

export type Comment = {
  id: string;
  clipId: string;
  parentCommentId: string | null;
  t: number | null;
  authorName: string;
  authorId: string | null;
  authorRole: Role;
  body: string;
  drawing: DrawingData | null;
  resolved: boolean;
  audio: CommentAudio | null;
  transcript: string | null;
  statusTag: "done" | "important" | null;
  createdAt: string;
  updatedAt: string;
};

export type CommentAudio = {
  filename: string;
  mime: string;
  size: number;
  duration: number;
  peaks: number[];
};

export type DrawingStroke = {
  color: string;
  width: number;
  points: [number, number][];
};
export type DrawingData = { w: number; h: number; strokes: DrawingStroke[] };

export type PresenceUser = { id: string; name: string; role: string };

/** Server-owned events; authorization credentials never travel in broadcasts. */
export type ServerEvent =
  | { type: "clip.created" | "clip.updated"; clip: Clip }
  | { type: "clip.deleted"; id: string }
  | { type: "comment.created" | "comment.updated"; comment: Comment }
  | { type: "comment.deleted"; id: string; clipId: string }
  | { type: "project.updated"; project: Omit<Project, "shareToken"> }
  | { type: "project.deleted"; id: string }
  | { type: "laps.changed"; clipId: string; laps: Lap[] }
  | { type: "chapters.changed"; clipId: string; chapters: Chapter[] }
  | { type: "presence"; users: PresenceUser[] };

export type ClipWorkspace = { clip: Clip; project: Project; role: Role; actorId: string; comments: Comment[]; laps: Lap[]; chapters: Chapter[] };
