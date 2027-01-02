// The part of tesseract.js-core that `tesseract.ts` uses. The package has no types.
declare module 'tesseract.js-core/tesseract-core-simd-lstm.js' {
  interface Api {
    Init(path: null, languages: string, mode: number): number;
    SetVariable(name: string, value: string): boolean;
    SetImageFile(exif: number, angle: number): number;
    Recognize(monitor: null): number;
    GetTSVText(page: number): string;
  }
  interface Core {
    FS: { writeFile(path: string, data: Uint8Array): void };
    TessBaseAPI: new () => Api;
  }
  export default function create(options: {
    locateFile(): string;
    TesseractProgress(percent: number): void;
    print(text: string): void;
    printErr(text: string): void;
  }): Promise<Core>;
}
