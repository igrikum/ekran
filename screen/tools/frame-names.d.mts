export function videosOf(blocks: readonly unknown[] | undefined | null): string[];
export function frameAt(sec: number, fps: number): number;
export function frameTime(n: number, fps: number): number;
export function timecode(i: number, fps: number): string;
export function frameOfTimecode(tc: string, fps: number): number;
export function saidName(x: { clip?: number | null; n?: number | null; tc?: string }): string;
export function framesIn(text: string): { clip: number | null; n: number; tc?: string }[];
export function markedPairs(files: unknown): { pairs: { marked: string; clean: string }[]; rest: string[] };
