export type Role = "owner" | "guest";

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

export type Comment = {
  id: string;
  clipId: string;
  parentCommentId: string | null;
  t: number | null;
  authorName: string;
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
