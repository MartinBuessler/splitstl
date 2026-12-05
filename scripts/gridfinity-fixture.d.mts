export declare const FIXTURE_SHEET: [number, number];
export declare const FIXTURE_CORNERS: [number, number][];
export declare const FIXTURE_SHAPES: { name: string; kind: string; color: number[]; size: [number, number]; [k: string]: unknown }[];
export declare function syntheticPhoto(width?: number, height?: number): { width: number; height: number; data: Uint8ClampedArray };
export declare function encodePng(width: number, height: number, rgba: Uint8ClampedArray): Buffer;
