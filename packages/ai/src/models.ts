// The models the shell offers. Every file is pinned, and no address names a branch. This file holds no
// model code, so core and the shell can load it up front.

export interface ModelFile {
  name: string;
  url: string;
  bytes: number;
  sha256: string;
}

export interface ModelPart {
  id: string;
  name: string;
  /** The model does not run without it. */
  required: boolean;
  /** Ticked for the user at first. */
  suggested?: boolean;
  files: ModelFile[];
}

export type ModelTask = 'ocr';

export interface ModelSpec {
  id: string;
  name: string;
  task: ModelTask;
  /** What it is good and bad at. */
  description: string;
  /** `accept` is what the user has to agree to before the download. */
  licence: { name: string; url: string; accept?: string };
  /** The host the files come from, to show. */
  source: string;
  parts: ModelPart[];
}

const TESSDATA = 'https://raw.githubusercontent.com/tesseract-ocr/tessdata_fast/4.1.0/';
/** v1.5.2, which LiteParse 2.26 expects. */
const OCRIA =
  'https://huggingface.co/llamaindex/OCRia-nano/resolve/a3663803aa9d5b18a04cd1b4cd6177931c4e06d2/';

const file = (base: string, name: string, bytes: number, sha256: string): ModelFile => ({
  name,
  url: base + name,
  bytes,
  sha256,
});

export const MODELS: readonly ModelSpec[] = [
  {
    id: 'tesseract',
    name: 'Tesseract',
    task: 'ocr',
    description:
      'Small and quick. It reads printed English and Hindi. It often gets tables wrong, and it cannot read maths or handwriting.',
    licence: {
      name: 'Apache 2.0',
      url: 'https://github.com/tesseract-ocr/tessdata_fast/blob/4.1.0/LICENSE',
    },
    source: 'raw.githubusercontent.com',
    parts: [
      {
        id: 'eng',
        name: 'English',
        required: true,
        files: [
          file(
            TESSDATA,
            'eng.traineddata',
            4113088,
            '7d4322bd2a7749724879683fc3912cb542f19906c83bcc1a52132556427170b2',
          ),
        ],
      },
      {
        id: 'hin',
        name: 'Hindi',
        required: false,
        suggested: true,
        files: [
          file(
            TESSDATA,
            'hin.traineddata',
            1122751,
            '4c73ffc59d497c186b19d1e90f5d721d678ea6b2e277b719bee4e2af12271825',
          ),
        ],
      },
    ],
  },
  {
    id: 'ocria-nano',
    name: 'OCRia-nano',
    task: 'ocr',
    description:
      'Larger and slower. It keeps headings and tables, and reads many more scripts. It cannot read maths.',
    licence: {
      name: 'OCRia-nano Model License',
      url: 'https://huggingface.co/llamaindex/OCRia-nano/blob/a3663803aa9d5b18a04cd1b4cd6177931c4e06d2/LICENSE',
      accept:
        'You can use this model for personal use and research. You cannot use it for work if your organisation has more than $2 million in yearly revenue or in funding, or as part of a product that competes with LlamaIndex. The full licence has the exact terms.',
    },
    source: 'huggingface.co',
    parts: [
      {
        id: 'base',
        name: 'Tables, Latin, Hindi and other scripts',
        required: true,
        files: [
          file(
            OCRIA,
            'det.onnx',
            1841589,
            'd25798f552d3a8f593d569ebfe4abc0b51b4f546e77dc310dbe49148b1efc3a0',
          ),
          file(
            OCRIA,
            'det.meta.json',
            17,
            'ada6b3c5de0800eb43fa81dbec714d47cd2a712a22952ef23cf38c805b27350e',
          ),
          file(
            OCRIA,
            'router.onnx',
            159029,
            'daccb2e3ce3891b7cb95037ada3861e05fd288d7678d2a1e662d9483e04dd361',
          ),
          file(
            OCRIA,
            'rec_latin.onnx',
            4908333,
            '98c4d195af6f9926c96ee0d7c87f5d0dea77f9b868ffb5cba79a616fc5483cc8',
          ),
          file(
            OCRIA,
            'rec_latin.charset.json',
            5106,
            '28750343723775058ac5f5455bca5d23bd31a9f93d887ae70260e3ac029988d0',
          ),
          file(
            OCRIA,
            'rec_latin.meta.json',
            36,
            '955ab1af09fed77c7da9449693e4a1aab79ca50c9fb258a4c431e9acec0e21dd',
          ),
          file(
            OCRIA,
            'rec_world.onnx',
            11030166,
            '196a9a0da8a6503ce5ba6cab2eea6338c06b90ed1788393463cfbc677a341143',
          ),
          file(
            OCRIA,
            'rec_world.charset.json',
            11602,
            'ebfd39142cec3f267eda2b81b42966ac9b0f73841a52285770f4db40a016d689',
          ),
          file(
            OCRIA,
            'rec_world.meta.json',
            36,
            '955ab1af09fed77c7da9449693e4a1aab79ca50c9fb258a4c431e9acec0e21dd',
          ),
          file(
            OCRIA,
            'tablenet.onnx',
            25321249,
            'fbf0f88fb977ad42fb9fdcb6610ba3e3fea6f44e0d157faa3c3d6bc46597d1f3',
          ),
          file(
            OCRIA,
            'tablenet_axial.bin',
            1731713,
            '92176b8f924d10f58ff26432d85e756adfb294bd8f073a118a3ed9e198197b7d',
          ),
        ],
      },
      {
        id: 'cjk',
        name: 'Chinese, Japanese and Korean',
        required: false,
        files: [
          file(
            OCRIA,
            'rec_cjk.onnx',
            5533963,
            '075fc393410aaa706f1230932e83550c20bcb86ef09f6d37711c705befa0997b',
          ),
          file(
            OCRIA,
            'rec_cjk.charset.json',
            43274,
            '0e48eca81c1c0afa5a3e081fdf5fcbdc669e746e7e0a7f264e85ac76c496035b',
          ),
          file(
            OCRIA,
            'rec_cjk.meta.json',
            36,
            '955ab1af09fed77c7da9449693e4a1aab79ca50c9fb258a4c431e9acec0e21dd',
          ),
        ],
      },
      {
        id: 'rtl',
        name: 'Arabic and Hebrew',
        required: false,
        files: [
          file(
            OCRIA,
            'rec_rtl.onnx',
            4709843,
            'ea55848a6f1c75c60a5a6cd4501394bc4679ec8b9fb409f0444ea9e5b0e92fee',
          ),
          file(
            OCRIA,
            'rec_rtl.charset.json',
            1876,
            '8ad9b8f6c1bdc17b42a2351948e84a73c487f5bed7f783bc5e8474efad126a80',
          ),
          file(
            OCRIA,
            'rec_rtl.meta.json',
            35,
            '1094046ecf470064c93cf757f569691e81f664fb62fbd1cbca0cc8421dd8c488',
          ),
        ],
      },
    ],
  },
];
