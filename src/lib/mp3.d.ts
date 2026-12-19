export interface FrameHeader {
  isV1: boolean;
  mono: boolean;
  bitrate: number;
  sampleRate: number;
  samplesPerFrame: number;
  length: number;
}
export interface Mp3Info {
  start: number;
  end: number;
  frames: number;
  durationSec: number;
  sampleRate: number;
  bitrate: number;
}
export function parseFrameHeader(b: Uint8Array, i: number): FrameHeader | null;
export function mp3Info(input: Uint8Array | ArrayBuffer): Mp3Info;
export function joinMp3(parts: Array<Uint8Array | ArrayBuffer>): Uint8Array;
