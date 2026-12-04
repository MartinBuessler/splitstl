export interface Tool { href: string; key: string; tag: 'free' | 'freePro' | 'credits' | 'pro'; where: 'browser' | 'gpu' | 'server'; img: string | null; icon: string; isNew?: boolean }
export const TOOLS: Record<string, Tool>;
export const CATEGORIES: { id: string; tools: string[] }[];
export const TAG_KEY: Record<Tool['tag'], string>;
export function toolIcon(id: string): string;
export function whereIcon(where: Tool['where']): string;
export function categoryOf(id: string): { id: string; tools: string[] } | undefined;
export function toolOfFile(file: string): string | undefined;
export function toolMedia(id: string, cls?: string): string;
export function toolCard(id: string): string;
export function toolsMenu(): string;
export function mobileMenu(links: [string, string][]): string;
export function footerTools(): string;
export function museumTools(): string;
