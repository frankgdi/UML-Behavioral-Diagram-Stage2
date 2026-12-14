import type { SequenceLayoutModel } from '../types';
import type { WindowSpec } from './windowView.js';
export interface ViewFile { kind: string; spec: WindowSpec; model: SequenceLayoutModel | null; }
export function newViewToken(): string;
export function makeViewFile(spec: WindowSpec, model?: SequenceLayoutModel | null): ViewFile;
export function readViewFile(data: unknown): ViewFile | null;
export function makeViewUrl(href: string, token: string, spec: WindowSpec, model?: SequenceLayoutModel | null): string;
export function readViewUrl(hash: string): (ViewFile & { token: string }) | null;
