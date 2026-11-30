export function sourceStamp(root: string): string;
export function builtStamp(root: string): string;
export function buildPage(root: string, opts?: { force?: boolean }): { ok: boolean; stamp: string; skipped?: boolean; error?: string };
