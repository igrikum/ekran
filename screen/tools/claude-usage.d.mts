/** Типы для screen/tools/claude-usage.mjs: точные цифры Claude для окна «Мой Claude». */
export function usageFile(home?: string): string;
export function readUsage(home?: string): unknown;
export function usageAge(home?: string): number;
export function windowId(label: unknown): string;
export function parseUsage(input: unknown): { source?: 'app' | 'cli'; planStatus?: string; plan?: { name: string | null; windows: { id: string; label: string; pct: number; resetsAt: string | null }[] }; context?: { used: number | null; window: number | null; categories: { name: string; tokens: number }[] } };
export function saveUsage(input: unknown, opt?: { project?: string; home?: string }): { saved: boolean; got: ReturnType<typeof parseUsage> };
export function windowSpan(id: string): number | null;
export function addHist(prev: unknown, windows: { id: string; pct: number; resetsAt: string | null }[], at: string): Record<string, [string, number, string][]>;
export function forecast(w: { id: string; pct: number; resetsAt: string | null }, o?: { at?: string; hist?: Record<string, [string, number, string][]> }): { at: string | null; enough: boolean; by: 'recent' | 'average' } | null;
