export interface StackDraftEnvVar {
  key: string;
  value: string;
  isSecret: boolean;
}

export interface StackDraft {
  name: string;
  compose: string;
  envVars: StackDraftEnvVar[];
  sourceLabel?: string;
}

let pending: StackDraft | null = null;

export function setStackDraft(draft: StackDraft): void {
  pending = draft;
}

export function takeStackDraft(): StackDraft | null {
  const draft = pending;
  pending = null;
  return draft;
}

export function clearStackDraft(): void {
  pending = null;
}
