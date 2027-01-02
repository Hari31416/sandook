import { testModel } from './ocr.js';

testModel('tesseract', ['eng', 'hin'], { english: 0.01, hindi: 0.04, table: 0.03 });
