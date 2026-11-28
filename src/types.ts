export type RestoreResult = { path: string; status: string; error?: string; restoredAt?: string };
export type Review = { checkpointId?: string; root?: string; error?: string; files?: { path: string; status: string; diff: string; omitted: boolean; restorable?: boolean; restoredAt?: string }[]; omitted?: number; truncated?: boolean; note?: string };
export type Plan = { id: string; version: number; root: string; request: string; text: string; status: string };
export type Run = { id: string; kind: string; status: string; startedAt: string; finishedAt?: string; stages: Stage[]; review?: Review };
export type AgentActivity = { id: string; title: string; status: string; output?: string };
export type Stage = { liveText?: string; activities?: AgentActivity[]; streamTruncated?: boolean; lastOutputAt?: number; id?: string; runId?: string; startedAt?: number; finishedAt?: number; type: string; provider: string; stage: string; status: string; text?: string; conversationId?: string };
export type Message = { id: string; role: 'user' | 'assistant'; text: string; stages?: Stage[]; mode?: string; error?: boolean; plan?: Plan; run?: Run };
export type Chat = { id: string; title: string; created: string; messages: Message[] };
export type Settings = { web: boolean; write: boolean; workMode?: 'chat' | 'plan'; mode: 'normal' | 'deep' };
export type State = { conversations: Chat[]; workspace: string; settings: Settings };
export type Status = Record<string, { installed: boolean; version?: string; error?: string }>;
export type Entry = { name: string; path: string; directory: boolean; symlink: boolean };
declare global { interface Window { tandem?: {
 restore(value: { checkpointId: string; files: string[] }): Promise<{state: State; results: RestoreResult[]; cancelled?: boolean}>;
 state(): Promise<State>; status(): Promise<Status>; newChat(): Promise<Chat>; deleteChat(id: string): Promise<State>; settings(value: Settings): Promise<Settings>; folder(): Promise<string>; reveal(): Promise<void>;
 workspace<T = any>(name: string, args?: Record<string, unknown>): Promise<T>; stop(): Promise<void>; send(value: { id: string; prompt: string; planId?: string }): Promise<State>; pdf(value: { title: string; text: string }): Promise<string | null>;
 onEvent(fn: (event: Stage) => void): () => void;
} } }
