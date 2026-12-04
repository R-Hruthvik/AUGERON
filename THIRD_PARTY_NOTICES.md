# Third-party notices

Augeron itself is MIT licensed. See [LICENSE](./LICENSE).

This file lists the third-party libraries, fonts, artwork, and models that Augeron uses. Each license comes from the `license` field in the installed package's `package.json`, or from the license file shipped in the repository or package. Where a copyright holder is not stated in those files, this file says so instead of guessing.

## Runtime libraries

These packages are declared in `packages/web/package.json` (dependencies) and ship in the web build, except where noted.

| Package | Version | License | License source | Copyright holder |
| --- | --- | --- | --- | --- |
| `@huggingface/transformers` | 4.3.2 | Apache-2.0 | `node_modules/@huggingface/transformers/package.json` (`license`) and its `LICENSE` file | Not stated in the installed package. The `package.json` author is Hugging Face. |
| `onnxruntime-web` | 1.31.0-dev.20260914-8d85527a0 | MIT | `node_modules/onnxruntime-web/package.json` (`license`) | Not stated in the installed package. The `package.json` author is fs-eire. This package is a transitive dependency of `@huggingface/transformers` and is not listed in `packages/web/package.json`. Its installed package has no `LICENSE` file. Its README points to the upstream license at https://github.com/microsoft/onnxruntime. |
| `framer-motion` | 14.14.0 | MIT | `node_modules/framer-motion/package.json` (`license`) and `LICENSE.md` | Copyright (c) 2018 Framer B.V. |
| `lucide-react` | 1.87.0 | ISC | `node_modules/lucide-react/package.json` (`license`) and `LICENSE` | Copyright (c) 2026 Lucide Icons and Contributors |
| `react` | 18.3.1 | MIT | `node_modules/react/package.json` (`license`) and `LICENSE` | Copyright (c) Facebook, Inc. and its affiliates |
| `react-dom` | 18.3.1 | MIT | `node_modules/react-dom/package.json` (`license`) and `LICENSE` | Copyright (c) Facebook, Inc. and its affiliates |

## Fonts

### Self-hosted fonts (shipped)

The app loads these font files from `packages/web/public/fonts/` through the `@font-face` rules in `packages/web/src/fonts.css`. Each family is licensed under the SIL Open Font License, Version 1.1 (OFL-1.1). The license text for each family is in the matching `LICENSE-*.txt` file in that directory.

| Family | Files | License | License source | Copyright holder |
| --- | --- | --- | --- | --- |
| Cormorant Garamond | `cormorant-garamond-400.woff2`, `-500.woff2`, `-600.woff2`, `cormorant-garamond-italic-400.woff2` | OFL-1.1 | `packages/web/public/fonts/LICENSE-cormorantgaramond.txt` | Copyright 2015 the Cormorant Project Authors (github.com/CatharsisFonts/Cormorant) |
| DM Sans | `dm-sans-400.woff2`, `-500.woff2`, `-600.woff2` | OFL-1.1 | `packages/web/public/fonts/LICENSE-dmsans.txt` | Copyright 2014 The DM Sans Project Authors (https://github.com/googlefonts/dm-fonts) |
| IBM Plex Mono | `ibm-plex-mono-400.woff2`, `ibm-plex-mono-500.woff2` | OFL-1.1 | `packages/web/public/fonts/LICENSE-ibmplexmono.txt` | Copyright © 2017 IBM Corp. with Reserved Font Name "Plex" |

### Declared font packages (not imported by source)

`packages/web/package.json` also declares these packages. No file under `packages/web/src` imports them, so the app does not load them. They are listed so the declared dependency set is fully covered.

| Package | Version | License | License source | Copyright holder |
| --- | --- | --- | --- | --- |
| `@fontsource/ibm-plex-mono` | 5.3.0 | OFL-1.1 | `node_modules/@fontsource/ibm-plex-mono/package.json` (`license`) and `LICENSE` | Copyright 2017 IBM Corp. |
| `@fontsource/ibm-plex-serif` | 5.3.0 | OFL-1.1 | `node_modules/@fontsource/ibm-plex-serif/package.json` (`license`) and `LICENSE` | Copyright 2020 IBM Corp. |

## Artwork and brand images

| Files | Added in commit | Origin | License |
| --- | --- | --- | --- |
| `packages/web/public/art/raven-woodcut.svg` | `6c5b6aa` | To be confirmed by the owner | To be confirmed by the owner |
| `packages/web/public/brand/apple-touch-icon-180.png`, `augeron-seal-256.webp`, `augeron-seal-512.png`, `augeron-seal-512.webp`, `favicon-32.png` | `7ae740f` | To be confirmed by the owner | To be confirmed by the owner |

The commit messages for these files do not name an origin.

## Optional NLI model

| Model | Used in | Delivery | License |
| --- | --- | --- | --- |
| `Xenova/nli-deberta-v3-xsmall` | `packages/web/src/adapters/optionalLlmAdapter.ts` (`NLI_MODEL_ID`) | Downloaded from Hugging Face at runtime when the user opts in through `AI.Nli`. No model weight files are tracked in this repository. | License: verify on the Hugging Face model card. |
